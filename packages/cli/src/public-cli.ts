#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { basename, dirname, resolve } from 'node:path'
import { readProjectFile } from './files.js'
import { captureAppStoreSource, importLocalScreenshots } from './source.js'
import { registerImageAsset } from './assets.js'
import { compareImages } from './comparison.js'
import { readProject, saveProject, checkProject } from './project.js'
import { packProject, unpackProject } from './project-archive.js'
import { uploadCloudResource } from './cloud-upload.js'
import { extractKeyframes } from './keyframe-video.js'
import { simHome, simLaunch, simLook, simOpenUrl, simStop, simSwipe, simTap, simType, simWait, readFlow } from './app-sim.js'
import { runFlow } from './flow-run.js'
import { startRecording, stopRecording } from './recording.js'

const help = `Crescreendo CLI: crescreendo <command> (node dist/public-cli.js <command>)
  capture <app-store-url-or-id> <workspace> [--storefronts us,kr] [--shelf id]
  files <workspace> <image>... [--language ko]
  asset <workspace> <image> --spec <provenance.json>
  compare <source-image> <render-image> <review-directory>
  init <workspace> --document <json> --spec <project-spec.json>
  check <workspace>
  read <workspace>
  save <workspace> --document <json> --revision <hash> [--spec <project-spec.json>]
  pack <workspace> <archive.zip>
  unpack <archive.zip> <new-workspace>
  upload <workspace> --prepared <prepare-upload-response.json> --origin <app-origin>
  keyframes <recording> <new-directory> [--rotate 90] [--limit 24] [--run <run.json>]
  sim launch --app <bundle-id> --flow <flow.json> [--device <udid>] [--language en --locale en_US]
             [--orientation portrait|landscapeLeft|landscapeRight] [--allow microphone,photos]
             [--arg=-flag]... [--setup <folder> --setup-notes <text>]
  sim look [--flow <flow.json> | --app <bundle-id>] [--shot <file.png>]
  sim tap (--label <text> | --contains <text> | --id <identifier> | --point x,y) --flow <flow.json>
  sim long-press (--label <text> | --contains <text> | --id <identifier> | --point x,y) [--seconds 1] --flow <flow.json>
  sim swipe --from x,y --to x,y [--seconds 0.05] --flow <flow.json>
  sim type --text <text> --flow <flow.json>
  sim home --flow <flow.json> | sim open-url <url> --flow <flow.json> | sim wait <seconds> --flow <flow.json>
      Every sim action also takes [--note <what the screen now shows>] [--show] [--rest <seconds>].
  sim stop [--device <udid>]
  flow check <flow.json>
  flow run <flow.json> [--device <udid>] [--take <new-directory>] [--language de --locale de_DE]
  record start <new-take-directory> [--device <udid>]
  record stop <take-directory>

Local files are working material. These commands do not save a Crescreendo app.
Use the connected Crescreendo MCP to create/edit a cloud draft and render it.
Open the editor URL returned by MCP. No local editor or capture browser is installed.
check validates files and references, not visual quality. compare never approves design.
upload sends one verified binary; call finalize_upload afterward. Keep ticket files private.
keyframes proposes stills from a screen recording (resting screens, then distinct moments of
motion) with a numbered contact sheet; it does not choose. Look at the sheet and recommend.
With the take's run.json (read from beside the recording), each still names the step that led to it,
every --show step keeps a still, and landscape takes are turned upright.
sim drives the user's app in a Simulator through Crescreendo's app runner (an Xcode UI test, built on
first use). Points are x,y in points as \`sim look\` lists them. Each sim action waits until the screen
settles and adds a step to the flow file; failed actions add nothing. Never type passwords or secrets.
When part of a label changes between runs (a date, a count), tap with --contains <the part that stays>.
flow run walks a flow again (any device, any language the app has). Without --take it only checks;
with --take it records, rests on each screen and saves a still for each --show step. It stops, rather
than guessing, when a step's target is not clearly on screen, and writes what it saw beside the take.
record start/stop records the screen while you act yourself; sim steps are timed into the take.
`
const optionsByCommand = {
  capture: { storefronts: { type: 'string' }, shelf: { type: 'string' } },
  files: { language: { type: 'string' } }, asset: { spec: { type: 'string' } }, compare: {},
  init: { document: { type: 'string' }, spec: { type: 'string' } }, check: {}, read: {},
  save: { document: { type: 'string' }, revision: { type: 'string' }, spec: { type: 'string' } },
  pack: {}, unpack: {}, upload: { prepared: { type: 'string' }, origin: { type: 'string' } },
  keyframes: { rotate: { type: 'string' }, limit: { type: 'string' }, run: { type: 'string' } },
  sim: {
    device: { type: 'string' }, flow: { type: 'string' }, app: { type: 'string' }, language: { type: 'string' }, locale: { type: 'string' },
    allow: { type: 'string' }, orientation: { type: 'string' }, arg: { type: 'string', multiple: true }, setup: { type: 'string' }, 'setup-notes': { type: 'string' },
    note: { type: 'string' }, show: { type: 'boolean' }, rest: { type: 'string' }, id: { type: 'string' }, label: { type: 'string' }, contains: { type: 'string' },
    point: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, seconds: { type: 'string' }, text: { type: 'string' }, shot: { type: 'string' },
  },
  flow: { device: { type: 'string' }, take: { type: 'string' }, language: { type: 'string' }, locale: { type: 'string' } },
  record: { device: { type: 'string' } },
} as const
async function readJson(path: string) {
  const file = resolve(path)
  return JSON.parse((await readProjectFile(dirname(file), basename(file))).toString('utf8'))
}
async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === 'help') { console.log(help); return }
  if (!(command in optionsByCommand)) throw new Error(`unknown-command:${command}`)
  const { positionals: p, values } = parseArgs({ args, allowPositionals: true, strict: true, options: optionsByCommand[command as keyof typeof optionsByCommand] })
  const value = (key: string) => (values as Record<string, unknown>)[key] as string | undefined
  let result
  if (command === 'capture' && p.length === 2) {
    result = await captureAppStoreSource({ app: p[0], directory: resolve(p[1], 'source'), storefronts: value('storefronts')?.split(','), shelfId: value('shelf') })
    if (result.artifact.failures.length) process.exitCode = 2
  } else if (command === 'files' && p.length >= 2) {
    result = await importLocalScreenshots({ directory: resolve(p[0], 'source'), files: p.slice(1), language: value('language') })
  } else if (command === 'asset' && p.length === 2 && value('spec')) {
    result = await registerImageAsset({ directory: resolve(p[0]), file: p[1], spec: await readJson(value('spec')!) })
  } else if (command === 'compare' && p.length === 3) {
    result = await compareImages({ source: p[0], rendered: p[1], directory: resolve(p[2]) })
  } else if ((command === 'init' || command === 'save') && p.length === 1 && value('document') && (command === 'init' ? value('spec') : value('revision'))) {
    result = await saveProject({ directory: resolve(p[0]), expectedRevision: command === 'init' ? null : value('revision')!, document: await readJson(value('document')!), spec: value('spec') ? await readJson(value('spec')!) : undefined })
  } else if (command === 'read' && p.length === 1) result = await readProject(resolve(p[0]))
  else if (command === 'check' && p.length === 1) {
    result = await checkProject(resolve(p[0])); if (!result.ok) process.exitCode = 2
  } else if (command === 'pack' && p.length === 2) result = await packProject(resolve(p[0]), resolve(p[1]))
  else if (command === 'unpack' && p.length === 2) result = await unpackProject(resolve(p[0]), resolve(p[1]))
  else if (command === 'upload' && p.length === 1 && value('prepared') && value('origin')) {
    result = await uploadCloudResource({ directory: resolve(p[0]), prepared: await readJson(value('prepared')!), appOrigin: value('origin')! })
  } else if (command === 'keyframes' && p.length === 2) {
    const number = (key: string) => value(key) === undefined ? undefined : Number(value(key))
    result = await extractKeyframes({ video: p[0]!, directory: p[1]!, rotate: number('rotate'), limit: number('limit'), run: value('run') })
  } else if (command === 'sim' && p.length >= 1) {
    result = await sim(p[0]!, p.slice(1), value, (values as Record<string, unknown>).show === true, (values as Record<string, unknown>).arg as string[] | undefined)
  } else if (command === 'flow' && p[0] === 'check' && p.length === 2) {
    const flow = await readFlow(resolve(p[1]!))
    result = { ok: true, app: flow.app, device: flow.device, language: flow.language, steps: flow.steps.length }
  } else if (command === 'flow' && p[0] === 'run' && p.length === 2) {
    result = await runFlow({ flow: p[1]!, device: value('device'), take: value('take'), language: value('language'), locale: value('locale') })
    if (!result.ok) process.exitCode = 2
  } else if (command === 'record' && p[0] === 'start' && p.length === 2) {
    result = await startRecording({ take: p[1]!, device: value('device') })
  } else if (command === 'record' && p[0] === 'stop' && p.length === 2) {
    result = await stopRecording({ take: p[1]! })
  } else throw new Error(`invalid-arguments\n${help}`)
  console.log(JSON.stringify(result, null, 2))
}
async function sim(action: string, rest: string[], value: (key: string) => string | undefined, show: boolean, args: string[] | undefined) {
  const number = (key: string) => {
    const text = value(key)
    if (text === undefined) return undefined
    const parsed = Number(text)
    if (!Number.isFinite(parsed)) throw new Error(`${key}-must-be-a-number`)
    return parsed
  }
  const flow = value('flow')
  const step = { device: value('device'), note: value('note'), show, rest: number('rest') }
  const needFlow = () => {
    if (!flow) throw new Error('flow-required: pass --flow <flow.json> (the file the steps are added to)')
    return flow
  }
  if (action === 'launch' && !rest.length) {
    return simLaunch({ ...step, flow: needFlow(), app: value('app'), language: value('language'), locale: value('locale'),
      allow: value('allow')?.split(',').map(item => item.trim()).filter(Boolean), args, setup: value('setup'), setupNotes: value('setup-notes'), orientation: value('orientation') })
  }
  if (action === 'look' && !rest.length) return simLook({ device: value('device'), flow, app: value('app'), shot: value('shot') })
  if ((action === 'tap' || action === 'long-press') && !rest.length) {
    return simTap({ ...step, flow: needFlow(), id: value('id'), label: value('label'), contains: value('contains'), point: value('point'), seconds: number('seconds'), long: action === 'long-press' })
  }
  if (action === 'swipe' && !rest.length) return simSwipe({ ...step, flow: needFlow(), from: value('from'), to: value('to'), seconds: number('seconds') })
  if (action === 'type' && !rest.length) return simType({ ...step, flow: needFlow(), text: value('text') })
  if (action === 'home' && !rest.length) return simHome({ ...step, flow: needFlow() })
  if (action === 'open-url' && rest.length === 1) return simOpenUrl({ ...step, flow: needFlow(), url: rest[0] })
  if (action === 'wait' && rest.length === 1) return simWait({ ...step, flow: needFlow(), seconds: Number(rest[0]) })
  if (action === 'stop' && !rest.length) return simStop({ device: value('device') })
  throw new Error(`invalid-arguments\n${help}`)
}
main().catch((error: unknown) => {
  // Schema diagnostics may echo the signed input; never include them in terminal output.
  console.error(error instanceof Error && error.name !== 'ZodError' ? error.message : 'invalid-input')
  process.exitCode = 1
})
