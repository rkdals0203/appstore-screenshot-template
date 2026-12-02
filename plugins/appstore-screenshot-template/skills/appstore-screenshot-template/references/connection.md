# First-use connection

Production MCP: `https://mcp.crescreendo.com/mcp`

Use existing connected tools first. Both the Codex and Claude Code plugins include
this server and this skill; with a plugin installed, use its connection and do not add
a standalone server. A standalone skill (installed without a plugin) adds the server once
through the host's own CLI. Do not install both paths by default.

## Prepare the current host

Run only the active host's commands, in a terminal the user can see. Check first, then
add the server only when nothing usable is there:

- **Codex.** `codex plugin list --json` and `codex mcp list --json`. If the plugin
  `appstore-screenshot-template@crescreendo` is installed and enabled, use it. If a server
  named `crescreendo`, or any enabled server with the URL above, exists with streamable HTTP,
  reuse it. Otherwise add it:

  ```text
  codex mcp add crescreendo --url https://mcp.crescreendo.com/mcp
  ```

- **Claude Code.** `claude plugin list --json` and `claude mcp get crescreendo`. The same
  rules apply. Otherwise add it for this user:

  ```text
  claude mcp add --transport http --scope user crescreendo https://mcp.crescreendo.com/mcp
  ```

Stop and explain instead of changing anything when an existing `crescreendo` entry names
another URL or transport, is disabled, or the plugin is installed but disabled. Never
replace, remove or re-enable an entry, and leave unrelated settings alone. Do not download
a different AI host. If the host cannot run local commands, guide the user through that
host's MCP settings with the URL above. Node.js 20.19+ and the host's CLI are required.

## Authenticate and load tools

- Codex: `codex mcp add` may already have completed OAuth. If it did not, run
  `codex mcp login crescreendo` (or the existing server's name) in a terminal the user can
  interact with. With the plugin, use its **Connect** action.
- Claude Code: open `/mcp` and choose the Crescreendo entry, standalone or plugin-provided.
- If the tools are just absent in the current conversation, refresh or start a new
  conversation before creating another connection.

The connection approval belongs to the user. In the guest flow, it appears over the
real empty editor and grants access only to this temporary work. No account login is
required. Account connections can still select their existing apps separately. Installing
the skill does not imply consent. Never paste cookies, tokens or callback codes into chat,
and do not inspect host credential storage.

Confirm `get_capabilities` actually succeeds before collecting and reconstructing a
large set. If a host needs a new conversation, preserve the requested App Store URL
in your handoff. Do not describe settings registration as a successful tool call.

The guest editor opens as part of first connection, before the document exists. OAuth
uses one callback popup while that tab stays open. If the popup is blocked, complete the
host's standard callback in that tab, then reopen `get_capabilities.editorUrl` in the same
browser. Reuse that editor when `create_draft` attaches its first document. Never assume
another browser has the guest cookie. Plugin installation alone does not open an editor.
