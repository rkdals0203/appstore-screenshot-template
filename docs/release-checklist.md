# Cloud editor verification

This distribution uses the hosted Crescreendo editor and remote MCP. It contains
no editor binary or browser installer. Public code is MIT licensed; the hosted
service is separate.

## Version 0.3.0 — the local tools are the Crescreendo CLI

- The local tools are now the Crescreendo CLI: the package is `@crescreendo/cli` in `packages/cli`
  and the skills write its command as `crescreendo` (`crescreendo capture`, `crescreendo sim`,
  `crescreendo upload`). Commands, arguments and file formats are unchanged.
- The command is still `node <checkout>/packages/cli/dist/public-cli.js`; only the folder moved
  from `packages/porting-tools`. An existing checkout needs `git pull`, `npm ci` and
  `npm run build` once. Earlier entries below keep the name they were written with.
- The README section that builds it is now **Install the Crescreendo CLI**.

## Version 0.2.0 — the plugin is named Crescreendo

- The plugin is now `crescreendo` (shown as "Crescreendo"), installed as `crescreendo@crescreendo`
  from the same marketplace, and lives in `plugins/crescreendo`.
- The reconstruction skill is now `rea-appstore-screenshots` (`/crescreendo:rea-appstore-screenshots`
  in Claude Code, `$rea-appstore-screenshots` in Codex), and the capture skill is now `appstore-record`.
- If you installed `appstore-screenshot-template@crescreendo`, uninstall it and install
  `crescreendo@crescreendo`; the earlier name receives no further updates. Standalone
  `appstore-screenshot-template` and `app-store-capture` skills can be removed after adding the
  new ones. Reconnect your AI once.

## Version 0.1.10 — directory listing fields

- The Claude manifest names the plugin "App Store Screenshot Template" and links its
  documentation (`https://crescreendo.com/mcp`), support and terms. Both manifests and the
  Claude marketplace share one description that names Crescreendo.

## Version 0.1.9 — capture skill wording

- `app-store-capture` asks the agent to write the full `porting-tools` command each time
  instead of making a wrapper script, and to save the flow file from `flowUrl` instead of
  showing a download command.

## Version 0.1.8 — no scripts in the skills

- The skills ship no scripts. A standalone skill adds the Crescreendo server with the host's
  own `mcp add` command (Codex, Claude Code) after checking for an installed plugin or an
  existing server, instead of running the former `scripts/connect.mjs`.
- The tools reference points to the README's new **Install the local tools** section for
  building `porting-tools`.
- The plugin folder has its own README saying what the plugin runs, sends and fetches, the
  Claude manifest names the privacy policy, and `.claude-plugin/icon.png` is the icon.

## Version 0.1.7 — new server address and directory listing details

- The Crescreendo MCP server moved to `https://mcp.crescreendo.com/mcp`. The former
  `workers.dev` address answers with the new one; reconnect your AI once after updating.
- Every MCP tool now has a title and explicit read-only, destructive, idempotent and
  open-world hints, and its description says what it takes and returns.
- Where a feature needs a plan, the server points to the plans page
  (`https://crescreendo.com/pricing`) rather than the billing page.
- The Codex manifest carries the support, privacy and terms links, a logo and brand colors.

## Version 0.1.6 — app flows in the Simulator

- `app-store-capture` uses the app through Crescreendo's app runner (`porting-tools sim`), an
  XCTest runner the tools build on the user's Mac from the source in the package. Each action
  is kept as a flow (`crescreendo.app-flow-1`), so the host needs only shell commands.
- `porting-tools flow run` plays a flow again in another language, on another device or after
  an update. It stops at a step it cannot do with certainty, such as a control that matches
  more than once, instead of guessing; the agent then walks that step again by hand.
- `record stop` and `flow run --take` keep the take's step times (`run.json`) and write
  `upload.mp4`, which is encoded again only when the recording is above the upload rate.
  `keyframes` reads the take: stills name the step they show and landscape takes stand upright.
- `prepare_upload` accepts the flow file (kind `flow`) and names the parts already stored, so a
  client whose one-minute ticket ran out sends only the rest. `add_recording` keeps the flow,
  the step times, the language and the recording it retakes; `get_recording` returns them with
  a short-lived link to the flow.
- A clean installation outside the private repository, `npm ci`, build and both test suites
  (78 tests) pass with no service credentials. Four tests that make sample videos need ffmpeg
  and are skipped without it.
- Codex CLI 0.153.0 and Claude Code 2.1.296 installed the plugin from the release tree in
  isolated settings with both skills and one production MCP server. The `skills` 1.9.1
  installer installed both skills, and the setup helper reported the expected state.
- On December 2, 2026, against the Development service, a new agent given only the release
  candidate's skills recorded a sample app on an iPhone, and another new agent recorded it
  again on a 13-inch iPad from the stored recording and flow alone. Production runs the same
  server code.

