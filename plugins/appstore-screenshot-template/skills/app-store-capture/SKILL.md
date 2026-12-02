---
name: app-store-capture
license: MIT
description: Run the user's own iOS app in the Simulator, use it through Crescreendo's app runner while recording the screen, and turn the recording into recommended App Store screenshot stills (keyframes), so the user never takes screenshots by hand. Every action is kept as a flow that can be run again in another language, on another device or after an app update. Then put the recording, its flow and the approved stills in the user's app on Crescreendo. Use when the user wants App Store screenshots of their app, screenshots for a Crescreendo project, or the same screens again in another language, on another device or for a new version.
---

# App Store capture

The user should not take screenshots one by one. You run their app, use it like a real
person showing it off, record the screen, and pull the stills worth showing from the
recording. You recommend; the user approves. The recording, the approved stills and the
flow that made them go to the user's app on Crescreendo.

You use the app through `porting-tools sim` commands. Each command waits until the screen
settles and adds a step to a flow file. The flow is the walk itself: `porting-tools flow run`
walks it again at the app's own speed, in any language the app has, on any Simulator.

## Before you start

- This needs a Mac with Xcode and the iOS Simulator, and a host that runs shell commands
  (Claude Code, Codex). A chat-only host cannot do it: say so instead of improvising.
- Check the Crescreendo connection first: call its `get_capabilities` tool. If it is not
  connected, follow the connection steps of the `appstore-screenshot-template` skill.
- Get the tools as that skill's tools reference describes. The command is
  `node <checkout>/packages/porting-tools/dist/public-cli.js`, written `porting-tools` below.
  Put it in a small executable script named `porting-tools` in the working folder and call
  that: a shell variable holding the command does not run in zsh.
- Find the app in the user's repository (Xcode project or workspace and scheme, or the
  React Native, Flutter or Expo project). Ask only when several apps fit.
- Keep one working folder outside the repository for this capture: the flow file, sample
  data and take folders all go in it, and uploads are sent from it.
- The first `sim` or `flow` command builds Crescreendo's app runner (an Xcode UI test project
  inside the tools) for this Xcode, which takes about a minute; later commands reuse it. If it
  does not build, tell the user what failed. You can still record (`record start`/`record stop`)
  while the user uses the app in the Simulator window, or while you use the host's own
  Simulator tools if it has them. That take has no flow.

## 1. Build and install

- Use an iPhone: the one already booted, else a current iPhone from
  `xcrun simctl list devices available`, booted with `xcrun simctl boot <udid>`. Capture an
  iPad only when the user asks for it, on a 13-inch iPad: that is the iPad size the App Store
  requires. Each device is its own recording and its own `add_recording`. Pass
  `--device <udid>` to every `sim` and `flow` command: with more than one Simulator booted, a
  command without it stops.
- Build for the Simulator with the project's own tooling, for example
  `xcodebuild -scheme <scheme> -destination 'platform=iOS Simulator,id=<udid>' -derivedDataPath <working-folder>/build build`,
  or the framework's iOS Simulator build. Keep build output out of the repository, except a
  build folder the project already ignores (Flutter's `build/`). A build that runs CocoaPods
  (`pod install`, as Flutter and React Native iOS builds do) can change tracked project files
  and add `Podfile.lock`: that is a change to the user's repository, so say so first.
- If the build fails, or a core feature is blocked by the app's own settings (a missing
  permission description or entitlement, or a permission switched off in its build
  settings, which `--allow` cannot turn on), tell the user what and why. Change their
  repository only with their permission.
- A Simulator build of a Flutter or React Native app is a debug build. Overflow stripes,
  red error screens and debug banners in it are the app's own errors: tell the user what
  and where, and never offer a still that shows one.
- Install: `xcrun simctl install <udid> <path/App.app>`. `sim launch` starts it.
- If the app needs secrets the repository does not have (`.env`, API keys), a login, or a
  server that is not running, stop and ask the user. They can sign in themselves in the
  Simulator window, give you a test account, or point you to a demo mode; the flow then
  starts from that state. Never type a password or secret.

