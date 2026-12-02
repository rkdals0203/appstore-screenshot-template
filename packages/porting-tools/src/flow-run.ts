/**
 * `porting-tools flow run`: walks a flow again, on any device and in any language the app has.
 * Before each step it waits for the screen to settle, then finds the target by identifier, name,
 * nearby texts and finally the kept picture. If nothing singles the target out, or a tap that
 * changed the screen when recorded changes nothing now, it stops and leaves what it saw, so the AI
 * can fix the step. It never retries or taps "the closest thing".
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import type { AppFlow, FlowRest, FlowStep, FlowTarget } from './app-flow.js'
import { APP_WAIT_SECONDS, appFrame, launchApp, readFlow, readableElements, REACTION_SECONDS, shownOrientation, type ActReply, type LookReply } from './app-sim.js'
import { appTranslator } from './app-strings.js'
import { findTarget, judgePicture, toPoints, type AppFrame, type PictureMatch, type ScreenElement } from './flow-target.js'
import { connectRunner, type Runner, type RunnerReply } from './ios-runner.js'
import { appendRunStep, startRecording, stopRecording, takeClock } from './recording.js'
import { localCache, openUrl, resolveDevice, screenshot } from './simulator.js'

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

/** `waited`: seconds from the start of the action call (tap, swipe, typing) until the screen settled. */
export type StepResult = { id: string, do: FlowStep['do'], by?: string, reacted: number | null, settle: number, rest: FlowRest, waited?: number, score?: number, margin?: number }

class StepFailure extends Error {
  constructor(readonly reason: string, readonly details: Record<string, unknown> = {}) {
    super(reason)
  }
}

const share = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000

/** Where to tap for this target on the screen now, in shares of the app frame, or a refusal with what was seen. */
async function locateOnce(runner: Runner, target: FlowTarget, translate: (text: string) => string[]) {
  const look = await runner.call<LookReply>('/look')
  const frame: AppFrame = appFrame(look)
  const found = findTarget(target, look.elements, translate)
  if (found.status === 'found') return { point: [share(found.point[0] / frame.width), share(found.point[1] / frame.height)] as [number, number], by: found.by }
  // A tap on empty screen (no element under it, in a tree that was read) has nothing to find; its place is the target.
  if (target.type === 'screen') return { point: target.point, by: 'point' }
  const describe = (indexes: number[]) => indexes.map(index => look.elements[index]).filter((element): element is ScreenElement => Boolean(element))
    .map(element => ({ type: element.type, ...(element.label ? { label: element.label } : {}), ...(element.id ? { id: element.id } : {}), frame: element.frame }))
  if (found.status === 'ambiguous') throw new StepFailure('more-than-one-match', { by: found.by, candidates: describe(found.candidates) })
  if (target.picture) {
    const reply = await runner.call<RunnerReply & { matches: PictureMatch[] }>('/find', { picture: target.picture, count: 3 })
    const judged = judgePicture(reply.matches)
    if (judged.status === 'found') return { point: judged.point, by: 'picture', score: judged.score, margin: judged.margin }
    throw new StepFailure(judged.status === 'ambiguous' ? 'picture-not-clear' : 'not-found', { score: judged.score, margin: judged.margin, matches: reply.matches })
  }
  throw new StepFailure('not-found')
}

/**
 * Waits for the screen to settle, then for the target to be singled out, up to APP_WAIT_SECONDS. A
 * screen can look still while content is still arriving (a small spinner), so a miss is looked at again
 * until the limit before it becomes a refusal.
 */
async function locate(runner: Runner, target: FlowTarget, translate: (text: string) => string[]) {
  const started = Date.now()
  await runner.call('/settle', { timeout: APP_WAIT_SECONDS })
  for (;;) {
    try {
      return await locateOnce(runner, target, translate)
    } catch (error) {
      if (!(error instanceof StepFailure) || Date.now() - started > APP_WAIT_SECONDS * 1000) throw error
      await sleep(250)
    }
  }
}

