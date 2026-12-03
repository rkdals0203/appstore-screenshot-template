import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { APP_FLOW_MAX_BYTES, appRunSchema, nextStepId, parseAppFlow } from '../dist/app-flow.js'
import { describeTarget, findTarget, judgePicture, pictureRect } from '../dist/flow-target.js'
import { extractKeyframes } from '../dist/keyframe-video.js'

const run = promisify(execFile)
const app = { width: 402, height: 874 }
const flow = steps => ({
  format: 'crescreendo.app-flow-1', app: { platform: 'ios', bundleId: 'com.example.app' }, device: { name: 'iPhone 17 Pro', os: '26.3' },
  orientation: 'portrait', language: 'en', locale: 'en_US', launchArguments: [], permissions: [], steps,
})

/** Reverse Mic's home screen as the runner lists it (12-01): three buttons without names, texts under two. */
function reverseMicHome(shift = 0) {
  return [
    { type: 'application', frame: [0, 0, 402, 874], label: 'Reverse Mic' },
    { type: 'window', frame: [0, 0, 402, 874], parent: 0 },
    { type: 'other', frame: [0, 0, 402, 874], parent: 1 },
    { type: 'text', frame: [33, 338 + shift, 48, 16], parent: 2, label: '00:00.0' },
    { type: 'text', frame: [322, 338 + shift, 47, 16], parent: 2, label: '02:00.0' },
    { type: 'other', frame: [18, 385 + shift, 161, 116], parent: 2 },
    { type: 'other', frame: [223, 385 + shift, 161, 116], parent: 2 },
    { type: 'text', frame: [80, 515 + shift, 37, 20], parent: 2, label: '역재생' },
    { type: 'text', frame: [291, 515 + shift, 25, 20], parent: 2, label: '재생' },
    { type: 'other', frame: [141, 559 + shift, 120, 120], parent: 2 },
  ]
}

/** Fold War's placement screen (12-01): each player has a Ready button with the same identifier and name. */
function foldWarPlacement(ready = 'Ready') {
  return [
    { type: 'application', frame: [0, 0, 874, 402] },
    { type: 'other', frame: [0, 0, 874, 402], parent: 0 },
    { type: 'button', frame: [9, 288, 44, 44], parent: 1, label: 'Shuffle' },
    { type: 'button', frame: [9, 338, 44, 44], parent: 1, id: 'checkmark', label: ready },
    { type: 'button', frame: [821, 288, 44, 44], parent: 1, label: 'Shuffle' },
    { type: 'button', frame: [821, 338, 44, 44], parent: 1, id: 'checkmark', label: ready },
  ]
}

test('a flow is checked as a whole: format, unique step ids, size', () => {
  const launch = { do: 'launch', id: 's1', rest: 2 }
  assert.equal(parseAppFlow(flow([launch])).steps.length, 1)
  assert.throws(() => parseAppFlow(flow([launch, { ...launch }])), /step id s1 is used twice/)
  assert.throws(() => parseAppFlow({ ...flow([launch]), orientation: 'landscape' }), /invalid-flow/)
  assert.throws(() => parseAppFlow(flow([{ do: 'tap', id: 's2', rest: 2 }])), /invalid-flow/)
  const target = { type: 'button', frame: [0, 0, 0.1, 0.1], point: [0.05, 0.05], picture: 'A'.repeat(2_000) }
  const many = Array.from({ length: 200 }, (_, i) => ({ do: 'tap', id: `s${i + 1}`, rest: 0, target, note: 'x'.repeat(500) }))
  assert.ok(JSON.stringify(flow(many)).length > APP_FLOW_MAX_BYTES)
  assert.throws(() => parseAppFlow(flow(many)), /flow-too-large/)
  assert.equal(nextStepId({ steps: [launch, { id: 's7' }, { id: 'menu' }] }), 's8')
})