Not repeated for this release: OAuth approval and reconstruction through the production
MCP. Those flows are unchanged from 0.1.5.

## Version 0.1.5 — app capture and keyframes

- The plugin adds a second skill, `app-store-capture`. The agent builds the user's iOS app,
  runs it in the Simulator, records the screen while using it and recommends stills. After
  the user approves them, the recording and the stills go to the user's app with
  `add_recording`. Keeping a recording needs a signed-in account connection.
- `porting-tools keyframes` proposes stills from a screen recording: for each stretch where
  the screen rested, the frame it stayed on longest, then moments of motion unlike the rest.
  It reads video with ffmpeg when installed, otherwise with AVFoundation on macOS.
- `prepare_upload` accepts a screen recording (kind `video`, `.mp4`). Projects and their
  manifests still do not.
- A clean installation outside the private repository, `npm ci`, build and both test suites
  (63 tests) pass with no service credentials. From a 65-second Simulator recording of a sample
  app, the published tools propose its four resting screens.
- Codex CLI 0.153.0 and Claude Code 2.1.296 installed the plugin from the release tree in
  isolated settings with both skills and one production MCP server. The `skills` 1.9.1
  installer installed both skills, and the setup helper reported the expected state.
- The capture flow (record, keyframes, upload, `add_recording`, the app's page, reviewing the
  recording and starting a screenshot set from its stills) was run end to end against the
  Development service on December 1, 2026. Production runs the same server code.

Not repeated for this release: OAuth approval and reconstruction through the production
MCP. Those flows are unchanged from 0.1.4.

## Version 0.1.4 — current document contract and focused instructions

- The document core and JSON schema match the contract the production service accepts,
  including the noise effect, mask assets and device features such as the camera cutout.
  A document using a mask asset and a slide noise effect passes `porting-tools check`;
  the 0.1.3 tools rejected it.
- The skill keeps reconstruction principles and leaves formats, limits and access to the
  connected service's schema, capabilities and tool descriptions. Service pricing and
  retired features were removed from the instructions.
- The tools use the same dependency versions as the service (fflate 0.8.3, sharp 0.35.5,
  zod 4.6.6).
- A clean installation outside the private repository, `npm ci`, build and both test
  suites pass with no service credentials.
- Codex CLI 0.153.0 and Claude Code 2.1.296 installed the plugin from the release tree in
  isolated settings: one skill and one production MCP server each. The `skills` 1.9.1
  installer installed the standalone skill, and its setup helper reported the expected
  state for both hosts without changing settings.

Not repeated for this release: OAuth approval and an end-to-end reconstruction through
the production MCP. The connection, guest workspace and editor flows are unchanged
from 0.1.2.

## Known limits

Local source tools support Node.js 20.19+; the standalone `skills` installer requires
Node.js 22.20+. Other platforms than macOS arm64 have not been certified.

App capture needs macOS with Xcode and the iOS Simulator; it covers iOS apps only. Apps that
need a login, secrets missing from the repository or a server that is not running depend on
the user to sign in or provide a demo mode. The app runner and flows were checked with
Xcode 26.3; other Xcode versions have not been. In iPad Simulator stills the status bar
shows 9:41 but the real date.

The editor tab must remain open with its guest or account session for renders. The host may require a
new conversation after installation. OAuth renewal and reconnect behavior depends on
that host; the connection helper is not an authentication bypass.

These checks validate the editing and transfer workflow, not faithful reconstruction
of every App Store design. Image quality is reviewed separately. The full user journey
is covered by separate protocol, Development UI and packaging checks, not a claim of a
single automated end-to-end run through each published AI host.

## Earlier releases

**0.1.2 — guest cloud editing.** Verified against `https://crescreendo.com` and the
production MCP: actual Codex and Claude Code OAuth, guest document creation and revision
updates, browser rendering and watermark-free PNG downloads, manual text editing, Google
sign-in when saving, transfer into an existing app and reopening the same document. The
transferred connection retains access to that document only; URL-only and unrelated guest
requests are rejected. Popup cancellation and blocking, stale revisions, IME/unsaved-edit
barriers, expiry and transfer races have focused automated coverage. Host tests used
deterministic fixture documents and no paid model calls.

**0.1.0 — first publication (September 30, 2026).** Both hosts installed the plugin from
the public GitHub repository in isolated settings, each exposing one skill and one
production MCP connection. The standalone installer installed the same skill and setup
helper. Earlier account-based checks covered production MCP metadata, owner-scoped drafts,
authorization, Codex OAuth with real MCP calls, browser rendering, AI revision updates,
manual edits, reload, and watermark-free PNGs.

The public source checks run a clean installation, build and test suite on Ubuntu with
Node.js 22. See the [CI history](https://github.com/rkdals0203/appstore-screenshot-template/actions/workflows/ci.yml).
Example attachments retain their registered original bytes; checks verify their hashes.
