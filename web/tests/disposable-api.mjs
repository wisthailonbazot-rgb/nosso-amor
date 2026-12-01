import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

export const backend = fileURLToPath(new URL('../../backend/',import.meta.url))
export const python = process.env.HOUSE_TEST_PYTHON || path.join(backend,'.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

export async function startApi(directory, {cycleOwner} = {}) {
  const socket = createServer()
  socket.listen(0,'127.0.0.1')
  await once(socket,'listening')
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const api = 'http://127.0.0.1:' + port
  const env = {...process.env, DATABASE_URL:'sqlite:///' + path.join(directory,'test.db'),
    STORAGE_DIR:path.join(directory,'media'), INITIAL_COINS:'6000',
    USER_A_SLUG:'ele', USER_A_NAME:'Ele', USER_A_PASSWORD:'teste-ele',
    USER_B_SLUG:'ela', USER_B_NAME:'Ela', USER_B_PASSWORD:'teste-ela',
    JWT_SECRET:'teste-descartavel', VAPID_PUBLIC_KEY:'', VAPID_PRIVATE_KEY:''}
  if (cycleOwner !== undefined) env.CYCLE_OWNER_SLUG = cycleOwner
  const child = spawn(python,['-m','uvicorn','app.main:app','--port',String(port),'--log-level','error'],
    {cwd:backend,env,windowsHide:true,stdio:['ignore','ignore','inherit']})
  async function close() {
    if (child.exitCode !== null || child.signalCode !== null) return
    const stopped = once(child,'exit')
    child.kill()
    await stopped
  }
  const readyDeadline = Date.now() + 45000
  while (Date.now() < readyDeadline) {
    if (child.exitCode !== null) throw Error('A API terminou antes do teste.')
    const signal = AbortSignal.timeout(Math.max(1, readyDeadline - Date.now()))
    if (await fetch(api+'/api/health', {signal}).then(r => r.ok).catch(() => false)) return {api,env,close}
    await delay(100)
  }
  await close()
  throw Error('A API temporária não respondeu a /api/health em 45 segundos.')
}
