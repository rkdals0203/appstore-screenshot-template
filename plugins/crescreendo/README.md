# Crescreendo

Design App Store screenshots with your AI in [Crescreendo](https://crescreendo.com). Your AI turns an App Store screenshot set into an editable Crescreendo document — text, devices, shapes and images as separate layers — adapts it to your app with you, and renders the slides as PNGs from the Crescreendo editor. On a Mac with Xcode, the capture skill records your app in the iOS Simulator and keeps the stills you approve.

## Install

Claude Code 2.1.275 or later:

```text
/plugin install crescreendo --marketplace rkdals0203/appstore-screenshot-template
```

Or add the marketplace first:

```bash
claude plugin marketplace add rkdals0203/appstore-screenshot-template
claude plugin install crescreendo@crescreendo --scope user
```

Codex:

```bash
codex plugin marketplace add rkdals0203/appstore-screenshot-template
codex plugin add crescreendo@crescreendo
```

## What it contains

- `skills/rea-appstore-screenshots`: instructions for reconstructing, adapting and rendering a screenshot set.
- `skills/appstore-record`: instructions for recording your iOS app in the Simulator.
- `.mcp.json`: the Crescreendo MCP server, `https://mcp.crescreendo.com/mcp`. You approve each AI in your browser before it connects (OAuth); disconnect it in Crescreendo's Settings.

The plugin ships no scripts and no hooks.

## What it runs, sends and fetches

- It calls the Crescreendo MCP server above. Tool calls read and change only the projects, apps and recordings your connection allows.
- The skills ask your agent to run the Crescreendo CLI (`crescreendo`), built from [this repository](https://github.com/rkdals0203/appstore-screenshot-template#install-the-crescreendo-cli) on your computer, to capture App Store screenshots, compare renders, upload files you choose to Crescreendo through one-minute signed links, and drive the iOS Simulator with Xcode.
- It downloads rendered PNGs and recording flow files from Crescreendo links the server returns.
- When no plugin connection exists, the standalone skill adds the server with your host's own `mcp add` command. It never reads stored credentials.

Crescreendo does not offer standalone image generation. Its own AI adaptation is optional, needs a Pro plan, and spends credits only after you review the quote in the editor.

- Privacy: https://crescreendo.com/privacy
- Terms: https://crescreendo.com/terms
- Support: https://crescreendo.com/support
- License: MIT
