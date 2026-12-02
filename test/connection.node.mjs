import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

/** The one production endpoint every install path names. */
const MCP_URL = 'https://mcp.crescreendo.com/mcp'
// In this source tree the public repository is a folder beside the skills; in the public repository it is the root.
const source = existsSync(new URL('../skill/SKILL.md', import.meta.url))
const root = source ? new URL('../public-repository/', import.meta.url) : new URL('../', import.meta.url)
const plugin = 'plugins/appstore-screenshot-template/'
const skill = source ? new URL('../skill/', import.meta.url) : new URL(`${plugin}skills/appstore-screenshot-template/`, root)
const capture = source ? new URL('../capture-skill/', import.meta.url) : new URL(`${plugin}skills/app-store-capture/`, root)
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const text = (base, path) => readFileSync(new URL(path, base), 'utf8')

test('both plugins, marketplaces and standalone metadata use the same endpoint and identity', () => {
  const versions = new Set()
  for (const host of ['codex', 'claude']) {
    const p = json(`${plugin}.${host}-plugin/plugin.json`)
    assert.equal(p.name, 'appstore-screenshot-template')
    assert.match(p.version, /^\d+\.\d+\.\d+$/)
    versions.add(p.version)
    assert.equal(p.license, 'MIT')
  }
  // One release: both hosts install the same version.
  assert.equal(versions.size, 1)
  assert.deepEqual(json(`${plugin}.mcp.json`), { mcpServers: { crescreendo: { type: 'http', url: MCP_URL } } })
  const codex = json('.agents/plugins/marketplace.json')
  const claude = json('.claude-plugin/marketplace.json')
  assert.equal(codex.name, 'crescreendo'); assert.equal(claude.name, codex.name)
  assert.equal(codex.plugins[0].source.path, './plugins/appstore-screenshot-template')
  assert.equal(claude.plugins[0].source, codex.plugins[0].source.path)
  for (const base of [skill, capture]) assert.ok(text(base, 'agents/openai.yaml').includes(MCP_URL))
})

// Claude's plugin directory takes scripts only from verified publishers, and treats a script that reads the host's
// settings and talks to a server as a credential leaving the machine (2026-12-02). The skills carry instructions only.
test('the skills ship no scripts and add the server only through the host\'s own CLI', () => {
  if (source) {
    // The source skill keeps internal helpers in scripts/; the public copy takes none of them.
    const prepare = readFileSync(new URL('../scripts/prepare-cloud-distribution.mjs', import.meta.url), 'utf8')
    const skillCopies = prepare.split('\n').filter(line => /resolve\(tools, '(skill|capture-skill)', file\)/.test(line))
    assert.ok(skillCopies.length > 0)
    for (const line of skillCopies) assert.ok(!line.includes("'scripts/"), line)
  } else for (const base of [skill, capture]) assert.equal(existsSync(new URL('scripts/', base)), false)
  const connection = text(skill, 'references/connection.md')
  for (const command of [`codex mcp add crescreendo --url ${MCP_URL}`, `claude mcp add --transport http --scope user crescreendo ${MCP_URL}`])
    assert.ok(connection.includes(command), command)
})