test('a take run, as flow run writes it, is checked by the same definition the service uses', () => {
  const run = {
    format: 'crescreendo.app-run-1', device: { name: 'iPhone 17 Pro', os: '26.3' }, startedAt: '2026-12-01T17:54:16.712Z',
    steps: [
      { id: 's1', do: 'launch', at: 0, settled: 0.044, reacted: null, shot: 'shots/s1.png', note: 'Home: start a match.' },
      { id: 's2', do: 'tap', at: 4.426, settled: 8.061, reacted: 0.675 },
    ],
    language: 'ko', orientation: 'landscapeRight', flow: '../flow.json', stopped: { at: 55.122 },
  }
  assert.equal(appRunSchema.parse(run).steps.length, 2)
  assert.equal(appRunSchema.safeParse({ ...run, orientation: 'landscape' }).success, false)
  assert.equal(appRunSchema.safeParse({ ...run, steps: [{ ...run.steps[1], do: 'pinch' }] }).success, false)
})

test('a tap records the most specific element under it, the texts beside it and its place in the tree', () => {
  const { target, index } = describeTarget(reverseMicHome(), app, [98, 443])
  assert.equal(index, 5)
  assert.equal(target.type, 'other')
  assert.equal(target.label, undefined)
  assert.deepEqual(target.near, ['역재생', '00:00.0'])
  assert.deepEqual(target.path, ['application:0', 'window:0', 'other:0', 'other:0'])
  assert.deepEqual(pictureRect(target, app), [38, 385, 120, 116])
  // An app that refuses its tree leaves only the point (and, later, the kept picture).
  assert.equal(describeTarget([], app, [98, 443]).target.type, 'unknown')
})

test('a button without a name is found again by the text beside it after the layout moves', () => {
  const { target } = describeTarget(reverseMicHome(), app, [98, 443])
  // After a recording the controls sit 89 points higher (12-01): the old point would miss.
  const found = findTarget(target, reverseMicHome(-89))
  assert.equal(found.status, 'found')
  assert.equal(found.by, 'near')
  assert.equal(found.index, 5)
  assert.deepEqual(found.point.map(Math.round), [98, 354])
})

test('two elements with the same identifier and name are told apart by their place in the tree, else refused', () => {
  const elements = foldWarPlacement()
  const right = describeTarget(elements, { width: 874, height: 402 }, [843, 360]).target
  assert.equal(right.id, 'checkmark')
  const found = findTarget(right, elements)
  assert.equal(found.status, 'found')
  assert.equal(found.index, 5)
  const withoutPlace = { ...right, path: undefined, near: undefined }
  const refused = findTarget(withoutPlace, elements)
  assert.equal(refused.status, 'ambiguous')
  assert.deepEqual(refused.candidates, [3, 5])
})

test('names are compared in the replay language through the app translations', () => {
  const target = describeTarget(foldWarPlacement(), { width: 874, height: 402 }, [31, 360]).target
  const korean = foldWarPlacement('준비').map(element => element.id ? { ...element, id: undefined } : element)
  assert.equal(findTarget({ ...target, id: undefined }, korean).status, 'missing')
  const translate = text => text === 'Ready' ? ['Ready', '준비'] : [text]
  const found = findTarget({ ...target, id: undefined }, korean, translate)
  assert.equal(found.status, 'found')
  assert.equal(found.by, 'label')
  assert.equal(found.index, 3)
})

test('a name with a changing part is found by the part the step maker chose, and only that part', () => {
  const row = age => ({ type: 'button', frame: [0, 182, 390, 77], parent: 1, label: `Hello world backwards\n00:02\n${age}\n181.4 KB` })
  const other = { type: 'button', frame: [0, 259, 390, 77], parent: 1, label: 'Happy birthday reversed\n00:04\n12시간 전\n393.7 KB' }
  const elements = age => [{ type: 'application', frame: [0, 0, 390, 844] }, { type: 'other', frame: [0, 0, 390, 844], parent: 0 }, row(age), other]
  const recorded = describeTarget(elements('11시간 전'), { width: 390, height: 844 }, [195, 220]).target
  assert.equal(findTarget(recorded, elements('12시간 전')).status, 'missing')
  const found = findTarget({ ...recorded, contains: 'Hello world backwards' }, elements('12시간 전'))
  assert.equal(found.status, 'found')
  assert.equal(found.index, 2)
  assert.equal(findTarget({ ...recorded, contains: '00:0' }, elements('12시간 전')).status, 'ambiguous')
})

