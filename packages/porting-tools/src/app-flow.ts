/**
 * An app flow: the steps an AI took in the user's app through `porting-tools sim`, kept so the same
 * walk can be run again (another language, device or app version) and so the service knows what each
 * screen shows. Positions are shares (0…1) of the app's frame in the app's orientation.
 */
import { z } from 'zod'

export const APP_FLOW_FORMAT = 'crescreendo.app-flow-1'
export const DEVICE_ORIENTATIONS = ['portrait', 'landscapeLeft', 'landscapeRight'] as const
export type DeviceOrientation = typeof DEVICE_ORIENTATIONS[number]
/** The service keeps a flow with its recording; this keeps the file small. */
export const APP_FLOW_MAX_BYTES = 256 * 1024

const share = z.number().min(0).max(1)
const point = z.tuple([share, share])
/** [x, y, width, height] as shares of the app frame. */
const box = z.tuple([share, share, share, share])
const picture = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(60_000)

/** What was tapped, as the runner saw it just before the tap. A replay looks for it again by these, in order. */
export const flowTargetSchema = z.object({
  id: z.string().min(1).max(300).optional().describe('Accessibility identifier; the same in every language.'),
  label: z.string().min(1).max(500).optional().describe('Accessibility label in the flow language.'),
  contains: z.string().min(1).max(200).optional().describe('The part of the label that names the element when the rest changes (dates, counts), chosen by whoever made the step. A replay then looks for this part instead of the whole label.'),
  type: z.string().min(1).max(40).describe('Element role as the runner names it (button, cell, text, other…).'),
  frame: box.describe('The element.'),
  point: point.describe('Where it was tapped.'),
  near: z.array(z.string().min(1).max(200)).max(3).optional().describe('Labels of the closest texts, for elements without a name of their own.'),
  path: z.array(z.string().min(1).max(60)).max(80).optional().describe('Role and sibling position of each ancestor, from the app down.'),
  picture: picture.optional().describe('Grey PNG (base64) of that part of the screen just before the tap, at point resolution.'),
  pictureFrame: box.optional(),
}).strict()

/** What the screen did after the step when it was recorded; a replay waits longer for a step that made the screen change. */
const seenSchema = z.object({
  reacted: z.number().min(0).nullable().describe('Seconds until the screen first changed, or null if it did not within a second.'),
  settle: z.number().min(0).describe('Seconds until it came to rest.'),
  rest: z.enum(['still', 'moving', 'unsettled']).describe('still: nothing changed; moving: its elements stayed put while the picture kept moving (looping decoration); unsettled: still changing at the time limit.'),
}).strict()

const common = {
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  rest: z.number().min(0).max(60).describe('Seconds to stay on the screen once it has settled.'),
  show: z.boolean().optional().describe('This screen must be offered as a still.'),
  note: z.string().min(1).max(500).optional().describe('What this screen shows and why it matters.'),
  seen: seenSchema.optional(),
}

export const flowStepSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('launch'), ...common }).strict(),
  z.object({ do: z.literal('tap'), target: flowTargetSchema, ...common }).strict(),
  z.object({ do: z.literal('longPress'), target: flowTargetSchema, seconds: z.number().min(0.1).max(10), ...common }).strict(),
  z.object({ do: z.literal('swipe'), from: point, to: point, seconds: z.number().min(0.01).max(5), ...common }).strict(),
  z.object({ do: z.literal('type'), text: z.string().min(1).max(500), ...common }).strict(),
  z.object({ do: z.literal('home'), ...common }).strict(),
  z.object({ do: z.literal('openUrl'), url: z.string().min(1).max(2000), ...common }).strict(),
  z.object({ do: z.literal('wait'), seconds: z.number().min(0.1).max(60), ...common }).strict(),
])

