/**
 * The one place that talks to the Crescreendo app runner (`ios-runner/`, an XCTest UI test that drives
 * another app in the Simulator). It builds the runner once per runner source and Xcode version, starts
 * one runner per device, and sends it commands on the Mac's loopback interface with a per-run token.
 * Nothing here decides what to tap; callers do.
 */
import { spawn, execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { bootDevice, listDevices, localCache } from './simulator.js'

const run = promisify(execFile)
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
/** Must equal `Commands.protocolVersion` in the Swift runner. */
const PROTOCOL = 2
const source = fileURLToPath(new URL('../ios-runner/', import.meta.url))
const cache = join(localCache, 'ios-runner')

type DeviceState = { port: number, token: string, pid: number, build: string, source: string }

export class RunnerError extends Error {}

async function files(directory: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) out.push(...await files(path))
    else if (entry.isFile()) out.push(path)
  }
  return out.sort()
}

/** Changes whenever the runner source changes. */
async function sourceHash() {
  const hash = createHash('sha256')
  for (const file of await files(source)) hash.update(relative(source, file)).update('\0').update(await readFile(file)).update('\0')
  return hash.digest('hex').slice(0, 16)
}

/** Changes whenever the runner source or the selected Xcode changes. */
async function buildKey() {
  const xcode = await run('xcodebuild', ['-version']).then(result => result.stdout, () => { throw new RunnerError('xcode-missing: install Xcode and run `xcode-select -s /Applications/Xcode.app`') })
  return createHash('sha256').update(await sourceHash()).update(xcode).digest('hex').slice(0, 16)
}

async function testRun(directory: string) {
  const products = join(directory, 'Build', 'Products')
  const found = (await readdir(products).catch(() => [])).find(name => name.endsWith('.xctestrun'))
  return found ? join(products, found) : null
}

/** Builds the runner for every Simulator once; later calls reuse the build. */
export async function buildRunner() {
  const key = await buildKey()
  const directory = join(cache, 'builds', key)
  const ready = await testRun(directory)
  if (ready) return { key, xctestrun: ready, built: false }
  await mkdir(join(cache, 'builds'), { recursive: true })
  const working = `${directory}.building-${process.pid}`, log = `${directory}.log`
  await rm(working, { recursive: true, force: true })
  const started = Date.now()
  try {
    await run('xcodebuild', ['build-for-testing', '-project', join(source, 'CrescreendoRunner.xcodeproj'), '-scheme', 'RunnerUITests',
      '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', working, '-quiet'], { maxBuffer: 64 << 20 })
  } catch (error) {
    const output = String((error as { stderr?: string, stdout?: string }).stderr ?? '') + String((error as { stdout?: string }).stdout ?? '')
    await writeFile(log, output)
    const errors = output.split('\n').filter(line => /error:/.test(line)).slice(0, 8).join('\n')
    throw new RunnerError(`runner-build-failed (log: ${log})\n${errors || output.slice(-1500)}`)
  }
  // Another process may have finished the same build meanwhile; either copy is the same.
  await rename(working, directory).catch(async () => rm(working, { recursive: true, force: true }))
  const xctestrun = await testRun(directory)
  if (!xctestrun) throw new RunnerError(`runner-build-incomplete: no .xctestrun in ${directory}`)
  return { key, xctestrun, built: true, seconds: Math.round((Date.now() - started) / 100) / 10 }
}

const statePath = (udid: string) => join(cache, 'devices', `${udid}.json`)

async function readState(udid: string): Promise<DeviceState | null> {
  try {
    return JSON.parse(await readFile(statePath(udid), 'utf8')) as DeviceState
  } catch {
    return null
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function freePort() {
  return new Promise<number>((done, fail) => {
    const server = createServer()
    server.unref()
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => typeof address === 'object' && address ? done(address.port) : fail(new Error('no-port')))
    })
  })
}

export type RunnerReply = Record<string, unknown> & { ok: boolean, ms: number }

/** A started runner on one device. */
export class Runner {
  constructor(readonly udid: string, private readonly state: DeviceState) {}

