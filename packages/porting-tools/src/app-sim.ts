/**
 * `porting-tools sim …`: the AI's hands in the user's app. Each successful action waits for the
 * screen to settle and adds one step to the flow file, so the flow is simply what the AI did.
 * Positions the AI gives are points, as `sim look` lists them.
 */
import { execFile } from 'node:child_process'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { APP_FLOW_FORMAT, DEVICE_ORIENTATIONS, flowFileText, nextStepId, parseAppFlow, type AppFlow, type DeviceOrientation, type FlowRest, type FlowStep, type StepDraft } from './app-flow.js'
import { describeTarget, pictureRect, toShares, visibleElements, type AppFrame, type ScreenElement } from './flow-target.js'
import { connectRunner, stopRunner, type Runner, type RunnerReply } from './ios-runner.js'
import { activeTake, appendRunStep, takeClock } from './recording.js'
import { appContainer, cleanStatusBar, grantPermissions, localCache, openUrl, resolveDevice, screenshot, type SimulatorDevice } from './simulator.js'

const run = promisify(execFile)
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

/** `tree: 'unavailable'` when the app refused its element tree; then `elements` is empty. */
export type LookReply = RunnerReply & { frame: [number, number, number, number], elements: ScreenElement[], tree?: 'unavailable', treeError?: string }
/** `acting`: seconds the action call took (the touch happened within it); `waited`: from its end until the screen rested. */
export type ActReply = RunnerReply & { picture?: string, reacted: number | null, settled: boolean, rest: FlowRest, settle: number, acting: number, waited: number, tree: string }
/** How long a recorded action waits for a first change; 12-01 taps changed the screen within 0.1–0.7 s. */
export const REACTION_SECONDS = 1
/** The longest a replay waits for the app: for the screen to settle, a target to appear, or a recorded reaction. */
export const APP_WAIT_SECONDS = 10

export async function readFlow(path: string) {
  return parseAppFlow(JSON.parse(await readFile(path, 'utf8')))
}

export async function writeFlow(path: string, flow: AppFlow) {
  const checked = parseAppFlow(flow)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, flowFileText(checked))
}

export const appFrame = (look: { frame: [number, number, number, number] }): AppFrame => ({ width: look.frame[2], height: look.frame[3] })

/** Says so when the app refused its element tree: taps then rest on the point and the kept picture. */
export const treeNote = (look: LookReply) => look.tree === 'unavailable'
  ? { tree: `unavailable (${look.treeError ?? 'refused'}): tap with --point; replays find these steps by their kept picture` } : {}

/**
 * The element list an AI reads, one line each: role, #identifier, "label", =value, flags, then
 * [x, y, width, height] in points. Things on screen only, not wrappers.
 */
export function readableElements(elements: ScreenElement[]) {
  return visibleElements(elements).map(({ element }) => [
    element.type,
    element.id ? `#${element.id}` : '',
    element.label ? JSON.stringify(element.label) : '',
    element.value ? `=${JSON.stringify(element.value)}` : '',
    element.placeholder ? `placeholder ${JSON.stringify(element.placeholder)}` : '',
    element.enabled === false ? 'disabled' : '',
    element.selected ? 'selected' : '',
    `[${element.frame.join(', ')}]`,
  ].filter(Boolean).join(' '))
}

/** Copies the sample-data folder into the app's data container, replacing the folders it brings. */
export async function placeSetup(udid: string, bundleId: string, directory: string) {
  const container = await appContainer(udid, bundleId, 'data')
  if (!container) throw new Error(`app-not-installed:${bundleId}`)
  const entries = await readdir(directory).catch(() => { throw new Error(`setup-missing: ${directory} (the flow's setup.directory, beside the flow file)`) })
  for (const entry of entries) {
    if (entry.startsWith('.')) continue
    await rm(join(container, entry), { recursive: true, force: true })
    await cp(join(directory, entry), join(container, entry), { recursive: true })
  }
}

