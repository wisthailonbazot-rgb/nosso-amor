import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { startApi } from './disposable-api.mjs'

async function client(base) {
  const { outputFiles } = await build({
    entryPoints: ['src/api.js'], bundle: true, format: 'esm', write: false,
    define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: base }) },
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))
}

test('login real, sessão e leitura autenticada com dados descartáveis', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'casal-api-feedback-'))
  const server = await startApi(dir)
  t.after(async () => {
    await server.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  const { api, getToken, setToken } = await client(server.api)
  const config = await api.get('/api/config')
  assert.ok(config.users.some(user => user.slug === 'ele'))
  await assert.rejects(api.post('/api/auth/login', { slug: 'ele', password: 'errada' }), { status: 401, message: 'Login ou senha errados' })
  const login = await api.post('/api/auth/login', { slug: 'ele', password: 'teste-ele' })
  assert.ok(login.token)
  setToken(login.token)
  assert.equal(getToken(), login.token)
  assert.equal((await api.get('/api/me')).user.slug, 'ele')
})

test('JSON, resposta vazia, HTML e validação estruturada', async t => {
  const { api } = await client('')
  const fetchMock = t.mock.method(globalThis, 'fetch')
  const secret = 'Traceback /api/interno?token=segredo'
  for (const [status, body, expected] of [
    [200, '<html>' + secret + '</html>', /Não foi possível carregar os dados/],
    [502, '<html>' + secret + '</html>', /Não foi possível concluir/],
    [422, JSON.stringify({ detail: [{ msg: secret, input: secret }] }), /Confira os dados/],
    [400, JSON.stringify({ detail: secret }), /Confira os dados/],
    [409, JSON.stringify({ detail: 'O intervalo se sobrepõe a outra menstruação registrada' }), /se sobrepõe/],
  ]) {
    fetchMock.mock.mockImplementation(async () => new Response(body, { status }))
    await assert.rejects(api.get('/teste'), err => {
      assert.equal(err.status, status)
      assert.match(err.message, expected)
      assert.doesNotMatch(err.message, /Traceback|segredo|\/api\/|\[object/)
      return true
    })
  }
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 204 }))
  assert.equal(await api.del('/teste'), null)
  fetchMock.mock.mockImplementation(async () => new Response('{"ok":true}'))
  assert.deepEqual(await api.get('/teste'), { ok: true })
})
