/**
 * The copy of a take's recording that goes up (`<take>/upload.mp4`). The Simulator stores a frame only
 * when the screen changes, so most recordings are small; an app whose screen keeps moving (a game)
 * records at about 14 Mbps, and an upload of at most 64 MiB holds under 40 seconds of that. Above
 * UPLOAD_BITS_PER_PIXEL_SECOND the copy is encoded again with the Mac's own encoder (AVFoundation) at
 * that rate, at the same size and with every frame at its own moment, so steps and stills keep their
 * times; at or under it the copy is the recording itself. The recording stays as it was, for
 * keyframes and for the stills taken from it on this Mac.
 */
import { execFile } from 'node:child_process'
import { copyFile, link, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { FILE_LIMIT } from './project-path.js'

const run = promisify(execFile)

/**
 * 6 Mbps on an iPhone 17 Pro's 1206×2622 screen (12-02: a frame beside the 14 Mbps original, at full
 * size, looked the same), and the same bits for each pixel on other screens.
 */
export const UPLOAD_BITS_PER_PIXEL_SECOND = 6_000_000 / (1206 * 2622)
export const uploadBitrate = (width: number, height: number) => Math.round(UPLOAD_BITS_PER_PIXEL_SECOND * width * height)

const ENCODER = String.raw`
import AVFoundation
import Foundation

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}
let args = CommandLine.arguments
let done = DispatchSemaphore(value: 0)
Task {
  do {
    let source = URL(fileURLWithPath: args[1]), target = URL(fileURLWithPath: args[2]), perPixel = Double(args[3])!
    let asset = AVURLAsset(url: source)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else { fail("upload-copy-unreadable") }
    let size = try await track.load(.naturalSize), duration = try await asset.load(.duration)
    let bytes = (try FileManager.default.attributesOfItem(atPath: source.path)[.size] as! NSNumber).doubleValue
    let bitrate = bytes * 8 / max(duration.seconds, 0.001)
    let limit = Int((perPixel * Double(size.width) * Double(size.height)).rounded())
    var facts: [String: Any] = ["width": Int(size.width), "height": Int(size.height), "seconds": duration.seconds, "bitrate": Int(bitrate), "limit": limit, "encoded": false]
    if bitrate > Double(limit) {
      try? FileManager.default.removeItem(at: target)
      let reader = try AVAssetReader(asset: asset)
      let output = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
      output.alwaysCopiesSampleData = false
      reader.add(output)
      let writer = try AVAssetWriter(outputURL: target, fileType: .mp4)
      writer.shouldOptimizeForNetworkUse = true
      let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height),
        AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: limit, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel],
      ])
      input.expectsMediaDataInRealTime = false
      input.transform = try await track.load(.preferredTransform)
      writer.add(input)
      guard reader.startReading() else { fail("upload-copy-unreadable: \(String(describing: reader.error))") }
      guard writer.startWriting() else { fail("upload-copy-failed: \(String(describing: writer.error))") }
      // From the recording's own zero, so every frame keeps its moment.
      writer.startSession(atSourceTime: .zero)
      await withCheckedContinuation { (finished: CheckedContinuation<Void, Never>) in
        input.requestMediaDataWhenReady(on: DispatchQueue(label: "upload-copy")) {
          while input.isReadyForMoreMediaData {
            guard let sample = output.copyNextSampleBuffer(), input.append(sample) else {
              input.markAsFinished()
              finished.resume()
              return
            }
          }
        }
      }
      if reader.status == .failed { fail("upload-copy-unreadable: \(String(describing: reader.error))") }
      writer.endSession(atSourceTime: duration)
      await writer.finishWriting()
      guard writer.status == .completed else { fail("upload-copy-failed: \(String(describing: writer.error))") }
      facts["encoded"] = true
    }
    print(String(data: try JSONSerialization.data(withJSONObject: facts), encoding: .utf8)!)
  } catch { fail("upload-copy-failed: \(error)") }
  done.signal()
}
done.wait()
`

export interface UploadCopy {
  /** The file to upload as the recording. */
  path: string
  bytes: number
  /** Encoded again at `bitrate`; false when the recording already was at or under it. */
  encoded: boolean
  /** The upload rate for the recording's screen, in bits a second. */
  bitrate: number
  /** It is within the upload limit. */
  fits: boolean
}

async function sameFile(source: string, target: string) {
  await rm(target, { force: true })
  // A second name for the same bytes; a copy where the file system cannot do that.
  await link(source, target).catch(() => copyFile(source, target))
}

/** Writes `copy` from `recording`: encoded again when the recording is above the upload rate, else the recording itself. */
export async function writeUploadCopy(recording: string, copy: string): Promise<UploadCopy> {
  const workspace = await mkdtemp(join(tmpdir(), 'crescreendo-upload-copy-'))
  try {
    const script = join(workspace, 'encode.swift')
    await writeFile(script, ENCODER)
    const { stdout } = await run('xcrun', ['swift', script, recording, copy, String(UPLOAD_BITS_PER_PIXEL_SECOND)],
      { maxBuffer: 1024 * 1024, timeout: 30 * 60 * 1000 })
    const facts = JSON.parse(stdout) as { encoded: boolean, limit: number }
    const original = (await stat(recording)).size
    let encoded = facts.encoded
    // An encoding that came out no smaller is no use: the recording goes up as it is.
    if (!encoded || (await stat(copy)).size >= original) {
      encoded = false
      await sameFile(recording, copy)
    }
    const bytes = (await stat(copy)).size
    return { path: copy, bytes, encoded, bitrate: facts.limit, fits: bytes <= FILE_LIMIT }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