async function appName(udid: string, bundleId: string) {
  const bundle = await appContainer(udid, bundleId, 'app')
  if (!bundle) throw new Error(`app-not-installed:${bundleId}: build it for the Simulator and run \`xcrun simctl install ${udid} <App.app>\``)
  for (const key of ['CFBundleDisplayName', 'CFBundleName']) {
    const name = await run('plutil', ['-extract', key, 'raw', join(bundle, 'Info.plist')]).then(result => result.stdout.trim(), () => '')
    if (name) return name.slice(0, 200)
  }
  return undefined
}

export const languageArguments = (language: string, locale: string) => ['-AppleLanguages', `(${language})`, '-AppleLocale', locale]

/**
 * How the app sits on the screen now, as the runner measures it from where the app's own corners land on
 * the device's portrait framebuffer. Not the device orientation, which the app need not follow (12-02: with
 * no Simulator window, Fold War launched the same way up whatever orientation the device was given).
 * Stills and takes are turned by it, and the device is turned to match, so a replay asks for the same side.
 * Null while the runner holds no running app.
 */
export async function shownOrientation(runner: Runner): Promise<DeviceOrientation | null> {
  const { orientation, shown } = await runner.call<RunnerReply & { orientation: string, shown?: string }>('/orientation')
  if (shown === undefined) return null
  if (!(DEVICE_ORIENTATIONS as readonly string[]).includes(shown)) {
    throw new Error(`app-upside-down: the app is shown ${shown}; turn the Simulator upright (Device > Rotate) and launch again`)
  }
  if (orientation !== shown) await runner.call('/orientation', { set: shown })
  return shown as DeviceOrientation
}

/** Turns the device as the flow says, grants permissions, places sample data, cleans the status bar and launches the app. */
export async function launchApp(runner: Runner, flow: Pick<AppFlow, 'app' | 'permissions' | 'launchArguments' | 'setup' | 'language' | 'locale'> & { orientation?: DeviceOrientation }, flowDirectory: string) {
  const { udid } = runner
  if (flow.orientation) await runner.call('/orientation', { set: flow.orientation })
  await grantPermissions(udid, flow.app.bundleId, flow.permissions)
  if (flow.setup?.directory) await placeSetup(udid, flow.app.bundleId, resolve(flowDirectory, flow.setup.directory))
  await cleanStatusBar(udid)
  return runner.call<RunnerReply & { frame: [number, number, number, number] }>('/app', {
    bundleId: flow.app.bundleId, launch: true, arguments: [...languageArguments(flow.language, flow.locale), ...flow.launchArguments],
  })
}

async function shotPath(flowPath: string, take: string | null, id: string) {
  const directory = take ? join(take, 'shots') : join(dirname(flowPath), 'shots')
  await mkdir(directory, { recursive: true })
  return join(directory, `${id}.png`)
}

type StepOptions = { note?: string, show?: boolean, rest?: number }

/** Adds a performed step to the flow, takes its still if asked, and logs it to a recording in progress. */
async function keepStep(device: SimulatorDevice, runner: Runner, flowPath: string, step: StepDraft, options: StepOptions, timing: { receivedAt: number, waited: number, reacted: number | null }) {
  const flow = await readFlow(flowPath)
  const id = nextStepId(flow)
  const full = { ...step, id, rest: options.rest ?? 2, ...(options.show ? { show: true } : {}), ...(options.note ? { note: options.note } : {}) } as FlowStep
  flow.steps.push(full)
  await writeFlow(flowPath, flow)
  const take = await activeTake(device.udid)
  const shown = (await shownOrientation(runner)) ?? flow.orientation
  let shot: string | undefined
  if (options.show) {
    shot = await shotPath(flowPath, take, id)
    await screenshot(device.udid, shot, shown)
  }
  if (take) {
    const clock = await takeClock(take)
    const lag = (Date.now() - timing.receivedAt) / 1000
    const settledAt = Math.round((clock() - lag) * 1000) / 1000
    await appendRunStep(take, { id, do: full.do, at: Math.round((settledAt - timing.waited) * 1000) / 1000, settled: settledAt, reacted: timing.reacted,
      ...(shot ? { shot: relative(take, shot) } : {}), ...(options.note ? { note: options.note } : {}) },
    { orientation: shown, language: flow.language, flow: relative(take, flowPath) })
  }
  return { id, shot }
}

