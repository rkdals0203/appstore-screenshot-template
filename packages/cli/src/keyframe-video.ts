import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import type { AppRun } from './app-flow.js'
import { uprightDegrees } from './simulator.js'
import {
  DEFAULT_KEYFRAME_LIMIT, frameDistance, selectKeyframes, thumbnailSize, VISIBLE_CHANGE,
  type KeyframeCandidate, type KeyframeScan, type ScannedFrame,
} from './keyframes.js'

const run = promisify(execFile)
const BIG_OUTPUT = 1024 * 1024 * 1024

interface VideoReader {
  name: 'ffmpeg' | 'avfoundation'
  scan(video: string): Promise<KeyframeScan>
  /** Full-size PNGs of the given frames, in the given order. */
  extract(video: string, scan: KeyframeScan, frameIndexes: number[], directory: string): Promise<string[]>
}

async function works(command: string, args: string[]) {
  try { await run(command, args, { timeout: 30000 }); return true } catch { return false }
}

function framesFrom(times: number[], gray: Buffer, size: number): ScannedFrame[] {
  if (times.length !== gray.length / size || !Number.isInteger(gray.length / size)) throw new Error('keyframe-frame-count-mismatch')
  return times.map((t, i) => ({ t, pixels: new Uint8Array(gray.subarray(i * size, (i + 1) * size)) }))
    .sort((a, b) => a.t - b.t)
}

const ffmpegReader: VideoReader = {
  name: 'ffmpeg',
  async scan(video) {
    const probe = JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height:format=duration', '-of', 'json', video])).stdout)
    const width = Number(probe.streams?.[0]?.width), height = Number(probe.streams?.[0]?.height)
    if (!(width > 0 && height > 0)) throw new Error('keyframe-video-unreadable')
    const times = (await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'frame=best_effort_timestamp_time', '-of', 'csv=p=0', video], { maxBuffer: BIG_OUTPUT })).stdout
      .split('\n').map(line => Number.parseFloat(line)).filter(Number.isFinite)
    const thumb = thumbnailSize(width, height)
    // Every stored frame, not a fixed rate: a Simulator recording stores a frame only when the screen changes.
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', video, '-fps_mode', 'passthrough', '-vf',
      `scale=${thumb.width}:${thumb.height}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer', maxBuffer: BIG_OUTPUT })
    const frames = framesFrom(times, stdout, thumb.width * thumb.height)
    const duration = Number(probe.format?.duration)
    return { width, height, duration: Number.isFinite(duration) ? duration : frames.at(-1)?.t ?? 0, thumbWidth: thumb.width, thumbHeight: thumb.height, frames }
  },
  async extract(video, _scan, frameIndexes, directory) {
    if (!frameIndexes.length) return []
    const order = [...frameIndexes].sort((a, b) => a - b)
    await run('ffmpeg', ['-v', 'error', '-i', video, '-vf', `select='${order.map(i => `eq(n\\,${i})`).join('+')}'`,
      '-fps_mode', 'passthrough', '-frames:v', String(order.length), join(directory, 'frame-%04d.png')])
    const files = order.map((_, i) => join(directory, `frame-${String(i + 1).padStart(4, '0')}.png`))
    return frameIndexes.map(index => files[order.indexOf(index)]!)
  },
}

/** Xcode's AVFoundation, present wherever the iOS Simulator is: no extra install. */
const SWIFT_READER = String.raw`
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import VideoToolbox

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}
let args = CommandLine.arguments
let done = DispatchSemaphore(value: 0)
Task {
  do {
    let asset = AVURLAsset(url: URL(fileURLWithPath: args[2]))
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { fail("keyframe-video-unreadable") }
    let size = try await track.load(.naturalSize)
    if args[1] == "probe" {
      print("{\"width\":\(Int(size.width)),\"height\":\(Int(size.height))}")
    } else if args[1] == "scan" {
      let w = Int(args[3])!, h = Int(args[4])!, prefix = args[5]
      let reader = try AVAssetReader(asset: asset)
      let output = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
      output.alwaysCopiesSampleData = false
      reader.add(output)
      guard reader.startReading() else { fail("keyframe-video-unreadable") }
      guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { fail("keyframe-thumbnail-failed") }
      context.interpolationQuality = .medium
      var times: [Double] = []
      var gray = Data()
      while let sample = output.copyNextSampleBuffer() {
        guard let buffer = CMSampleBufferGetImageBuffer(sample) else { continue }
        var image: CGImage?
        VTCreateCGImageFromCVPixelBuffer(buffer, options: nil, imageOut: &image)
        guard let image else { continue }
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        gray.append(Data(bytes: context.data!, count: w * h))
        times.append(CMSampleBufferGetPresentationTimeStamp(sample).seconds)
      }
      if reader.status == .failed { fail("keyframe-video-unreadable") }
      try gray.write(to: URL(fileURLWithPath: prefix + ".gray"))
      let duration = try await asset.load(.duration).seconds
      let meta: [String: Any] = ["width": Int(size.width), "height": Int(size.height), "duration": duration, "times": times]
      try JSONSerialization.data(withJSONObject: meta).write(to: URL(fileURLWithPath: prefix + ".json"))
    } else {
      let generator = AVAssetImageGenerator(asset: asset)
      generator.requestedTimeToleranceBefore = .zero
      generator.requestedTimeToleranceAfter = .zero
      for (index, seconds) in args.dropFirst(4).enumerated() {
        let (image, _) = try await generator.image(at: CMTime(seconds: Double(seconds)!, preferredTimescale: 600000))
        let path = args[3] + "/" + String(format: "frame-%04d.png", index + 1)
        guard let target = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, "public.png" as CFString, 1, nil) else { fail("keyframe-png-failed") }
        CGImageDestinationAddImage(target, image, nil)
        guard CGImageDestinationFinalize(target) else { fail("keyframe-png-failed") }
      }
    }
  } catch { fail("keyframe-video-unreadable: \(error)") }
  done.signal()
}
done.wait()
`

function avfoundationReader(workspace: string): VideoReader {
  const script = join(workspace, 'reader.swift')
  const swift = async (args: string[]) => {
    await writeFile(script, SWIFT_READER)
    return run('xcrun', ['swift', script, ...args], { maxBuffer: BIG_OUTPUT, timeout: 30 * 60 * 1000 })
  }
  return {
    name: 'avfoundation',
    async scan(video) {
      // Size first, so the thumbnails keep the recording's shape.
      const prefix = join(workspace, 'scan')
      const probe = JSON.parse((await swift(['probe', video])).stdout)
      const thumb = thumbnailSize(probe.width, probe.height)
      await swift(['scan', video, String(thumb.width), String(thumb.height), prefix])
      const meta = JSON.parse(await readFile(`${prefix}.json`, 'utf8'))
      const frames = framesFrom(meta.times, await readFile(`${prefix}.gray`), thumb.width * thumb.height)
      return { width: meta.width, height: meta.height, duration: meta.duration, thumbWidth: thumb.width, thumbHeight: thumb.height, frames }
    },
    async extract(video, scan, frameIndexes, directory) {
      // Ask for the middle of each frame's time on screen, so rounding never lands on the frame before.
      const times = frameIndexes.map(index => {
        const t = scan.frames[index]!.t, next = scan.frames[index + 1]?.t ?? Math.max(scan.duration, t + 0.002)
        return String(t + (next - t) / 2)
      })
      if (times.length) await swift(['extract', video, directory, ...times])
      return frameIndexes.map((_, i) => join(directory, `frame-${String(i + 1).padStart(4, '0')}.png`))
    },
  }
}

async function chooseReader(workspace: string): Promise<VideoReader> {
  if (await works('ffprobe', ['-version']) && await works('ffmpeg', ['-version'])) return ffmpegReader
  if (process.platform === 'darwin' && await works('xcrun', ['--find', 'swift'])) return avfoundationReader(workspace)
  throw new Error('keyframe-reader-unavailable: install ffmpeg, or run on a Mac with Xcode')
}

export interface KeyframeOptions {
  video: string
  directory: string
  /** Clockwise degrees applied to the stills: the Simulator records landscape apps sideways. */
  rotate?: number
  limit?: number
  /**
   * The take's step log (`run.json` beside the recording when not given): stills are named by the
   * step that led to them, every step marked to show gets a still, and landscape takes are turned.
   */
  run?: string
}

const CELL_WIDTH = { portrait: 220, landscape: 360 }
const COLUMNS = { portrait: 6, landscape: 4 }
const LABEL_HEIGHT = 34
const GAP = 12

function label(text: string, width: number) {
  const safe = text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LABEL_HEIGHT}">` +
    `<text x="2" y="23" font-family="Helvetica, Arial, sans-serif" font-size="18" fill="#ffffff">${safe}</text></svg>`)
}