export const appFlowSchema = z.object({
  format: z.literal(APP_FLOW_FORMAT),
  app: z.object({
    platform: z.literal('ios'),
    bundleId: z.string().min(1).max(200),
    name: z.string().min(1).max(200).optional(),
  }).strict(),
  device: z.object({ name: z.string().min(1).max(100), os: z.string().max(20) }).strict().describe('Where the flow was recorded.'),
  orientation: z.enum(DEVICE_ORIENTATIONS).describe('Orientation the app was shown in; a replay turns the device the same way first.'),
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).describe('AppleLanguages value the app ran with.'),
  locale: z.string().regex(/^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8})*$/).describe('AppleLocale value the app ran with.'),
  launchArguments: z.array(z.string().max(500)).max(40),
  permissions: z.array(z.string().min(1).max(40)).max(20),
  setup: z.object({
    directory: z.string().min(1).max(300).optional().describe('Folder beside the flow whose contents are copied into the app data container before launch.'),
    notes: z.string().min(1).max(2000).optional().describe('How the sample data was made, so another Mac can make it again.'),
  }).strict().optional(),
  steps: z.array(flowStepSchema).max(200),
}).strict()

export type AppFlow = z.infer<typeof appFlowSchema>
export type FlowStep = z.infer<typeof flowStepSchema>
export type FlowTarget = z.infer<typeof flowTargetSchema>
export type FlowRest = 'still' | 'moving' | 'unsettled'
/** A step before the flow gives it an id and a rest. */
export type StepDraft = FlowStep extends infer Step ? Step extends FlowStep ? Omit<Step, 'id' | 'rest'> : never : never

/** The flow file as the tools write it; its size is what the upload limit counts. */
export const flowFileText = (flow: AppFlow) => JSON.stringify(flow, null, 2) + '\n'

/** Validates a flow and the size of its file. Throws with the first problems. */
export function parseAppFlow(value: unknown): AppFlow {
  const result = appFlowSchema.safeParse(value)
  if (!result.success) {
    const problems = result.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || '(flow)'}: ${issue.message}`)
    throw new Error(`invalid-flow\n${problems.join('\n')}`)
  }
  const bytes = Buffer.byteLength(flowFileText(result.data))
  if (bytes > APP_FLOW_MAX_BYTES) throw new Error(`flow-too-large: ${bytes} bytes (limit ${APP_FLOW_MAX_BYTES}); remove steps you do not need`)
  const ids = new Set<string>()
  for (const step of result.data.steps) {
    if (ids.has(step.id)) throw new Error(`invalid-flow\nsteps: step id ${step.id} is used twice`)
    ids.add(step.id)
  }
  return result.data
}

export const APP_RUN_FORMAT = 'crescreendo.app-run-1'

/**
 * One take of a flow (`run.json` beside the recording): when each step happened, in seconds from the
 * moment recording started. `sim` commands write it while recording, and so does `flow run --take`.
 */
export const appRunSchema = z.object({
  format: z.literal(APP_RUN_FORMAT),
  device: appFlowSchema.shape.device,
  language: appFlowSchema.shape.language.optional(),
  orientation: appFlowSchema.shape.orientation.optional().describe('How the app was shown; the recording is the portrait framebuffer, so a landscape take is sideways.'),
  flow: z.string().min(1).max(600).optional().describe('The flow file, relative to the take.'),
  startedAt: z.iso.datetime(),
  steps: z.array(z.object({
    id: common.id,
    do: z.enum(['launch', 'tap', 'longPress', 'swipe', 'type', 'home', 'openUrl', 'wait']),
    at: z.number().min(0).describe('When the step began.'),
    settled: z.number().min(0).nullable().describe('When the screen came to rest after it.'),
    reacted: z.number().min(0).nullable().optional(),
    shot: z.string().min(1).max(600).optional().describe('Lossless screenshot of the settled screen, relative to the take.'),
    note: common.note,
  }).strict()).max(200),
  stopped: z.object({ at: z.number().min(0), reason: z.string().max(200).optional() }).strict().optional(),
}).strict()

export type AppRun = z.infer<typeof appRunSchema>
export type RunStep = AppRun['steps'][number]

/** The next free step id: s1, s2, … */
export function nextStepId(flow: Pick<AppFlow, 'steps'>) {
  let highest = 0
  for (const step of flow.steps) {
    const match = /^s(\d+)$/.exec(step.id)
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return `s${highest + 1}`
}