async function lookNow(runner: Runner) {
  return runner.call<LookReply>('/look')
}

async function session(options: { device?: string, flow?: string, app?: string }) {
  const device = await resolveDevice(options.device)
  const runner = await connectRunner(device.udid, message => console.error(message))
  const flowPath = options.flow ? resolve(options.flow) : undefined
  const flow = flowPath ? await readFlow(flowPath).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }) : null
  const bundleId = options.app ?? flow?.app.bundleId
  if (options.app && flow && flow.app.bundleId !== options.app) throw new Error(`flow-app-mismatch: ${flowPath} is for ${flow.app.bundleId}`)
  return { device, runner, flowPath, flow, bundleId }
}

/** Attaches to the app when the runner is not holding it yet (another command launched it earlier). */
async function attach(runner: Runner, bundleId: string | undefined) {
  if (bundleId) await runner.call('/app', { bundleId })
}

/** `sim launch`: starts (or restarts) the app; the first launch creates the flow file. */
export async function simLaunch(options: { device?: string, flow: string, app?: string, language?: string, locale?: string, allow?: string[], args?: string[], setup?: string, setupNotes?: string, orientation?: string } & StepOptions) {
  const { device, runner, flowPath, flow: existing, bundleId } = await session(options)
  if (!bundleId) throw new Error('app-required: pass --app <bundle id> for a new flow')
  let flow = existing
  if (!flow) {
    const setupDirectory = options.setup ? relative(dirname(flowPath!), resolve(options.setup)) : undefined
    if (setupDirectory && (setupDirectory.startsWith('..') || isAbsolute(setupDirectory))) throw new Error('setup-outside-flow-folder: keep the sample data folder beside the flow file')
    const name = await appName(device.udid, bundleId)
    flow = {
      format: APP_FLOW_FORMAT, app: { platform: 'ios', bundleId, ...(name ? { name } : {}) }, device: { name: device.name, os: device.osVersion },
      orientation: 'portrait', language: options.language ?? 'en', locale: options.locale ?? 'en_US', launchArguments: options.args ?? [],
      permissions: options.allow ?? [], ...(setupDirectory || options.setupNotes ? { setup: { ...(setupDirectory ? { directory: setupDirectory } : {}), ...(options.setupNotes ? { notes: options.setupNotes } : {}) } } : {}),
      steps: [],
    }
  } else if (options.language || options.locale || options.allow || options.args || options.setup || options.setupNotes || options.orientation) {
    throw new Error('flow-settings-fixed: language, orientation, permissions, arguments and sample data are set by the first launch; edit the flow file to change them')
  } else {
    await appName(device.udid, bundleId)
  }
  // A new flow starts from a known orientation, not whatever an earlier session left the device in.
  const wanted = options.orientation ?? 'portrait'
  if (!existing && !(DEVICE_ORIENTATIONS as readonly string[]).includes(wanted)) throw new Error(`unknown-orientation:${wanted}: one of ${DEVICE_ORIENTATIONS.join(', ')}`)
  await launchApp(runner, existing ? flow : { ...flow, orientation: wanted as DeviceOrientation }, dirname(flowPath!))
  if (!existing) {
    flow.orientation = (await shownOrientation(runner)) ?? flow.orientation
    await writeFlow(flowPath!, flow)
  }
  const settled = await runner.call<ActReply>('/settle', {})
  const kept = await keepStep(device, runner, flowPath!, { do: 'launch', seen: { reacted: null, settle: settled.settle, rest: settled.rest } }, options,
    { receivedAt: Date.now(), waited: settled.settle, reacted: null })
  const look = await lookNow(runner)
  return { step: kept.id, ...(kept.shot ? { shot: kept.shot } : {}), screen: { rest: settled.rest, settle: settled.settle }, elements: readableElements(look.elements) }
}