  async call<T extends RunnerReply = RunnerReply>(path: string, body: Record<string, unknown> = {}, timeoutSeconds = 120): Promise<T> {
    let response: Response
    try {
      response = await fetch(`http://127.0.0.1:${this.state.port}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': this.state.token },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutSeconds * 1000),
      })
    } catch (error) {
      throw new RunnerError(`runner-unreachable:${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const reply = await response.json() as T & { error?: string }
    if (!reply.ok) throw new RunnerError(`runner:${path}: ${reply.error ?? 'failed'}`)
    return reply
  }
}

async function healthy(udid: string, state: DeviceState) {
  try {
    const reply = await new Runner(udid, state).call<RunnerReply & { protocol: number }>('/health', {}, 2)
    return reply.protocol === PROTOCOL
  } catch {
    return false
  }
}

/** The running runner on this device, starting (and building) it when needed. */
export async function connectRunner(udid: string, log: (message: string) => void = () => undefined): Promise<Runner> {
  const existing = await readState(udid)
  // A runner started from older runner source is replaced, never mixed with newer tools.
  if (existing && existing.source === await sourceHash() && await healthy(udid, existing)) return new Runner(udid, existing)
  if (existing) await stopRunner(udid)
  const device = (await listDevices()).find(item => item.udid === udid)
  if (!device) throw new RunnerError(`device-not-found:${udid}`)
  if (device.state !== 'Booted') {
    log(`Booting ${device.name}…`)
    await bootDevice(udid)
  }
  log('Preparing the app runner (built once per Xcode version)…')
  const build = await buildRunner()
  if (build.built) log(`Built the app runner in ${build.seconds}s.`)
  const state: DeviceState = { port: await freePort(), token: randomBytes(24).toString('hex'), pid: 0, build: build.key, source: await sourceHash() }
  await mkdir(join(cache, 'devices'), { recursive: true })
  const logFile = join(cache, 'devices', `${udid}.log`), out = openSync(logFile, 'w')
  const child = spawn('xcodebuild', ['test-without-building', '-xctestrun', build.xctestrun, '-destination', `platform=iOS Simulator,id=${udid}`,
    '-only-testing:RunnerUITests/RunnerTests/testServe'], {
    detached: true, stdio: ['ignore', out, out],
    // xcodebuild hands TEST_RUNNER_-prefixed variables to the test, without the prefix.
    env: { ...process.env, TEST_RUNNER_CRESCREENDO_RUNNER_PORT: String(state.port), TEST_RUNNER_CRESCREENDO_RUNNER_TOKEN: state.token },
  })
  child.unref()
  closeSync(out)
  state.pid = child.pid ?? 0
  await writeFile(statePath(udid), JSON.stringify(state), { mode: 0o600 })
  const started = Date.now()
  // The first start on a device installs the runner; that can take a minute or two on a fresh Simulator.
  while (Date.now() - started < 300_000) {
    if (await healthy(udid, state)) return new Runner(udid, state)
    if (!alive(state.pid)) {
      const text = await readFile(logFile, 'utf8').catch(() => '')
      await rm(statePath(udid), { force: true })
      throw new RunnerError(`runner-start-failed (log: ${logFile})\n${text.split('\n').filter(line => /error|fail/i.test(line)).slice(0, 8).join('\n') || text.slice(-1500)}`)
    }
    await sleep(250)
  }
  await stopRunner(udid)
  throw new RunnerError(`runner-start-timeout (log: ${logFile})`)
}

/** Ends this device's runner. */
export async function stopRunner(udid: string) {
  const state = await readState(udid)
  if (!state) return { stopped: false }
  await new Runner(udid, state).call('/quit', {}, 2).catch(() => undefined)
  for (let i = 0; i < 50 && state.pid && alive(state.pid); i++) await sleep(100)
  if (state.pid && alive(state.pid)) process.kill(state.pid, 'SIGTERM')
  await rm(statePath(udid), { force: true })
  return { stopped: true }
}