test('a kept picture is used only when its best place is clearly better than any other (values seen 12-01)', () => {
  assert.equal(judgePicture([{ point: [0.85, 0.15], score: 0.995 }, { point: [0.77, 0.88], score: 0.339 }]).status, 'found')
  // The same note icon on every row.
  assert.equal(judgePicture([{ point: [0.1, 0.35], score: 0.998 }, { point: [0.1, 0.63], score: 0.998 }]).status, 'ambiguous')
  // List rows that look alike: the best place was right, but not clearly; refused rather than risked.
  assert.equal(judgePicture([{ point: [0.5, 0.26], score: 0.985 }, { point: [0.57, 0.44], score: 0.76 }]).status, 'ambiguous')
  // The button is not on this screen.
  assert.equal(judgePicture([{ point: [0.5, 0.5], score: 0.38 }, { point: [0.2, 0.2], score: 0.36 }]).status, 'missing')
  assert.equal(judgePicture([]).status, 'missing')
})

const hasFfmpeg = await run('ffmpeg', ['-version']).then(() => true, () => false)

test('keyframes read the take run: stills name their step, show steps keep a still, landscape takes are turned', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'keyframes-run-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const video = join(directory, 'recording.mp4')
  // A portrait framebuffer recording of a landscape app: blue rests, yellow flashes by, red rests.
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2040a0:s=300x600:d=2:r=30', '-f', 'lavfi', '-i', 'color=c=0xf0c020:s=300x600:d=0.4:r=30',
    '-f', 'lavfi', '-i', 'color=c=0xd02020:s=300x600:d=3:r=30', '-filter_complex', '[0][1][2]concat=n=3:v=1,format=yuv420p', '-c:v', 'libx264', video])
  await mkdir(join(directory, 'shots'))
  for (const [name, colour] of [['s1', '#2040a0'], ['s2', '#f0c020']]) {
    await sharp({ create: { width: 600, height: 300, channels: 3, background: colour } }).png().toFile(join(directory, 'shots', `${name}.png`))
  }
  await writeFile(join(directory, 'run.json'), JSON.stringify({
    format: 'crescreendo.app-run-1', device: { name: 'iPhone 17 Pro', os: '26.3' }, orientation: 'landscapeRight', startedAt: '2026-12-01T00:00:00Z',
    steps: [
      { id: 's1', do: 'launch', at: 0, settled: 0.05, reacted: null, shot: 'shots/s1.png', note: 'Home' },
      { id: 's2', do: 'tap', at: 2.0, settled: 2.1, reacted: 0.1, shot: 'shots/s2.png', note: 'A flash' },
      { id: 's3', do: 'tap', at: 2.4, settled: 2.5, reacted: 0.1 },
    ],
    stopped: { at: 5.4 },
  }))
  const result = await extractKeyframes({ video, directory: join(directory, 'keyframes') })
  assert.equal(result.rotated, 90)
  assert.deepEqual(result.size, { width: 600, height: 300 })
  const byStep = Object.fromEntries(result.candidates.map(candidate => [candidate.step, candidate]))
  assert.deepEqual(Object.keys(byStep).sort(), ['s1', 's2', 's3'])
  // The blue screen is proposed from the video; its show step needs nothing more.
  assert.equal(byStep.s1.from, undefined)
  assert.equal(byStep.s1.note, 'Home')
  // The yellow flash was too brief to be proposed, but its step asked to show it: its screenshot is kept.
  assert.equal(byStep.s2.from, 'shot')
  assert.equal(byStep.s2.t, 2.1)
  assert.equal(byStep.s2.rest, 0.3)
  const { dominant } = await sharp(join(directory, 'keyframes', byStep.s2.file)).stats()
  assert.ok(dominant.r > 200 && dominant.g > 150 && dominant.b < 80)
})
