import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { selectKeyframes, frameDistance, thumbnailSize, VISIBLE_CHANGE } from '../dist/keyframes.js'
import { extractKeyframes } from '../dist/keyframe-video.js'

const run = promisify(execFile)
const W = 64, H = 139
/** A thumbnail filled with one grey, with an optional brighter band (a menu, a list change). */
const screen = (grey, band = null) => {
  const pixels = new Uint8Array(W * H).fill(grey)
  if (band) for (let y = band.top; y < band.top + band.rows; y++) pixels.fill(band.grey, y * W, (y + 1) * W)
  return pixels
}
const scan = (frames, duration) => ({ width: 1206, height: 2622, duration, thumbWidth: W, thumbHeight: H, frames })

test('a Simulator take: resting screens become candidates, transitions do not, a revisited screen counts once', () => {
  const home = screen(40), files = screen(200), menu = screen(200, { top: 20, rows: 30, grey: 120 })
  const frames = [
    { t: 0, pixels: home },
    // launch-like transition frames, each replaced within a fifth of a second
    { t: 3.0, pixels: screen(90) }, { t: 3.18, pixels: screen(140) }, { t: 3.36, pixels: screen(180) },
    { t: 3.54, pixels: files },
    { t: 9.0, pixels: menu },
    { t: 12.0, pixels: home },
  ]
  const picks = selectKeyframes(scan(frames, 20))
  assert.deepEqual(picks.map(p => [p.t, p.kind]), [[3.54, 'settled'], [9, 'settled'], [12, 'settled']])
  // Home rested 3 s first and 8 s at the end: the longer rest stands for it.
  assert.equal(picks.find(p => p.t === 12).rest, 8)
  assert.ok(frameDistance(files, menu) > VISIBLE_CHANGE)
})

test('the still of a resting run is the frame shown longest: after any animation tail', () => {
  const settled = screen(200)
  const tail = screen(200, { top: 0, rows: 1, grey: 199 })
  const picks = selectKeyframes(scan([{ t: 0, pixels: screen(10) }, { t: 1.5, pixels: tail }, { t: 1.68, pixels: settled }], 6))
  assert.deepEqual(picks.map(p => p.t), [0, 1.68])
  // It stayed on screen from 1.68 s to the end of the take.
  assert.equal(picks[1].rest, 4.32)
})

test('…and before the next change begins: a menu starting to open, or the recorder’s last tiny change', () => {
  const files = screen(200)
  const opening = screen(200, { top: 0, rows: 1, grey: 150 })
  const menu = screen(200, { top: 20, rows: 30, grey: 120 })
  const home = screen(40)
  const lastTick = screen(40, { top: 0, rows: 1, grey: 41 })
  assert.ok(frameDistance(files, opening) <= VISIBLE_CHANGE && frameDistance(home, lastTick) <= VISIBLE_CHANGE)
  const picks = selectKeyframes(scan([
    { t: 0, pixels: files }, { t: 9, pixels: opening }, { t: 9.1, pixels: menu },
    { t: 12, pixels: home }, { t: 19.5, pixels: lastTick },
  ], 20))
  // The rest runs from the still to the next visible change; the tiny changes after it do not end it.
  assert.deepEqual(picks.map(p => [p.t, p.rest]), [[0, 9.1], [9.1, 2.9], [12, 8]])
})

test('a screen with a small animation rests for as long as it stays visibly the same', () => {
  // A pulsing button: the screen changes a little every 0.1 s for 6 s, then another screen comes.
  const frames = [{ t: 0, pixels: screen(10) }]
  for (let i = 0; i < 60; i++) frames.push({ t: 2 + i / 10, pixels: screen(200, { top: 60, rows: 1, grey: 200 - (i % 3) }) })
  frames.push({ t: 8, pixels: screen(90) })
  const pulse = selectKeyframes(scan(frames, 12)).find(p => p.t >= 2 && p.t < 8)
  assert.equal(pulse.kind, 'settled')
  // Every frame shows for 0.1 s, yet the screen itself stayed until 8 s.
  assert.ok(pulse.rest >= 8 - pulse.t - 0.001 && pulse.rest > 0.1)
})

test('continuous motion: distinct moments, about one for every three seconds', () => {
  const frames = []
  for (let i = 0; i < 270; i++) frames.push({ t: i / 30, pixels: screen(Math.round(i * 255 / 269)) })
  const picks = selectKeyframes(scan(frames, 9))
  assert.equal(picks.length, 3)
  assert.ok(picks.every(p => p.kind === 'moment'))
  for (const a of picks) for (const b of picks) if (a !== b) assert.ok(frameDistance(frames[a.frameIndex].pixels, frames[b.frameIndex].pixels) > VISIBLE_CHANGE)
})

test('the limit keeps the longest rests, and an invalid limit is refused', () => {
  // Four screens rest 5 s each, the last one 20 s.
  const frames = [10, 60, 110, 160, 210].map((grey, i) => ({ t: i * 5, pixels: screen(grey) }))
  const picks = selectKeyframes(scan(frames, 40), { limit: 2 })
  assert.deepEqual(picks.map(p => p.t), [0, 20])
  assert.throws(() => selectKeyframes(scan(frames, 40), { limit: 0 }), /keyframe-limit-invalid/)
  assert.deepEqual(selectKeyframes(scan([], 0)), [])
  assert.throws(() => frameDistance(new Uint8Array(2), new Uint8Array(3)), /keyframe-thumbnail-size-mismatch/)
})

test('thumbnails keep the shape with the same shorter side for portrait and landscape', () => {
  assert.deepEqual(thumbnailSize(1206, 2622), { width: 64, height: 139 })
  assert.deepEqual(thumbnailSize(2622, 1206), { width: 139, height: 64 })
})

const hasFfmpeg = await run('ffmpeg', ['-version']).then(() => true, () => false)

test('writes full-size stills, a numbered contact sheet and keyframes.json from a recording', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'keyframes-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const video = join(directory, 'take.mp4')
  // Two screens that rest, joined by a short fade.
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040a0:s=300x600:d=2:r=30', '-f', 'lavfi', '-i', 'color=c=0xf0c020:s=300x600:d=3:r=30',
    '-filter_complex', '[0][1]xfade=transition=fade:duration=0.3:offset=1.7,format=yuv420p', '-c:v', 'libx264', video])
  const out = join(directory, 'keyframes')
  const result = await extractKeyframes({ video, directory: out, rotate: 90 })
  assert.equal(result.size.width, 600)
  assert.equal(result.size.height, 300)
  assert.deepEqual(result.candidates.map(c => c.kind), ['settled', 'settled'])
  const saved = JSON.parse(await readFile(join(out, 'keyframes.json'), 'utf8'))
  assert.deepEqual(saved.candidates.map(c => c.file), result.candidates.map(c => c.file))
  assert.deepEqual((await readdir(join(out, 'frames'))).length, 2)
  const still = await sharp(join(out, result.candidates[1].file)).metadata()
  assert.deepEqual([still.width, still.height], [600, 300])
  const { dominant } = await sharp(join(out, result.candidates[1].file)).stats()
  assert.ok(dominant.r > 200 && dominant.b < 80)
  assert.ok((await sharp(join(out, 'contact-sheet.png')).metadata()).width > 0)
  await assert.rejects(extractKeyframes({ video, directory: out }), /keyframe-output-not-empty/)
  await assert.rejects(extractKeyframes({ video, directory: join(directory, 'other'), rotate: 45 }), /keyframe-rotate-invalid/)
})
