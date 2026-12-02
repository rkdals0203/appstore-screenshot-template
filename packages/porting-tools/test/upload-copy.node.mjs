import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { uploadBitrate, writeUploadCopy } from '../dist/upload-copy.js'

const run = promisify(execFile)

test('the upload rate is 6 Mbps on an iPhone 17 Pro screen, and the same bits for each pixel on others', () => {
  assert.equal(uploadBitrate(1206, 2622), 6_000_000)
  assert.equal(uploadBitrate(2622, 1206), 6_000_000)
  assert.equal(uploadBitrate(2064, 2752), Math.round(6_000_000 * (2064 * 2752) / (1206 * 2622)))
})

const works = (command, args) => run(command, args).then(() => true, () => false)
const canEncode = process.platform === 'darwin' && await works('xcrun', ['--find', 'swift']) && await works('ffmpeg', ['-version'])
const frameTimes = async video => (await run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', video]))
  .stdout.split('\n').map(line => Number.parseFloat(line)).filter(Number.isFinite)

test('a recording above the upload rate goes up encoded again, smaller, with every frame at its moment', { skip: !canEncode && 'needs a Mac with Xcode and ffmpeg' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'upload-copy-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const recording = join(directory, 'recording.mp4'), copy = join(directory, 'upload.mp4')
  // A screen that never stops changing, recorded far above the rate for its size.
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=300x600:d=2:r=30,geq=random(1)*255:128:128',
    '-c:v', 'h264_videotoolbox', '-b:v', '8M', recording])
  const result = await writeUploadCopy(recording, copy)
  assert.equal(result.encoded, true)
  assert.equal(result.bitrate, uploadBitrate(300, 600))
  assert.ok(result.bytes < (await stat(recording)).size)
  assert.equal(result.fits, true)
  assert.deepEqual(await frameTimes(copy), await frameTimes(recording))
})

test('a recording at or under the upload rate goes up as it is', { skip: !canEncode && 'needs a Mac with Xcode and ffmpeg' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'upload-copy-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const recording = join(directory, 'recording.mp4'), copy = join(directory, 'upload.mp4')
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040a0:s=300x600:d=2:r=30', '-c:v', 'h264_videotoolbox', '-b:v', '100k', recording])
  const result = await writeUploadCopy(recording, copy)
  assert.equal(result.encoded, false)
  assert.equal(result.bytes, (await stat(recording)).size)
  assert.equal((await stat(copy)).ino, (await stat(recording)).ino)
})