## 2. Choose how it starts

These are fixed by the first `sim launch` of a flow and used by every run of it.

- **Language:** the store's language, English by default (`--language en --locale en_US`).
  If the app has no English, use its own language and tell the user.
- **Sample data:** empty screens sell nothing. Put realistic, invented content in the app,
  never the user's personal data. Use the app's own screens (as steps of the flow), a demo or
  debug option the app already has (`--arg=<flag>`), or files you make in a folder beside the
  flow: `--setup <folder>` copies that folder into the app's data container before every launch,
  so every run starts the same. Without it, a walk that adds or deletes items finds different
  data the next time. Say how you made the files in `--setup-notes`; the folder itself is not
  uploaded, and another Mac makes it again from the notes.
  - The folder stands for the container itself: put files under `Documents/`, `Library/` and
    so on, as the app keeps them.
  - Each top-level folder in it replaces the app's folder of the same name, with everything the
    app had there. If the Simulator holds data of this app the user may want, copy it out first.
  - The container moves when the app is installed again, so data that stores absolute paths
    to its own files does not carry over.
- **Microphone and camera:** in the Simulator they use the Mac's real microphone and camera.
  Do not record real sound or video of the user's surroundings; use made sample files (for
  speech, macOS `say` can make them). When the app takes such input only live and cannot open a
  file, ask the user before adding a way to load your sample (debug builds only): it is a change
  to their app.
- **Permissions:** grant what the core features need so system dialogs do not cover them:
  `--allow microphone,photos`, from calendar, contacts-limited, contacts, location,
  location-always, photos-add, photos, media-library, microphone, motion, reminders and siri.
- **Sound:** the Simulator plays the app's sound on the Mac's speakers. If the app keeps a
  sound setting in user defaults, override it for these runs with a launch argument and leave
  the saved setting alone: `--arg=-<key> --arg=NO` for the key you find in the app's code.
  If there is no such setting, tell the user before any step that plays sound, and leave such
  steps out unless they agree.

```bash
porting-tools sim launch --app <bundle-id> --flow <working-folder>/flow.json --device <udid> \
  --language en --locale en_US --allow <services> --arg=<flag> \
  --setup <working-folder>/sample --setup-notes "<how the sample files were made>" \
  --note "<what the first screen shows>"
```

`sim launch` again on the same flow restarts the app (and adds a launch step).

## 3. Walk the app

- `porting-tools sim look --flow <flow.json> --device <udid>` lists what is on screen, one
  element per line (`button #identifier "label" =value [x, y, width, height]`, in points), and
  saves a screenshot to view. Look at the screenshot before you decide what to press. The
  commands below take the same `--flow` and `--device`.
- Act on what you saw. Each action returns the elements of the settled screen that follows:
  - `sim tap --id <identifier>` when the element has one (the same in every language),
    else `--label <label>`.
  - `--contains <part>` when part of the label changes between runs (a date, a count, a
    time): give the part that stays.
  - `--point x,y` for an element without a name: the centre of its listed frame. The step also
    keeps the texts beside the element and a picture of it, so a run can find it again.
  - Tap the control itself. In some apps a control's caption is a separate `text` element
    next to it; `--label` with that caption taps the text, not the control.
  - `sim long-press`, `sim swipe --from x,y --to x,y`, `sim type --text <text>`, `sim home`,
    `sim open-url <url>`, `sim wait <seconds>`.
- On every step that brings a new screen, add `--note "<what it shows and why it matters>"`
  in the app's own words. Notes name the stills and become their descriptions.
- Add `--show` on screens that must be offered as stills. `--rest <seconds>` is how long a
  recording stays on the screen (2 by default; longer for a screen people should read).