/** Numbered thumbnails on one sheet, for the AI (and the user) to look at all candidates at once. */
async function contactSheet(stills: { file: string; caption: string }[], target: string) {
  const first = await sharp(stills[0]!.file).metadata()
  const shape = (first.width ?? 1) > (first.height ?? 1) ? 'landscape' : 'portrait'
  const cell = CELL_WIDTH[shape], columns = Math.min(COLUMNS[shape], stills.length)
  const cellHeight = Math.round(cell * (first.height ?? 1) / (first.width ?? 1))
  const rows = Math.ceil(stills.length / columns)
  const composite: NonNullable<Parameters<ReturnType<typeof sharp>['composite']>[0]> = []
  for (const [i, still] of stills.entries()) {
    const left = GAP + (i % columns) * (cell + GAP), top = GAP + Math.floor(i / columns) * (cellHeight + LABEL_HEIGHT + GAP)
    composite.push({ input: await sharp(still.file).resize(cell, cellHeight, { fit: 'contain', background: '#1b1b1b' }).png().toBuffer(), left, top })
    composite.push({ input: label(still.caption, cell), left, top: top + cellHeight })
  }
  await sharp({ create: {
    width: GAP + columns * (cell + GAP), height: GAP + rows * (cellHeight + LABEL_HEIGHT + GAP), channels: 3, background: '#1b1b1b',
  } }).composite(composite).png().toFile(target)
}

