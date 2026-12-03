<h1 align="center">App Store Screenshot Template</h1>
<p align="center"><strong>Turn App Store screenshots into editable templates.</strong></p>
<p align="center">Give your AI agent an App Store link.<br>Reconstruct the screenshot set, open it in Crescreendo, and adapt it for your app.</p>
<p align="center"><sub>Open-source skill and tools · Cloud editor · Free reconstruction and export</sub></p>
<p align="center"><a href="#quick-start">Get started</a> · <a href="docs/x-case-study.md">See the example</a> · <a href="docs/setup.md">Connect your AI</a> · <a href="#faq">FAQ</a></p>

![An X App Store screenshot beside its reconstruction in Crescreendo, with editable headline and layer controls visible.](media/reference-to-editor.jpg)
<p align="center"><sub>One reference. Editable text, screens and objects. <a href="docs/x-case-study.md">See the full set and remaining differences →</a></sub></p>

| Bring a reference | Make it editable | Make it yours |
| --- | --- | --- |
| An App Store link and the complete screenshot set. | Real text, replaceable screens, reusable layouts. | Your screens, headlines and colors, with PNG export. |

> **Cloud preview.** Install the plugin or skill below and use the hosted editor. No local editor download. [Verification and known limits](docs/release-checklist.md).

> **Start without an account:** reconstruct, edit with your own AI or manually, and export watermark-free PNGs. Sign in when you save to your app. Your AI provider bills its own usage.

## Quick start

### 1. Install the plugin for your AI

The plugin bundles the reconstruction skill and Crescreendo's remote MCP connection.
Choose your host, install, then approve the AI connection in the temporary editor. No editor or Chromium download.

<details open>
<summary><strong>Codex</strong></summary>

```bash
codex plugin marketplace add rkdals0203/appstore-screenshot-template
codex plugin add crescreendo@crescreendo
```

In Codex, open the plugin and use **Connect** to approve access to this temporary work. No account is needed to start.
Start a new conversation if the installed skill or tools do not appear.

</details>

<details>
<summary><strong>Claude Code</strong></summary>

```bash
claude plugin marketplace add rkdals0203/appstore-screenshot-template
claude plugin install crescreendo@crescreendo --scope user
```

Open `/mcp`, select the plugin's Crescreendo server, and approve the AI connection. This OAuth step does not require a Crescreendo account.
Restart the session if the plugin is not loaded yet.

</details>

<details>
<summary><strong>Prefer installing only the skill?</strong></summary>

```bash
npx skills add rkdals0203/appstore-screenshot-template
```

Requires Node.js 22.20+ for the current `skills` installer.

Give your agent the App Store request below. On first use it checks Codex or Claude Code
for the plugin or an existing Crescreendo server, otherwise adds the server with the host's own
`mcp add` command, then guides you through AI connection approval. Installation itself
only copies the skill; it does not change MCP settings or grant account access.
If the host needs a fresh session to load tools, resume the same request there.

</details>

Use one installation path. [Setup and troubleshooting →](docs/setup.md)

### 2. Give your agent an App Store link

```text
Use rea-appstore-screenshots to reconstruct the complete screenshot
set at this App Store URL as an editable Crescreendo draft:

[App Store URL]

Compare it with the original and open the cloud editor.
```

Your AI collects the references, creates editable objects, uploads the necessary assets, and opens the cloud editor for the draft. With that tab open, it captures and inspects the result. You can edit and export before saving it to an app.

### 3. Make it yours

Review the reconstruction with your AI, then ask it to adapt the template or keep
refining the design. The agent checks the service's current access before editing:

```text
Adapt this draft for my app using the screenshots I attached.
Update the headlines and colors while keeping the design editable.
```

Reconstruction, adaptation with your own AI, manual editing and PNG export are free.

Use **Save to project** to sign in and choose an existing app, find your app on the App Store, or add it manually. The same document continues after sign-in. Saving is your choice; your AI never saves for you. PNG export has no watermark.

## Replace the screen. Keep the composition.