/** `sim look`: what is on the screen now, with a screenshot file to view. Records nothing. */
export async function simLook(options: { device?: string, flow?: string, app?: string, shot?: string }) {
  const { device, runner, bundleId } = await session(options)
  await attach(runner, bundleId)
  const look = await lookNow(runner)
  const shot = resolve(options.shot ?? join(localCache, 'looks', `${device.udid}.png`))
  await mkdir(dirname(shot), { recursive: true })
  await screenshot(device.udid, shot, (await shownOrientation(runner)) ?? 'portrait')
  return { device: device.name, app: { width: look.frame[2], height: look.frame[3] }, shot, ...treeNote(look), elements: readableElements(look.elements) }
}

/** A point the AI gave, in points; refused when it is not on the app's screen (a layout guessed, not looked at). */
function onePoint(text: string | undefined, name: string, frame: AppFrame): [number, number] {
  const parts = text?.split(',').map(Number)
  if (!parts || parts.length !== 2 || parts.some(value => !Number.isFinite(value))) throw new Error(`${name}-required: give x,y in points as \`sim look\` lists them`)
  const [x, y] = parts as [number, number]
  if (x < 0 || y < 0 || x > frame.width || y > frame.height) throw new Error(`${name}-off-screen: ${x},${y} is outside the app's ${frame.width}×${frame.height} points; run \`sim look\``)
  return [x, y]
}

/** The element the AI means, or an error that lists the candidates. */
function chosenPoint(look: LookReply, options: { id?: string, label?: string, contains?: string, point?: string }): [number, number] {
  if (options.point) return onePoint(options.point, 'point', appFrame(look))
  const matches = look.elements.filter(element => options.id ? element.id === options.id
    : options.contains !== undefined ? (element.label ?? '').includes(options.contains)
      : options.label !== undefined && element.label === options.label)
  if (matches.length === 1) {
    const [x, y, w, h] = matches[0]!.frame
    return [x + w / 2, y + h / 2]
  }
  const what = options.id ? `id ${options.id}` : options.contains !== undefined ? `a label containing ${options.contains}` : `label ${options.label}`
  if (!matches.length) throw new Error(`not-on-screen: no element with ${what}; run \`sim look\``)
  throw new Error(`more-than-one: ${matches.length} elements with ${what}; tap one with --point x,y\n${matches.map(element => `  ${element.type} [${element.frame.join(', ')}]`).join('\n')}`)
}

type ActOptions = { device?: string, flow: string } & StepOptions

async function performAndKeep(options: ActOptions, build: (runner: Runner, look: LookReply) => { body: Record<string, unknown>, step: (reply: ActReply) => StepDraft }) {
  const { device, runner, flowPath, flow } = await session(options)
  if (!flow) throw new Error('flow-not-started: begin with `sim launch --app <bundle id> --flow <file>`')
  await attach(runner, flow.app.bundleId)
  const look = await lookNow(runner)
  const { body, step } = build(runner, look)
  const reply = await runner.call<ActReply>('/act', { reaction: REACTION_SECONDS, ...body })
  const receivedAt = Date.now()
  const made = step(reply)
  const kept = await keepStep(device, runner, flowPath!, { ...made, seen: { reacted: reply.reacted, settle: reply.settle, rest: reply.rest } } as StepDraft,
    options, { receivedAt, waited: reply.waited + reply.acting, reacted: reply.reacted })
  const after = await lookNow(runner)
  return {
    step: kept.id, ...(kept.shot ? { shot: kept.shot } : {}),
    screen: { changed: reply.reacted !== null, rest: reply.rest, settle: reply.settle },
    ...treeNote(after),
    elements: readableElements(after.elements),
  }
}

