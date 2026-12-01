import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'

import { api } from '../api'
import { subscribe, useStore } from '../store'
import ItemPreview from '../components/ItemPreview'
import ModelInspect from '../components/ModelInspect'
import ShopPurchase from '../components/ShopPurchase'
import { FURNITURE_SIZES } from '../render/furnitureSizes'
import Icon from '../components/Icon'
import './shopArrival.css'

const GROUP_LABEL = {
  hair: 'Cabelo',
  top: 'Roupa de cima',
  bottom: 'Roupa de baixo',
  shoes: 'Calçado',
  head: 'Na cabeça',
  extra: 'Acessórios',
  comida: 'Comida',
  brinquedo: 'Brinquedos',
  acessorio: 'Acessórios',
  estrutural: 'Piso e parede',
  moveis: 'Móveis',
  decoracao: 'Decoração',
  eletronicos: 'Eletrônicos',
  bichinho: 'Cantinho do bichinho',
  quintal: 'Jardim e quintal',
  geral: 'Geral',
  especie: 'Adotar outra espécie',
}

export default function Shop() {
  const location = useLocation()
  const balance = useStore((s) => s.balance)
  const owner = useStore(s=>s.user?.id)
  const setBalance = useStore((s) => s.setBalance)
  const [data, setData] = useState(null)
  const [avatar, setAvatar] = useState(null)
  const [capacity,setCapacity]=useState({residents:0,limit:0})
  const request=useRef(0),pending=useRef(null)
  const [params,setParams]=useSearchParams()
  const tab=params.get('tab') || 'avatar'
  const back=<Link className="shop-city-back" to="/cidade" state={location.state}>← Voltar à cidade</Link>
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState(null)
  const [busyCode, setBusyCode] = useState(null)
  const [inspecting,setInspecting]=useState(null)

  const load=useCallback(async()=>{
    const sequence=++request.current
    const [shop,mine,petData]=await Promise.all([api.get('/api/shop'),api.get('/api/avatar'),api.get('/api/pet')])
    if(sequence!==request.current)return
    setData(shop)
    setAvatar(mine.config)
    setCapacity({residents:petData.pets.filter(p=>p.species).length,limit:petData.max_pets})
    setBalance(shop.balance)
    setStatus(old=>old?.scope==='load' ? null : old)
  },[setBalance])

  const reload=useCallback(()=>load().catch(error=>setStatus({kind:'error',scope:'load',text:error.message})),[load])
  useEffect(()=>{
    reload()
    const resume=subscribe('resumed',reload)
    let timer
    const stock=subscribe('inventory',()=>{clearTimeout(timer);timer=setTimeout(reload,75)})
    const roster=subscribe('pet',pet=>{
      if(pet.household)setCapacity(old=>({...old,residents:pet.household.filter(p=>p.species).length}))
    })
    return ()=>{request.current++;clearTimeout(timer);resume();stock();roster()}
  },[reload])

  async function adopt(item) {
    if(pending.current)return
    pending.current=item.code;setBusyCode(item.code)
    try {
      const result=await api.post('/api/pet/adopt',{species:item.metadata.species})
      window.casalSound?.('pet',result.pet.species)
      setStatus({kind:'ok',text:`${result.pet.name} chegou à casa de vocês.`})
      await load().catch(()=>setStatus({kind:'warn',text:`${result.pet.name} já chegou. Falta atualizar o inventário neste aparelho.`}))
    } catch(error){setStatus({kind:'error',text:error.message})}
    finally{pending.current=null;setBusyCode(null)}
  }

  async function buy(item,order) {
    if(pending.current)return
    pending.current=item.code
    setBusyCode(item.code)
    setStatus(null)
    try {
      const result = await api.post('/api/shop/buy', {code:item.code,quantity:order.quantity,request_id:order.id})
      setBalance(result.balance)
      setStatus({
        kind: 'ok',
        text: order.quantity>1 ? `${order.quantity} unidades de ${item.name} foram para o inventário.`
          : item.repeatable && item.owned>0 ? `Mais uma unidade de ${item.name} foi para o inventário.`
          : `${item.name} é de vocês agora.`,
      })
      await load().catch(()=>setStatus({kind:'warn',text:'Compra confirmada. O inventário será atualizado quando a conexão voltar.'}))
      return true
    } catch (err) {
      const refused=err.status>=400 && err.status<500 && err.status!==408
      setStatus({kind:'error',text:refused ? err.message : 'A confirmação não chegou. Use Retomar compra para conferir a mesma tentativa.'})
      return refused
    } finally{pending.current=null;setBusyCode(null)}
  }

  if (!data) {
    if (status?.kind === 'error') return <>{back}<div className="card" role="alert"><p>{status.text}</p><button className="btn" onClick={() => { setStatus(null); load().catch(e => setStatus({kind:'error',text:e.message})) }}>Tentar de novo</button></div></>
    return (
      <>{back}<div className="full-center" role="status" aria-label="Carregando a loja">
        <div className="spinner" />
      </div></>
    )
  }

  const current = data.categories.find((c) => c.code === tab) || data.categories[0]

  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const term = normalize(query.trim())
  const groups = current?.groups.map(group => ({
    ...group,
    items:group.items.filter(item => normalize([item.name, item.description, GROUP_LABEL[group.code]].join(' ')).includes(term)),
  })).filter(group => group.items.length) || []

  return (
    <>
      <header className="shop-arrival">
        {back}
        <div className="shop-storefront">
          <span className="shop-sign-icon"><Icon name={current?.code==='pet'?'paw':'bag'} size={25}/></span>
          <h1>{current?.code==='pet'?'Pet shop':'Mercado do Coração'}</h1>
          <span className="shop-wallet" aria-label={balance+' Corações'}><Icon name="heart" size={16} filled/> {balance}</span>
        </div>
      </header>

      {status && (
        <div role="status" className={`notice ${status.kind}`}>{status.text}</div>
      )}

      <div className="shop-showroom" role="group" aria-label="Seções da loja">
        <img src="/cenarios/mercado.webp" alt="" width="1440" height="480" fetchPriority="high"/>
        {data.categories.map((cat) => (
          <button
            key={cat.code}
            className={'shop-bay bay-' + cat.code}
            aria-pressed={current?.code === cat.code}
            onClick={() => { setParams({tab:cat.code},{replace:true,state:location.state}); setQuery('') }}
          >
            <span>{cat.label}</span>
          </button>
        ))}
      </div>

      <div className="field">
        <label htmlFor="shop-search">Buscar nesta seção</label>
        <input type="search" id="shop-search" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      {current?.code === 'house' && <Link className="btn btn-ghost" to="/casa">Decorar a casa</Link>}
      {!groups.length && <p role="status">Nenhum item encontrado.</p>}
      {groups.map((group) => (
        <div key={group.code}>
          <p className="group-title">{GROUP_LABEL[group.code] || group.code}</p>
          <div className="shop-grid">
            {group.items.map((item) => {

              return (
                <div key={item.code} className={`shop-item ${item.owned ? 'owned' : ''}`}>
                  {item.category==='house' && Object.hasOwn(FURNITURE_SIZES,item.metadata?.shape) ?
                    <button type="button" className="shop-preview" onClick={()=>setInspecting(item)} aria-label={'Examinar '+item.name+' em 3D'}>
                      <ItemPreview item={item} avatarConfig={avatar} scale={2}/>
                      <span className="shop-inspect-hint" aria-hidden="true"><Icon name="inspect" size={15}/></span>
                    </button> : <div className="shop-preview">
                      <ItemPreview item={item} avatarConfig={avatar} scale={2}/>
                    </div>}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, lineHeight: 1.2 }}>{item.name}</div>
                    {item.description && (
                      <div className="muted tiny" style={{ marginTop: 2 }}>
                        {item.description}
                      </div>
                    )}
                  </div>

                  {item.subcategory==='especie' && item.owned>0 &&
                    <button className="btn-primary btn-sm" disabled={!!busyCode || capacity.residents>=capacity.limit} onClick={()=>adopt(item)}>
                      {capacity.residents>=capacity.limit ? `Casa completa · ${capacity.limit} bichinhos` : 'Adotar com a licença'}
                    </button>}
                  {item.owned > 0 && !item.repeatable ? (
                    <span className="pill sage" style={{ justifyContent: 'center' }}>
                      já é seu
                    </span>
                  ) : (
                    <ShopPurchase item={item} owner={owner} balance={balance} busy={!!busyCode} onBuy={buy}/>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {inspecting && <ModelInspect item={inspecting} onClose={()=>setInspecting(null)}/>}
    </>
  )
}
