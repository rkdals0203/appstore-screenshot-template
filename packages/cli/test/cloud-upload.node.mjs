import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { uploadCloudResource } from '../dist/cloud-upload.js'

async function fixture(t, handler) {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-upload-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const bytes = Buffer.from('a verified binary, split across parts')
  await writeFile(join(directory, 'image.png'), bytes)
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const uploadId = randomUUID()
  return { directory, origin, bytes, prepared: {
    uploadId, url: `${origin}/api/cloud/uploads/${uploadId}`, ticket: 'test-only-ticket', partBytes: 10,
    expiresAt: Date.now() + 60000,
    resource: { id: 'image', kind: 'image', path: 'image.png', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  } }
}
test('uploads the verified file in order without exposing a credential in the result', async t => {
  const parts = []
  const f = await fixture(t, async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test-only-ticket')
    assert.equal(new URL(req.url, 'http://local').searchParams.get('part'), String(parts.length))
    const buffers = []; for await (const chunk of req) buffers.push(chunk)
    parts.push(Buffer.concat(buffers)); res.end('{}')
  })
  const result = await uploadCloudResource({ ...f, appOrigin: f.origin })
  assert.deepEqual(Buffer.concat(parts), f.bytes)
  assert.equal(result.next, 'finalize_upload')
  assert.equal(JSON.stringify(result).includes(f.prepared.ticket), false)
})
test('sends only the parts the server has not stored, and needs no ticket once every part is stored', async t => {
  const sent = []
  const f = await fixture(t, async (req, res) => {
    const buffers = []; for await (const chunk of req) buffers.push(chunk)
    sent.push([Number(new URL(req.url, 'http://local').searchParams.get('part')), Buffer.concat(buffers)]); res.end('{}')
  })
  // 37 bytes in parts of 10: parts 0 and 2 arrived before the first ticket ran out.
  const result = await uploadCloudResource({ ...f, appOrigin: f.origin, prepared: { ...f.prepared, storedParts: [0, 2] } })
  assert.deepEqual(sent.map(([part]) => part), [1, 3])
  assert.deepEqual(Buffer.concat(sent.map(([, bytes]) => bytes)), Buffer.concat([f.bytes.subarray(10, 20), f.bytes.subarray(30)]))
  assert.equal(result.parts, 4)
  assert.equal(result.sent, 2)
  const done = await uploadCloudResource({ ...f, appOrigin: f.origin, prepared: { ...f.prepared, expiresAt: 0, storedParts: [0, 1, 2, 3] } })
  assert.equal(done.sent, 0)
  assert.equal(sent.length, 2)
})
test('says how far it got when the ticket runs out', async t => {
  const f = await fixture(t, (_req, res) => res.end('{}'))
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin, prepared: { ...f.prepared, expiresAt: 0, storedParts: [0] } }),
    /upload-ticket-expired: 1 of 4 parts are stored; repeat prepare_upload with the same request ID/)
})
test('rejects a different destination and altered content before sending bytes', async t => {
  let calls = 0
  const f = await fixture(t, (_req, res) => { calls++; res.end('{}') })
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: 'https://other.example' }), /destination-mismatch/)
  await writeFile(join(f.directory, 'image.png'), 'changed')
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin }))
  assert.equal(calls, 0)
})
test('does not follow redirects or silently refresh an expired ticket', async t => {
  let calls = 0
  const f = await fixture(t, (_req, res) => { calls++; res.writeHead(307, { location: '/elsewhere' }); res.end() })
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin }), /fetch failed/)
  assert.equal(calls, 1)
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin, prepared: { ...f.prepared, expiresAt: 0 } }), /ticket-expired/)
  assert.equal(calls, 1)
})
test('cancellation and rejected parts stop the transfer', async t => {
  let calls = 0
  const f = await fixture(t, (_req, res) => { calls++; res.writeHead(401); res.end() })
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin, signal: AbortSignal.abort() }))
  assert.equal(calls, 0)
  await assert.rejects(uploadCloudResource({ ...f, appOrigin: f.origin }), /upload-part-failed:401/)
  assert.equal(calls, 1)
})
test('uploads a recording of the app the same way, which a project never takes as a resource', async t => {
  const { projectResourceSchema, uploadResourceSchema } = await import('../dist/project-schema.js')
  const parts = []
  const f = await fixture(t, async (req, res) => {
    const buffers = []; for await (const chunk of req) buffers.push(chunk)
    parts.push(Buffer.concat(buffers)); res.end('{}')
  })
  await writeFile(join(f.directory, 'recording.mp4'), f.bytes)
  const resource = { ...f.prepared.resource, id: 'recording', kind: 'video', path: 'recording.mp4' }
  const result = await uploadCloudResource({ ...f, appOrigin: f.origin, prepared: { ...f.prepared, resource } })
  assert.deepEqual(Buffer.concat(parts), f.bytes)
  assert.equal(result.next, 'finalize_upload')
  assert.equal(projectResourceSchema.safeParse(resource).success, false)
  assert.equal(uploadResourceSchema.safeParse({ ...resource, path: 'recording.mov' }).success, false)
  // The flow the recording was made with goes up beside it, as a small .json file of the app.
  const flow = { ...resource, id: 'flow', kind: 'flow', path: 'flow.json', bytes: 40_000 }
  assert.equal(uploadResourceSchema.safeParse(flow).success, true)
  assert.equal(projectResourceSchema.safeParse(flow).success, false)
  assert.equal(uploadResourceSchema.safeParse({ ...flow, path: 'flow.txt' }).success, false)
  assert.equal(uploadResourceSchema.safeParse({ ...flow, bytes: 256 * 1024 + 1 }).success, false)
})