- Each action returns once the screen has settled, or after 10 seconds while it keeps moving
  (playback, a timer, an animation; its `screen.rest` is then `unsettled`). A state meant to be seen,
  such as something playing, has to last longer than that, and a `--show` still is the screen
  at that moment: it can catch a pause before something starts. Look at what each step returns.
- Walk the core flows: each main feature, the moment its value shows (a result, a finished
  state, a filled list), and anything that sets the app apart.
- A refused action adds nothing to the flow. `not-on-screen` means no such element: look
  again. `more-than-one` lists the matches: tap the one you mean with `--point`. Real-time apps (games, timers) are better shown through a
  demo or slow mode the app has.

## 4. Record

Either way, each take is a new folder in the working folder.

- **Run the walk again (better):** take out the steps where you wandered (opened the wrong
  screen and came back) by deleting them from the flow file; leave the other steps as they are.
  Then:
  ```bash
  porting-tools flow run <working-folder>/flow.json --device <udid> --take <working-folder>/take-1
  ```
  It walks at the app's speed, rests on each screen, saves a lossless still for each `--show`
  step, and proves the flow runs again. Without `--take` it only checks the walk. It waits for
  each screen to settle as your walk did, so its timing can differ from your walk where a
  screen kept moving.
- **Record as you walk:** `porting-tools record start <working-folder>/take-1 --device <udid>`
  before `sim launch`, then the `sim` steps, then `porting-tools record stop <working-folder>/take-1`.
  Your thinking time stays in the video as a still screen; fine when stills are all you need.

A take holds `recording.mp4`, `upload.mp4` and `run.json` (when each step happened).
`recording.mp4` stays on this Mac for keyframes. `upload.mp4` is what goes up to the app: the same
recording, encoded again when the screen kept moving (a game) so it fits one upload, with every frame
at the same moment. When the result has `uploadIssue`, the take cannot go up as it is: record it
again with fewer steps or shorter rests, or tell the user what failed.

When `flow run` stops, it did not guess: a step's target was not clearly on the screen
(`not-found`, `more-than-one-match`, `picture-not-clear`) or the screen did not react
(`no-reaction`). It writes `failed-<step>.json` (what it looked for, what is there now) and
`failed-<step>.png` in the take folder; the result gives both paths. Look at both, then fix
the flow and run into a new take folder. Do not loosen a step until anything matches.

- Edit that step in the flow file when the fix is in its target: a new label or identifier,
  `contains`, or a dialog to close first.
- Otherwise walk it again. The app is still on the screen the run reached, just before the
  failing step. Delete that step and every step after it from the flow file, then go on from
  that screen with `sim` commands on the same flow file and device: they add steps at its end.
- An element without a name is found by the texts beside it and its picture. When another
  element of the same kind shares them (on a larger screen, say), the run stops with
  `more-than-one-match`. Walk that step again there, or, with the user's permission, give the
  element an accessibility label in the app.

The flow you upload is the one the take ran, edits included. Its header keeps the device
and language it was first walked on.

## 5. Pull the keyframes

```bash
porting-tools keyframes <take>/recording.mp4 <take>/keyframes
```

It reads `run.json` beside the recording. It writes full-size stills to `keyframes/frames/`, a
numbered `contact-sheet.png`, and `keyframes.json`. Candidates are screens that rested
("rested 4.2s" on the sheet, `kind` `settled`: the screen stayed visibly the same that long,
even if a small part such as a pulsing button moved) and, from stretches of continuous motion,
moments that look unlike the rest ("in motion", `kind` `moment`). Each candidate names the step
that led to it and its note, and a landscape take is turned upright. Every `--show` step keeps
its still: a candidate that already shows that screen lists the step in `alsoShows`;
otherwise the step's lossless screenshot is added as its own candidate (`from` `shot`). A take
without `run.json` is not turned: run again into a new folder with `--rotate 90` (or `270`) and
check that a still is upright. The tool does not judge; you do.

Look at every candidate you might offer at full size. Errors an app draws (a broken layout, a
debug error screen) may not reach any log, and the stills are the only place they show.

