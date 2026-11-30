import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'

const html=await readFile(new URL('./index.html',import.meta.url),'utf8')
const script=html.match(/<script data-casal-recovery>([\s\S]*?)<\/script>/)[1]

function boot(mounted){
  const handlers=new Map(),storage=new Map(),deleted=[],unregistered=[],destinations=[]
  const root={firstElementChild:mounted?{}:null}
  const caches={
    keys:async()=>['casal-v12','arquivos-de-outro-app'],
    delete:async name=>deleted.push(name),
  }
  const origin='https://casa.test'
  const window={caches,addEventListener:(type,fn)=>handlers.set(type,fn)}
  const navigator={onLine:true,serviceWorker:{getRegistrations:async()=>['/','/outra-area/'].map(scope=>({
    scope:origin+scope,unregister:async()=>unregistered.push(scope),
  }))}}
  const context={window,navigator,caches,URLSearchParams,Date,Promise,document:{
    querySelector:selector=>selector==='#root > *' ? root.firstElementChild : root,
    readyState:'complete',
  },location:{origin,pathname:'/loja',search:'?tab=house',hash:'#sofa',replace:u=>destinations.push(u)},
  sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  setTimeout:()=>0}
  runInNewContext(script,context)
  return {error:target=>handlers.get('error')({target}),deleted,unregistered,destinations}
}

test('falha de imagem ou de CSS tardio preserva a tela preenchida',async()=>{
  const page=boot(true)
  page.error({tagName:'IMG',src:'/assets/piso.webp'})
  page.error({tagName:'LINK',rel:'stylesheet',href:'/assets/House-1.css'})
  page.error({tagName:'SCRIPT',src:'/assets/House-1.js'})
  await new Promise(setImmediate)
  assert.deepEqual(page.destinations,[])
  assert.deepEqual(page.deleted,[])
})

test('falha de entrada recupera a rota com filtro e mantém outros caches e workers',async()=>{
  const page=boot(false)
  page.error({tagName:'IMG',src:'/assets/piso.webp'})
  await new Promise(setImmediate)
  assert.deepEqual(page.destinations,[])
  page.error({tagName:'SCRIPT',src:'/assets/index-1.js'})
  await new Promise(setImmediate)
  assert.deepEqual(page.deleted,['casal-v12'])
  assert.deepEqual(page.unregistered,['/'])
  const target=new URL(page.destinations[0],'https://casa.test')
  assert.equal(target.pathname,'/loja')
  assert.equal(target.searchParams.get('tab'),'house')
  assert.match(target.searchParams.get('recuperado'),/^\d+$/)
  assert.equal(target.hash,'#sofa')
})
