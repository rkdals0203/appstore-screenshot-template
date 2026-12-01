---
name: app-store-capture
license: MIT
description: Run the user's own iOS app in the Simulator, use it while recording the screen, and turn the recording into recommended App Store screenshot stills (keyframes), so the user never takes screenshots by hand. Then put the recording and the approved stills in the user's app on Crescreendo. Use when the user wants App Store screenshots of their app, or screenshots of their app for a Crescreendo project.
---

# App Store capture

The user should not take screenshots one by one. You run their app, use it like a real
person showing it off, record the screen, and pull the stills worth showing from the
recording. You recommend; the user approves. The recording and the approved stills go to
the user's app on Crescreendo, where the user opens the recording to review and add stills.

## Before you start

- This needs a Mac with Xcode and the iOS Simulator, and a host that runs shell commands
  (Claude Code, Codex). A chat-only host cannot do it: say so instead of improvising.
- Check the Crescreendo connection first: call its `get_capabilities` tool. If it is not
  connected, follow the connection steps of the `appstore-screenshot-template` skill.
- Get the tools CLI as that skill's tools reference describes, and use its absolute path
  below as `porting-tools`. This skill's helper is `scripts/record.mjs`, resolved relative to
  this file.
- Find the app in the user's repository (Xcode project or workspace and scheme, or the
  React Native, Flutter or Expo project). Ask only when several apps fit.

## 1. Build and launch

- Pick a Simulator: the one already booted, else a current iPhone from
  `xcrun simctl list devices available`, and boot it. Use an iPad too only if the app supports it.
- Build for the Simulator with the project's own tooling, for example
  `xcodebuild -scheme <scheme> -destination 'platform=iOS Simulator,id=<udid>' -derivedDataPath <scratch> build`,
  or the framework's iOS Simulator run command. Keep build output outside the repository.
- Install and launch: `xcrun simctl install <udid> <path/App.app>`, then
  `xcrun simctl launch <udid> <bundle-id>`. Launch in the store's language (English by
  default: `-AppleLanguages "(en)" -AppleLocale en_US`) unless the user says otherwise.
- If the build needs secrets the repository does not have (`.env`, API keys), a login, or a
  server that is not running, stop and ask the user. They can sign in themselves in the
  Simulator window, give you a test account, or point you to a demo mode. Never type the
  user's real password.

## 2. Make the app look used

Empty screens sell nothing. Before recording, put in realistic sample content through the
app's own screens, a demo or debug option the app already has, or its data container
(`xcrun simctl get_app_container <udid> <bundle-id> data`). Invent plausible content; never
use the user's personal data. Grant permissions the core features need
(`xcrun simctl privacy <udid> grant <service> <bundle-id>`) so system dialogs do not cover them.

## 3. Record while using the app

1. `node <skill-dir>/scripts/record.mjs start <udid> <new-take-directory>`. It sets the
   status bar to 9:41 with full battery and signal, and returns once recording has started.
2. Walk the app's core flows: each main feature, the moment its value shows (a result, a
   finished state, a filled list), and anything that sets the app apart.
3. **Let every screen rest.** The recorder stores a frame only when the screen changes, and a
   still is proposed only where the screen stayed put for at least a second. After each
   action, wait until animations end and content has loaded, check the screen, then wait about
   two seconds before the next action. A tap during a transition is often ignored: look before
   tapping again.
4. Keep a short note per screen as you go: what it shows and why it matters, in the app's own
   words. These notes become the descriptions of the stills you recommend.
5. Real-time apps (games, timers, live data): use the app's demo or slow mode if it has one, or
   let it run; the recording still catches distinct moments.
6. `node <skill-dir>/scripts/record.mjs stop <take-directory>` writes
   `<take-directory>/recording.mp4`.

## 4. Pull the keyframes

```bash
porting-tools keyframes <take-directory>/recording.mp4 <take-directory>/keyframes
```

It writes full-size stills to `keyframes/frames/`, a numbered `contact-sheet.png`, and
`keyframes.json`. Candidates are screens that rested ("rested 4.2s") and, from stretches of
continuous motion, moments that look unlike the rest ("in motion"). The tool does not judge;
you do. A landscape app is recorded sideways: run again into a new directory with
`--rotate 90` (or `270`) and check that one still is upright.

## 5. Recommend

Look at the contact sheet, then at full size the stills you consider.

- Choose at most 10 (a Crescreendo project takes up to 10 screens). Together they show what
  the app is for; each shows a different feature or state.
- Prefer settled, content-rich stills. Leave out loading, empty, error and system screens
  (home screen, permission dialogs), a keyboard covering content unless typing is the point,
  and near-duplicates.
- Order them as a story: the screen that best says why someone would download the app first.
- Write one line per still from your notes.

Show the user your picks with their contact-sheet numbers and reasons, and let them swap or
drop any before you upload. It is their store listing.

## 6. Put the recording in the app

1. Find the app: `list_apps`. Use its `appId` if the user's app is there; otherwise describe
   the app as `start_adaptation` does (name, description, source, store ID or repository) and
   Crescreendo finds or makes it.
2. Upload the recording, then each approved still: `prepare_upload` (the recording as kind
   `video`, path `recording.mp4`; each still as kind `image`), then `porting-tools upload` with
   the private response from the file's directory, then `finalize_upload` (the
   `appstore-screenshot-template` tools reference has the exact steps). A recording over 64 MiB
   does not fit: record the core flows again, shorter.
3. `add_recording` with a new `requestId`, the app, the recording's upload ID, the Simulator's
   device name, the `candidates` of `keyframes.json` as `keyframes`, and the approved stills in
   order, each with its upload ID, its moment `t` in seconds, and your one-line note. Repeat a
   call that failed uncertainly with the same `requestId`.
4. Give the user the returned `appUrl`. To turn the stills into a screenshot set, use the
   connected server's tools as their own descriptions say. Anything that uses credits follows
   the server's description and only happens with the user's approval.

## Finish

- `xcrun simctl status_bar <udid> clear`.
- The take directory (recording, keyframes) also stays on this computer for the user.
