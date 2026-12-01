#!/usr/bin/env node
// Screen recording of one Simulator take, for `porting-tools keyframes`.
//   node record.mjs start <device-udid> <new-take-directory>   cleans the status bar and starts recording
//   node record.mjs stop <take-directory>                     ends the take; writes <take>/recording.mp4
// The recording stays on this computer. Only the stills the user approves are uploaded.
import { spawn, execFile } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const sleep = ms => new Promise(done => setTimeout(done, ms))
const say = value => console.log(JSON.stringify(value))
const [command, first, second] = process.argv.slice(2)
// The time App Store screenshots conventionally show; the stop step briefly changes it (see below).
const statusBar = time => ['simctl', 'status_bar', null, 'override', '--time', time, '--batteryState', 'charged',
  '--batteryLevel', '100', '--cellularMode', 'active', '--cellularBars', '4', '--wifiBars', '3', '--dataNetwork', 'wifi']

async function override(device, time) {
  const args = statusBar(time)
  args[2] = device
  await run('xcrun', args)
}

if (command === 'start' && first && second) {
  const device = first, take = resolve(second)
  if ((await readdir(take).catch(() => [])).length) throw new Error('take-directory-not-empty: choose a new directory')
  await mkdir(take, { recursive: true })
  await override(device, '9:41')
  const log = join(take, 'record.log'), out = openSync(log, 'w')
  const child = spawn('xcrun', ['simctl', 'io', device, 'recordVideo', '--codec', 'h264', '--force', join(take, 'recording.mp4')],
    { detached: true, stdio: ['ignore', out, out] })
  child.unref()
  closeSync(out)
  await writeFile(join(take, 'take.json'), JSON.stringify({ device, pid: child.pid }))
  for (let i = 0; i < 150; i++) {
    const text = await readFile(log, 'utf8').catch(() => '')
    if (/Recording started/i.test(text)) { say({ recording: true, take }); process.exit(0) }
    if (child.exitCode !== null || /error/i.test(text)) throw new Error(`recording-failed: ${text.trim().slice(0, 300)}`)
    await sleep(100)
  }
  throw new Error('recording-did-not-start')
} else if (command === 'stop' && first) {
  const take = resolve(first)
  const { device, pid } = JSON.parse(await readFile(join(take, 'take.json'), 'utf8'))
  // The recorder stores a frame only when the screen changes. A last, tiny change lets the final
  // screen's rest reach the file; that changed frame is too brief to be proposed as a still.
  await override(device, '9:42').catch(() => undefined)
  await sleep(500)
  process.kill(pid, 'SIGINT')
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0) } catch { break }
    await sleep(100)
  }
  await override(device, '9:41').catch(() => undefined)
  const { size } = await stat(join(take, 'recording.mp4'))
  await rm(join(take, 'record.log'), { force: true })
  say({ recording: join(take, 'recording.mp4'), bytes: size })
} else {
  console.error('usage: record.mjs start <device-udid> <new-take-directory> | stop <take-directory>')
  process.exitCode = 1
}