## 6. Recommend

Look at the contact sheet, then at full size the stills you consider.

- Choose at most 10 (a Crescreendo project takes up to 10 screens). Together they show what
  the app is for; each shows a different feature or state.
- Prefer settled, content-rich stills. Leave out loading, empty, error and system screens
  (home screen, permission dialogs), a keyboard covering content unless typing is the point,
  and near-duplicates.
- Order them as a story: the screen that best says why someone would download the app first.
- Write one line per still from your notes.

Show the user your picks with their contact-sheet numbers and reasons, and let them swap or
drop any before you upload. It is their store listing. If a screen they want is not among the
candidates, add `--show` to its step and run the flow again.

## 7. Put the recording in the app

1. Find the app: `list_apps`. Use its `appId` if the user's app is there; otherwise describe
   the app as `start_adaptation` does (name, description, category, source, store ID or
   repository) and Crescreendo finds or makes it. Check its `iconUrl`: when there is none, or it
   is not the app's icon (an app made from a GitHub repository starts with the account's profile
   picture), tell the user they can add the icon on the app's page.
2. From the working folder, upload the recording, each approved still and the flow:
   `prepare_upload` (the recording as kind `video`, path `take-1/upload.mp4`; each still as
   kind `image`; the flow file as kind `flow`, path `flow.json`), then `porting-tools upload`
   with the private response, then `finalize_upload` (the `appstore-screenshot-template` tools
   reference has the exact steps). Upload the flow exactly as the take ran it.
3. `add_recording` with a new `requestId`, the app, the recording's upload ID, the
   `candidates` of `keyframes.json` as `keyframes`, the approved stills in order (each with its
   upload ID, its moment `t` in seconds and your one-line note), the take's `run.json` as it is
   as `run`, and the flow's upload ID as `flow`. The device and language come from `run`. A take
   made without `sim` steps has no flow; its `run` names no language, so pass `language` too.
   Repeat a call that failed uncertainly with the same `requestId`.
4. Give the user the returned `appUrl`. To turn the stills into a screenshot set, use the
   connected server's tools as their own descriptions say. Anything that uses credits follows
   the server's description and only happens with the user's approval.

## Make it again

When the user wants the screens again in another language, on another device (an iPad), or
after an app update:

1. `list_apps`: the app's `latestRecordings` say which have a flow. `get_recording` with that
   recording ID gives its device, language, steps, stills and `flowUrl`.
2. Download the flow at once into a new working folder; the link works for one minute (call
   `get_recording` again for a new one):
   `curl -fsS -o <working-folder>/flow.json "<flowUrl>"`.
3. If the flow has `setup.directory`, make that folder again beside the flow from
   `setup.notes`.
4. Build and install the current app on the device you want, as in "1. Build and install".
5. Run it into a take, changing only what was asked; otherwise it keeps the flow's own
   language and locale:
   `porting-tools flow run <working-folder>/flow.json --device <udid> --take <working-folder>/take-1 --language de --locale de_DE`.
   Elements are found by identifier first, then by label through the app's own translations.
   Apps that keep their translations in code (often Flutter and React Native) leave only the
   picture and the nearby texts to go by in another language, so expect to fix steps there.
6. When a step stops, see why: the app changed there, or the step's name is not in that
   language. Fix the flow as "4. Record" describes, and tell the user what changed in their app.
7. Keyframes, recommend and upload as before. `get_recording` describes the earlier stills
   (moment and note), not their pictures: offer the same screens by those notes. In
   `add_recording`, also pass `retakeOf`: the recording ID you started from.

## Finish

- `porting-tools sim stop --device <udid>` (the runner also stops itself after 30 idle minutes).
- `xcrun simctl terminate <udid> <bundle-id>` so the app stops making sound, and
  `xcrun simctl status_bar <udid> clear`.
- The working folder (flow, takes, keyframes) stays on this computer for the user.
