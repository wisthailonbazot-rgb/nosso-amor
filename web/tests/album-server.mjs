import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'

export async function albumServer(t, api, entries=['tests/album-*.jsx']) {
  const root=fileURLToPath(new URL('../',import.meta.url))
  const cacheDir=await mkdtemp(join(tmpdir(),'album-vite-'))
  const server=await createServer({root,cacheDir,configFile:false,envDir:false,define:{'import.meta.env.VITE_API_URL':'""'},
    optimizeDeps:{entries},plugins:[react()],logLevel:'error',
    server:{hmr:false,host:'127.0.0.1',port:0,fs:{allow:[root,cacheDir]},
      proxy:api ? {'/api/couple/album/events':{target:api,ws:true},'/api':api,'/media':api,'/ws':{target:api,ws:true}} : undefined}})
  t.after(async()=>{await server.close();await rm(cacheDir,{recursive:true,force:true})})
  await server.listen()
  return server.resolvedUrls.local[0]
}
