/**
 * Screen recording of one Simulator take, for `porting-tools keyframes`. The take folder holds
 * `recording.mp4` and `run.json` (when each step happened, in seconds from the moment recording
 * started; 12-01: the recorder's time matches the wall clock from that moment). The recording stays
 * on this computer for keyframes; `upload.mp4` is what goes up to the app (upload-copy.ts).
 */
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { APP_RUN_FORMAT, type AppRun, type RunStep } from './app-flow.js'
import { cleanStatusBar, localCache, resolveDevice } from './simulator.js'
import { writeUploadCopy } from './upload-copy.js'

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
type Take = { device: string, pid: number, startedAt: number }

const pointer = (udid: string) => join(localCache, 'recordings', `${udid}.json`)

/** Cleans the status bar and starts recording into a new, empty take folder. */
export async function startRecording(options: { take: string, device?: string } & Pick<AppRun, 'language' | 'orientation' | 'flow'>) {
  const device = await resolveDevice(options.device)
  const take = resolve(options.take)
  if ((await readdir(take).catch(() => [])).length) throw new Error('take-directory-not-empty: choose a new directory')
  if (await activeTake(device.udid)) throw new Error(`already-recording: ${device.name} is recording; stop that take first`)
  await mkdir(take, { recursive: true })
  await cleanStatusBar(device.udid)
  const log = join(take, 'record.log'), out = openSync(log, 'w')
  const child = spawn('xcrun', ['simctl', 'io', device.udid, 'recordVideo', '--codec', 'h264', '--force', join(take, 'recording.mp4')],
    { detached: true, stdio: ['ignore', out, out] })
  child.unref()
  closeSync(out)
  for (let i = 0; i < 150; i++) {
    const text = await readFile(log, 'utf8').catch(() => '')
    if (/Recording started/i.test(text)) {
      const startedAt = Date.now()
      await writeFile(join(take, 'take.json'), JSON.stringify({ device: device.udid, pid: child.pid ?? 0, startedAt } satisfies Take))
      const run: AppRun = { format: APP_RUN_FORMAT, device: { name: device.name, os: device.osVersion }, startedAt: new Date(startedAt).toISOString(), steps: [],
        ...(options.language ? { language: options.language } : {}), ...(options.orientation ? { orientation: options.orientation } : {}), ...(options.flow ? { flow: options.flow } : {}) }
      await writeFile(join(take, 'run.json'), JSON.stringify(run, null, 2) + '\n')
      await mkdir(join(localCache, 'recordings'), { recursive: true })
      await writeFile(pointer(device.udid), JSON.stringify({ take }))
      return { recording: true, take, device: device.name }
    }
    if (child.exitCode !== null || /error/i.test(text)) throw new Error(`recording-failed: ${text.trim().slice(0, 300)}`)
    await sleep(100)
  }
  throw new Error('recording-did-not-start')
}

/** The take folder this device is recording into, if any. */
export async function activeTake(udid: string) {
  try {
    const { take } = JSON.parse(await readFile(pointer(udid), 'utf8')) as { take: string }
    const { pid } = JSON.parse(await readFile(join(take, 'take.json'), 'utf8')) as Take
    process.kill(pid, 0)
    return take
  } catch {
    await rm(pointer(udid), { force: true })
    return null
  }
}

/** Seconds since this take's recording started. */
export async function takeClock(take: string) {
  const { startedAt } = JSON.parse(await readFile(join(take, 'take.json'), 'utf8')) as Take
  return () => Math.round(Date.now() - startedAt) / 1000
}

/** Adds a step to the take's log; `about` fills what the take did not know when it started (`record start`). */
export async function appendRunStep(take: string, step: RunStep, about: Pick<AppRun, 'orientation' | 'language' | 'flow'> = {}) {
  const path = join(take, 'run.json')
  const run = JSON.parse(await readFile(path, 'utf8')) as AppRun
  if (about.orientation && !run.orientation) run.orientation = about.orientation
  if (about.language && !run.language) run.language = about.language
  if (about.flow && !run.flow) run.flow = about.flow
  run.steps.push(step)
  await writeFile(path, JSON.stringify(run, null, 2) + '\n')
}

/** Ends the take and writes `<take>/recording.mp4`, and `<take>/upload.mp4` to put in the app. */
export async function stopRecording(options: { take: string, reason?: string }) {
  const take = resolve(options.take)
  const { device, pid, startedAt } = JSON.parse(await readFile(join(take, 'take.json'), 'utf8')) as Take
  // The recorder stores a frame only when the screen changes. A last, tiny change lets the final
  // screen's rest reach the file; that changed frame is too brief to be proposed as a still.
  await cleanStatusBar(device, '9:42').catch(() => undefined)
  await sleep(500)
  const at = Math.round(Date.now() - startedAt) / 1000
  try { process.kill(pid, 'SIGINT') } catch { /* already ended */ }
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0) } catch { break }
    await sleep(100)
  }
  await cleanStatusBar(device).catch(() => undefined)
  await rm(pointer(device), { force: true })
  const runPath = join(take, 'run.json')
  const run = JSON.parse(await readFile(runPath, 'utf8')) as AppRun
  run.stopped = { at, ...(options.reason ? { reason: options.reason } : {}) }
  await writeFile(runPath, JSON.stringify(run, null, 2) + '\n')
  const recording = join(take, 'recording.mp4')
  const { size } = await stat(recording)
  await rm(join(take, 'record.log'), { force: true })
  return { recording, bytes: size, seconds: at, steps: run.steps.length, ...await uploadOf(recording, join(take, 'upload.mp4')) }
}

/**
 * What goes up for the take: `upload.mp4`, encoded again only when the recording is above the upload
 * rate. A copy that cannot be made, or does not fit the upload, is said in `uploadIssue`; the recording
 * itself is kept either way.
 */
async function uploadOf(recording: string, path: string) {
  try {
    const copy = await writeUploadCopy(recording, path)
    return { upload: copy.path, uploadBytes: copy.bytes, uploadEncoded: copy.encoded,
      ...(copy.fits ? {} : { uploadIssue: 'upload-too-large: the take does not fit one upload even encoded again; record it again with fewer steps or shorter rests' }) }
  } catch (error) {
    return { upload: null, uploadIssue: `upload-copy-failed: ${(error as Error).message.split('\n').slice(-2).join(' ').trim().slice(0, 300)}` }
  }
}