/** A step that changed the screen when recorded is given until APP_WAIT_SECONDS to change it again. */
const reactionWindow = (step: FlowStep) => step.seen && step.seen.reacted !== null ? APP_WAIT_SECONDS : REACTION_SECONDS

function expectReaction(step: FlowStep, reply: ActReply) {
  if (step.seen && step.seen.reacted !== null && reply.reacted === null) {
    throw new StepFailure('no-reaction', { recorded: `the screen changed ${step.seen.reacted}s after this step when recorded`, now: `nothing on the screen changed within ${APP_WAIT_SECONDS}s` })
  }
}

async function perform(runner: Runner, flow: AppFlow, flowDirectory: string, step: FlowStep, translate: (text: string) => string[], language: { language: string, locale: string }): Promise<StepResult> {
  const base = { id: step.id, do: step.do }
  switch (step.do) {
    case 'launch': {
      await launchApp(runner, { ...flow, ...language }, flowDirectory)
      const settled = await runner.call<ActReply>('/settle', {})
      return { ...base, reacted: null, settle: settled.settle, rest: settled.rest }
    }
    case 'tap':
    case 'longPress': {
      const place = await locate(runner, step.target, translate)
      const reply = await runner.call<ActReply>('/act', { do: step.do, point: place.point, reaction: reactionWindow(step), ...(step.do === 'longPress' ? { seconds: step.seconds } : {}) })
      expectReaction(step, reply)
      return { ...base, by: place.by, reacted: reply.reacted, settle: reply.settle, rest: reply.rest, waited: reply.acting + reply.waited, ...('score' in place ? { score: place.score, margin: place.margin } : {}) }
    }
    case 'swipe': {
      await runner.call('/settle', {})
      const reply = await runner.call<ActReply>('/act', { do: 'swipe', point: step.from, to: step.to, seconds: step.seconds, reaction: reactionWindow(step) })
      expectReaction(step, reply)
      return { ...base, reacted: reply.reacted, settle: reply.settle, rest: reply.rest, waited: reply.acting + reply.waited }
    }
    case 'type':
    case 'home': {
      await runner.call('/settle', {})
      const reply = await runner.call<ActReply>('/act', { do: step.do, ...(step.do === 'type' ? { text: step.text } : {}), reaction: reactionWindow(step) })
      expectReaction(step, reply)
      return { ...base, reacted: reply.reacted, settle: reply.settle, rest: reply.rest, waited: reply.acting + reply.waited }
    }
    case 'openUrl': {
      await openUrl(runner.udid, step.url)
      const settled = await runner.call<ActReply>('/settle', {})
      return { ...base, reacted: null, settle: settled.settle, rest: settled.rest }
    }
    case 'wait':
      await sleep(step.seconds * 1000)
      return { ...base, reacted: null, settle: 0, rest: 'still' }
  }
}

/**
 * Runs the flow. Without `take` it is a check (no recording, no rests). With `take` it records the
 * screen into that new folder, rests on each screen as the flow says and takes a still at each
 * `show` step. `language`/`locale` replace the flow's.
 */