async function readRun(path: string) {
  try {
    const run = JSON.parse(await readFile(path, 'utf8')) as AppRun
    return run.format === 'crescreendo.app-run-1' && Array.isArray(run.steps) ? run : null
  } catch {
    return null
  }
}

export async function extractKeyframes(options: KeyframeOptions) {
  const video = resolve(options.video), directory = resolve(options.directory)
  const runPath = resolve(options.run ?? join(dirname(video), 'run.json'))
  const run = await readRun(runPath)
  if (options.run && !run) throw new Error(`keyframe-run-unreadable: ${runPath}`)
  const rotate = options.rotate ?? (run?.orientation ? uprightDegrees(run.orientation) : 0)
  if (![0, 90, 180, 270].includes(rotate)) throw new Error('keyframe-rotate-invalid: use 0, 90, 180 or 270')
  const existing = await readdir(directory).catch(() => [])
  if (existing.length) throw new Error('keyframe-output-not-empty: choose a new directory')
  const workspace = await mkdtemp(join(tmpdir(), 'keyframes-'))
  try {
    const reader = await chooseReader(workspace)
    const scan = await reader.scan(video)
    const candidates = selectKeyframes(scan, { limit: options.limit ?? DEFAULT_KEYFRAME_LIMIT })
    if (!candidates.length) throw new Error('keyframe-video-empty')
    const raw = await reader.extract(video, scan, candidates.map(c => c.frameIndex), workspace)
    await mkdir(join(directory, 'frames'), { recursive: true })
    /** `alsoShows`: steps marked to show whose screen this still already is (with their notes). */
    type Still = Omit<KeyframeCandidate, 'frameIndex'> & { frameIndex?: number; number: number; file: string; step?: string; note?: string; from?: 'shot'; alsoShows?: { step: string; note?: string }[] }
    const stills: Still[] = []
    // The step whose action came last before a moment led to the screen shown then.
    const stepAt = (t: number) => run?.steps.filter(step => step.at <= t).at(-1)
    const named = (t: number) => {
      const step = stepAt(t)
      return step ? { step: step.id, ...(step.note ? { note: step.note } : {}) } : {}
    }
    for (const [i, candidate] of candidates.entries()) {
      const file = join('frames', `${String(i + 1).padStart(2, '0')}-${candidate.t.toFixed(2)}s.png`)
      await sharp(raw[i]!).rotate(rotate).png().toFile(join(directory, file))
      stills.push({ number: i + 1, file, ...candidate, ...named(candidate.t) })
    }
    // A step marked to show keeps a still even when its screen was too brief to be proposed: its lossless
    // screenshot, taken once the screen settled (already upright). Not when that screen is already offered;
    // that is judged on the recording's own frames, like every other duplicate (a screenshot and a video
    // frame of one screen differ by about 0.007 from encoding alone, 12-01).
    const offered = candidates.map(candidate => scan.frames[candidate.frameIndex]!.pixels)
    for (const [index, step] of (run?.steps ?? []).entries()) {
      if (!step.shot || step.settled === null || stills.some(still => still.step === step.id)) continue
      const settledFrame = scan.frames.filter(frame => frame.t <= step.settled! + 1e-3).at(-1) ?? scan.frames[0]!
      const same = offered.findIndex(other => frameDistance(other, settledFrame.pixels) <= VISIBLE_CHANGE)
      if (same >= 0) {
        const still = stills[same]!
        still.alsoShows = [...(still.alsoShows ?? []), { step: step.id, ...(step.note ? { note: step.note } : {}) }]
        continue
      }
      offered.push(settledFrame.pixels)
      const shot = resolve(dirname(runPath), step.shot)
      const end = run!.steps[index + 1]?.at ?? run!.stopped?.at ?? scan.duration
      const number = stills.length + 1
      const file = join('frames', `${String(number).padStart(2, '0')}-${step.settled.toFixed(2)}s.png`)
      await copyFile(shot, join(directory, file))
      stills.push({ number, file, t: step.settled, kind: 'settled', rest: Math.max(0, Math.round((end - step.settled) * 1000) / 1000), step: step.id, ...(step.note ? { note: step.note } : {}), from: 'shot' })
    }
    await contactSheet(stills.map(s => ({
      file: join(directory, s.file),
      caption: `#${s.number}  ${s.t.toFixed(1)}s  ${s.kind === 'settled' ? `rested ${s.rest.toFixed(1)}s` : 'in motion'}${s.step ? `  ${s.step}` : ''}`,
    })), join(directory, 'contact-sheet.png'))
    const result = {
      video, reader: reader.name, duration: Math.round(scan.duration * 100) / 100, frames: scan.frames.length,
      size: rotate % 180 ? { width: scan.height, height: scan.width } : { width: scan.width, height: scan.height },
      contactSheet: 'contact-sheet.png',
      ...(run ? { run: runPath, rotated: rotate } : {}),
      candidates: stills.map(({ frameIndex: _frameIndex, ...still }) => still),
    }
    await writeFile(join(directory, 'keyframes.json'), `${JSON.stringify(result, null, 2)}\n`)
    return { directory, ...result }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