![A phone screen is replaced and a headline is edited in Crescreendo while the phone's angle and overlapping cards stay in place.](media/replace-screen.gif)

Your content changes. The device, tilt, crop and layout stay editable. Time compressed; recorded in Development. [Still image](media/replace-screen-poster.jpg).

## Same template. Your app.

![Four separate PNG exports adapted for Crescreendo, with black backgrounds, peach headlines, a panorama phone and independent tilted cards.](media/your-app.jpg)

**Your app. In seconds.** The same layout, adapted with Crescreendo colors and imagined app screens. Frames 1, 2, 3 and 9 from the nine-frame example; the opening phone spans two separate exports. [All nine frames](docs/x-case-study.md).

## Save it. Pick up where you left off.

![The edited draft is saved to an existing app after sign-in, then reopened with the same design.](media/save-and-reopen.gif)

Edit and export first. Save to your app when you want to keep working. Time compressed; recorded in Development. [Still image](media/save-and-reopen-poster.jpg).

## Capture your app. Skip the manual screenshots.

The plugin also includes `appstore-record`. Your agent builds your iOS app and uses it in the Simulator through Crescreendo's app runner while recording the screen. Every action is kept as a flow, so the same walk can be recorded again later in another language, on another device or after an update. `crescreendo keyframes` proposes stills from the recording; your agent recommends the ones worth showing, and you approve them. The recording, its flow and the approved stills then go to your app on Crescreendo, where you can review the recording and take more stills.

```text
Use appstore-record to record my app in the Simulator
and recommend App Store screenshots.
```

```text
Use appstore-record to record my app again in German.
```

Nothing is uploaded until you approve the stills. Keeping a recording in your app needs a Crescreendo account.

## What you can edit

| Element | Editable form |
| --- | --- |
| Headlines and captions | Text, typography, position and color |
| Backgrounds and shapes | Supported editable objects |
| Phone screens | Replaceable image bindings inside native mockups |
| Angled cards | Image content separate from tilt, crop and layout |
| Photos and app UI | Movable, replaceable images; their internal pixels are not all separate text objects |

Reconstruct the reference first, then adapt it with your own AI or edit it directly.

## Requirements and costs

Use an AI agent that can inspect images, access MCP, run tools, and read local files. Image reconstruction additionally needs an image tool connected to that agent. Codex and Claude Code are the supported setup targets. The standalone installer requires Node.js 22.20+; the local tools support Node.js 20.19+. See [tested versions and release limits](docs/setup.md).

Capturing your own app also needs macOS with Xcode and the iOS Simulator, and a host that runs shell commands.

Your AI agent and image tools use your existing provider's limits and billing. On Crescreendo, reconstruction, editing and watermark-free PNG export are free, with or without an account. The MCP tools this skill uses do not call paid generation models.

Working source files stay on your computer. Required document assets are uploaded to Crescreendo, and your AI provider may process your inputs. Cloud editing and rendering require a connection.

## FAQ

**Does every link reconstruct perfectly in one attempt?** No. The agent compares actual renders and reports remaining differences. Schema validity is not a design-quality verdict.

**What about hidden image regions?** Image tools can infer missing content where necessary, but that is not recovery of original pixels. The skill records limitations and does not silently pass a flattened image off as an editable template.

**Is the editor open source?** This repository contains the MIT-licensed skill, document core and source/transfer tools. The hosted editor, renderer, authentication and billing are separate private software. No editor build is distributed here.

**Plugin or skill?** Both bring the same two skills: reconstruction and app capture. The plugin also bundles the remote MCP configuration. The standalone skill prepares that connection on first use. Both require your approval to connect the AI. Account sign-in is needed only for saving to an app.

**Must I sign in or save before exporting?** No. Approve the AI connection, then edit and export in the same browser. **Save to project** keeps it under your app. Local working JSON is not a saved Cloud project.

**Does saving publish my work?** No. Saved projects stay private to your account.

**Can I bring an older project?** The public document contract remains editable and portable. Crescreendo's import path accepts supported project archives.

## Install the Crescreendo CLI

The skills use the Crescreendo CLI (`crescreendo`) on your computer to capture App Store screenshots, compare renders, upload files to Crescreendo through one-minute signed links, and drive the iOS Simulator. It is built from this repository's source; nothing is installed from a package registry. Build it once in a working folder:

```bash
git clone https://github.com/rkdals0203/appstore-screenshot-template.git
cd appstore-screenshot-template
npm ci
npm run build
node packages/cli/dist/public-cli.js --help
```

Your agent then calls `node <this-folder>/packages/cli/dist/public-cli.js`, which the skills write as `crescreendo`. Node.js 20.19+ is required; the Simulator commands also need macOS with Xcode.

## Contributing

See [Contributing](CONTRIBUTING.md), the [technical reference](docs/reference.md), and [MIT license](LICENSE). Examples need their own asset provenance; the code license does not grant rights to third-party App Store artwork.

Built for [Crescreendo](https://crescreendo.com).