export async function runFlow(options: { flow: string, device?: string, take?: string, language?: string, locale?: string }) {
  const flowPath = resolve(options.flow)
  const flow = await readFlow(flowPath)
  const device = await resolveDevice(options.device)
  const runner = await connectRunner(device.udid, message => console.error(message))
  const language = { language: options.language ?? flow.language, locale: options.locale ?? flow.locale }
  const { translate, pairs } = await appTranslator(device.udid, flow.app.bundleId, flow.language, language.language)
  const take = options.take ? resolve(options.take) : null
  // Recording starts once the opening launch has settled: before it the Simulator still shows the last
  // run's screen (12-01: an English dialog opened a Korean take) and then the white launch screen.
  const recorder: { clock: (() => number) | null } = { clock: null }
  const record = async () => {
    if (!take || recorder.clock) return
    // The take is turned as the app sits now, which a replay need not share with the run the flow was made in.
    await startRecording({ take, device: device.udid, language: language.language, orientation: (await shownOrientation(runner)) ?? flow.orientation, flow: relative(take, flowPath) })
    recorder.clock = await takeClock(take)
  }
  const recording = () => recorder.clock !== null
  const clock = () => recorder.clock?.() ?? 0
  const results: StepResult[] = []
  const started = Date.now()
  for (const [index, step] of flow.steps.entries()) {
    if (!(index === 0 && step.do === 'launch')) await record()
    const began = clock()
    try {
      const result = await perform(runner, flow, dirname(flowPath), step, translate, language)
      results.push(result)
      if (!take) continue
      await record()
      const settledAt = clock()
      let shot: string | undefined
      if (step.show) {
        await mkdir(join(take, 'shots'), { recursive: true })
        shot = join('shots', `${step.id}.png`)
        await screenshot(device.udid, join(take, shot), (await shownOrientation(runner)) ?? flow.orientation)
      }
      // An action's moment is when its call began (the touch lies within the call), not when finding its target began.
      const at = result.waited === undefined ? began : Math.round((settledAt - result.waited) * 1000) / 1000
      await appendRunStep(take, { id: step.id, do: step.do, at, settled: settledAt, reacted: result.reacted, ...(shot ? { shot } : {}), ...(step.note ? { note: step.note } : {}) })
      await sleep(step.rest * 1000)
    } catch (error) {
      if (!(error instanceof StepFailure)) {
        if (take && recording()) await stopRecording({ take, reason: `error at ${step.id}` }).catch(() => undefined)
        throw error
      }
      // Leave what the runner saw, for the AI to fix this step.
      const folder = take ?? join(localCache, 'checks', device.udid)
      await mkdir(folder, { recursive: true })
      const shot = join(folder, `failed-${step.id}.png`)
      await screenshot(device.udid, shot, (await shownOrientation(runner).catch(() => null)) ?? flow.orientation).catch(() => undefined)
      const look = await runner.call<LookReply>('/look').catch(() => null)
      const failure = { step: step.id, index, do: step.do, reason: error.reason, ...error.details, ...(step.do === 'tap' || step.do === 'longPress' ? { target: describeTarget(step.target, look) } : {}),
        shot, elements: look ? readableElements(look.elements) : 'unavailable' }
      await writeFile(join(folder, `failed-${step.id}.json`), JSON.stringify(failure, null, 2) + '\n')
      const stopped = take && recording() ? await stopRecording({ take, reason: `${error.reason} at ${step.id}` }) : null
      return { ok: false, device: device.name, language: language.language, translations: pairs, failed: failure, done: results,
        ...(stopped ? { take, recording: stopped.recording, upload: stopped.upload, ...(stopped.uploadIssue ? { uploadIssue: stopped.uploadIssue } : {}) } : {}) }
    }
  }
  const stopped = take && recording() ? await stopRecording({ take }) : null
  return { ok: true, device: device.name, language: language.language, translations: pairs, seconds: Math.round((Date.now() - started) / 100) / 10, steps: results,
    ...(stopped ? { take, recording: stopped.recording, recordingSeconds: stopped.seconds, upload: stopped.upload,
      ...(stopped.uploadIssue ? { uploadIssue: stopped.uploadIssue } : {}) } : {}) }
}

/** The recorded target in words and points on this screen, for a failure report. */
function describeTarget(target: FlowTarget, look: LookReply | null) {
  const frame = look ? appFrame(look) : null
  return {
    ...(target.id ? { id: target.id } : {}), ...(target.label ? { label: target.label } : {}), type: target.type,
    ...(target.near ? { near: target.near } : {}), recordedFrame: frame ? toPoints(target.frame, frame).map(value => Math.round(value * 10) / 10) : target.frame,
  }
}
