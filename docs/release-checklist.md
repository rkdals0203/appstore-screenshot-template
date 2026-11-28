# Cloud editor verification

This distribution uses the hosted Crescreendo editor and remote MCP. It contains
no editor binary or browser installer. Public code is MIT licensed; the hosted
service is separate.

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