/** `sim tap` and `sim long-press`. */
export async function simTap(options: ActOptions & { id?: string, label?: string, contains?: string, point?: string, seconds?: number, long?: boolean }) {
  return performAndKeep(options, (_runner, look) => {
    const frame = appFrame(look)
    const point = chosenPoint(look, options)
    const { target } = describeTarget(look.elements, frame, point)
    const keep = pictureRect(target, frame)
    return {
      body: { do: options.long ? 'longPress' : 'tap', point: target.point, keep, ...(options.long ? { seconds: options.seconds ?? 1 } : {}) },
      step: reply => {
        const kept = { ...target, ...(options.contains ? { contains: options.contains } : {}), ...(reply.picture ? { picture: reply.picture, pictureFrame: toShares(keep, frame) } : {}) }
        return options.long ? { do: 'longPress', target: kept, seconds: options.seconds ?? 1 } : { do: 'tap', target: kept }
      },
    }
  })
}

export async function simSwipe(options: ActOptions & { from?: string, to?: string, seconds?: number }) {
  return performAndKeep(options, (_runner, look) => {
    const frame = appFrame(look)
    const share = ([x, y]: [number, number]): [number, number] => [Math.round(Math.min(1, Math.max(0, x / frame.width)) * 10000) / 10000, Math.round(Math.min(1, Math.max(0, y / frame.height)) * 10000) / 10000]
    const from = share(onePoint(options.from, 'from', frame)), to = share(onePoint(options.to, 'to', frame))
    const seconds = options.seconds ?? 0.05
    return { body: { do: 'swipe', point: from, to, seconds }, step: () => ({ do: 'swipe', from, to, seconds }) }
  })
}

export async function simType(options: ActOptions & { text?: string }) {
  const text = options.text
  if (!text) throw new Error('text-required')
  return performAndKeep(options, () => ({ body: { do: 'type', text }, step: () => ({ do: 'type', text }) }))
}

export async function simHome(options: ActOptions) {
  return performAndKeep(options, () => ({ body: { do: 'home' }, step: () => ({ do: 'home' }) }))
}

/** `sim open-url`: a deep link through the Simulator; then waits for the screen like any step. */
export async function simOpenUrl(options: ActOptions & { url?: string }) {
  const url = options.url
  if (!url) throw new Error('url-required')
  const { device, runner, flowPath, flow } = await session(options)
  if (!flow) throw new Error('flow-not-started: begin with `sim launch --app <bundle id> --flow <file>`')
  await attach(runner, flow.app.bundleId)
  await openUrl(device.udid, url)
  const settled = await runner.call<ActReply>('/settle', {})
  const kept = await keepStep(device, runner, flowPath!, { do: 'openUrl', url, seen: { reacted: null, settle: settled.settle, rest: settled.rest } }, options,
    { receivedAt: Date.now(), waited: settled.settle, reacted: null })
  const after = await lookNow(runner)
  return { step: kept.id, ...(kept.shot ? { shot: kept.shot } : {}), screen: { rest: settled.rest, settle: settled.settle }, elements: readableElements(after.elements) }
}

/** `sim wait`: stays on the screen (for something that takes time in the app, like a recording). */
export async function simWait(options: ActOptions & { seconds?: number }) {
  const seconds = options.seconds
  if (!seconds || seconds <= 0) throw new Error('seconds-required')
  const { device, runner, flowPath, flow } = await session(options)
  if (!flow) throw new Error('flow-not-started: begin with `sim launch --app <bundle id> --flow <file>`')
  await sleep(seconds * 1000)
  const kept = await keepStep(device, runner, flowPath!, { do: 'wait', seconds }, { ...options, rest: options.rest ?? 0 }, { receivedAt: Date.now(), waited: 0, reacted: null })
  return { step: kept.id, ...(kept.shot ? { shot: kept.shot } : {}) }
}

export async function simStop(options: { device?: string }) {
  const device = await resolveDevice(options.device)
  return stopRunner(device.udid)
}
