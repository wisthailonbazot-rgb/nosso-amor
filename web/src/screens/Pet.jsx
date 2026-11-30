import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { api } from '../api'
import Icon from '../components/Icon'
import PetRoutinePanel from '../components/PetRoutinePanel'
import ItemPreview from '../components/ItemPreview'
import { drawPet } from '../render/PetCanvas'
import { corDoCeuAgora } from '../render/petCena'
import { Painter } from '../render/pixel'
import PetStage3D from '../world/PetStage3D'
import { createSceneFoley } from '../world/sceneFoley'
import { PetStagePlayControls, usePetStagePlay } from '../world/petStagePlaySession'
import { subscribe } from '../store'
import './pet-cuidados-compartilhados.css'

const STAT = {
  hunger: ['Barriguinha', 'bag'], happiness: ['Alegria', 'heart'],
  energy: ['Energia', 'sparkle'], hygiene: ['Higiene', 'drop'],
}
const MOOD = {
  feliz: 'feliz e bem cuidado', ok: 'tranquilo', triste: 'sentindo falta de vocês',
  faminto: 'com muita fome', imundo: 'precisando de banho', doente: 'doente — precisa de cuidados',
  sonolento: 'sem energia', incomodado: 'incomodado com a sujeira', novo: 'esperando vocês',
}

const CARE = [
  { action: 'carinho', path: 'cuddle', label: 'Carinho', icon: 'heart' },
  { action: 'escovar', path: 'brush', label: 'Escovar', icon: 'sparkle' },
  { action: 'chamar', path: 'call', label: 'Chamar', icon: 'paw' },
]

function espera(readyAt, now) {
  const seconds = Math.ceil((Date.parse(readyAt) - now) / 1000)
  if (!(seconds > 0)) return ''
  return seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`
}

/**
 * O retrato pequeno de um bichinho, pra fila de troca.
 *
 * Desenhado UMA vez, sem animação: são vários na tela ao mesmo tempo, e manter
 * um laço por retrato só pra eles respirarem custaria mais bateria do que
 * qualquer coisa que se ganhasse. O da vez continua animado no palco.
 */
function PetChip({ dados, ativo, onTrocar, busy }) {
  // O pior atributo vira um aviso no retrato: é assim que dá pra ver quem está
  // precisando de você SEM ter que entrar em cada bichinho pra conferir.
  const precisa = dados.sick || dados.worst < 30
  return (
    <button
      className={`pet-chip ${ativo ? 'ativo' : ''} ${precisa ? 'precisa' : ''}`}
      onClick={() => !ativo && onTrocar(dados)}
      disabled={!!busy}
      aria-pressed={ativo}
      title={`${dados.name} · nível ${dados.level}${precisa ? ' · precisando de cuidado' : ''}`}
    >
      <SpeciesPortrait species={dados}/>
      <span>{dados.name}</span>
      {precisa && <i aria-label="precisando de cuidado" />}
    </button>
  )
}

function SpeciesPortrait({ species }) {
  const code=species.code || species.species
  const [failedCode,setFailedCode]=useState(null)
  const missing=failedCode===code
  const ref = useRef(null)
  useEffect(() => {
    if (!missing) return
    const painter = new Painter(ref.current)
    painter.resize(160, 135)
    drawPet(painter, { ...species, species:code, growth:species.growth ?? 0, mood:species.mood || 'feliz' }, 0)
  }, [missing, species, code])
  return missing
    ? <canvas className="pet-species-portrait pixel" ref={ref} aria-hidden="true" />
    : <img className="pet-species-portrait" alt="" width="320" height="240" decoding="async"
        src={`/modelos/animais-retratos/${code}.webp`} onError={() => setFailedCode(code)} />
}

function SpeciesChooser({ species, onChoose, busy }) {
  const [picked, setPicked] = useState(species[0]?.code || '')
  const [name, setName] = useState('')
  const current = species.find((s) => s.code === picked)
  return <>
    <div className="pet-intro card tilt taped"><p className="card-title">Uma decisão pra cuidar juntos</p><h1>Quem vai morar com vocês?</h1><p className="muted">Cada espécie tem seu próprio ritmo. A escolha é permanente para proteger toda a evolução.</p></div>
    <div className="species-grid pet-portrait-grid">{species.map((s) => <button key={s.code} className={`species-card ${picked === s.code ? 'selected' : ''}`} aria-pressed={picked === s.code} onClick={() => setPicked(s.code)}><SpeciesPortrait species={s} /><strong>{s.name}</strong><small>{s.tagline}</small></button>)}</div>
    {current && <div className="card pet-traits"><p className="card-title">O ritmo de {current.name}</p><div className="trait-row"><span>Fome</span><i style={{ width: `${Math.min(100, current.traits.hunger / 1.6 * 100)}%` }} /></div><div className="trait-row"><span>Carência</span><i style={{ width: `${Math.min(100, current.traits.happiness / 1.6 * 100)}%` }} /></div><div className="trait-row"><span>Sujeira</span><i style={{ width: `${Math.min(100, current.traits.mess_rate / 1.6 * 100)}%` }} /></div><p className="tiny muted">Barra maior = exige cuidado mais depressa.</p></div>}
    <label className="field"><span>Nome do bichinho</span><input value={name} maxLength={40} placeholder="Como ele vai se chamar?" onChange={(e) => setName(e.target.value)} /></label>
    <button className="btn btn-primary btn-block" disabled={busy || !picked || !name.trim()} onClick={() => onChoose(picked, name.trim())}>Adotar {current?.name}</button>
  </>
}

export default function Pet() {
  const [pet, setPet] = useState(null)
  const [pets, setPets] = useState([])
  const [species, setSpecies] = useState([])
  const [items, setItems] = useState([])
  const [tab, setTab] = useState('comida')
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState(null)
  const [scene, setScene] = useState(null)
  const [now, setNow] = useState(Date.now)
  const currentPet = useRef(null)
  const palcoRef = useRef(null)
  const sceneAudio = useRef(null)
  const sceneTimer = useRef(null)
  const lastEvent = useRef(new Map())
  const pending = useRef(false)
  const mounted = useRef(false)

  function showScene(next) {
    clearTimeout(sceneTimer.current)
    setScene(next)
    sceneTimer.current = setTimeout(() => setScene(null), 2600)
  }

  const receivePet = useCallback((next) => {
    if (!mounted.current) return
    const event = next.interaction
    const key = `${next.id}/${next.born_at}`
    if (event && (lastEvent.current.get(key) || 0) >= event.id) return
    const samePet=currentPet.current?.id===next.id
    if (!samePet) {
      sceneAudio.current?.setTarget(null)
      setScene(null)
      setStatus(null)
    }
    currentPet.current = next
    setPet(next)
    setNow(Date.now())
    setPets((list) => (next.household || list).map((p) => p.id === next.id ? {
      ...p, name: next.name, level: next.level, growth: next.growth,
      mood: next.mood, sick: next.sick, worst: Math.min(...Object.values(next.stats)),
    } : p))
    if (!event) return
    lastEvent.current.set(key, event.id)
    showScene({ petId: next.id, action: event.action, actionKey: event.id })
    const escovou = event.action === 'escovar'
    if (samePet && escovou) sceneAudio.current?.play(next.species,'escovar')
    setStatus({ kind: 'ok', text: escovou ? `Escovação feita. Higiene de ${next.name}: ${next.stats.hygiene}/100.` : `${next.name} ouviu o chamado!` })
    if(samePet && sceneAudio.current?.canPlay())
      window.casalSound?.('pet', `${next.species}:${next.sick ? 'doente' : 'feliz'}`, { volume: escovou ? 0.7 : 1 })
  }, [])

  const play = usePetStagePlay(pet, receivePet, sceneAudio)
  useLayoutEffect(()=>{
    if(!pet?.chosen || !palcoRef.current)return
    const audio=createSceneFoley(palcoRef.current)
    sceneAudio.current=audio
    return ()=>{audio.dispose();sceneAudio.current=null}
  },[pet?.id,pet?.chosen])
  useLayoutEffect(()=>{
    sceneAudio.current?.setTarget(play.paused ? null : pet?.id)
  },[pet?.id,pet?.chosen,play.paused])

  async function load() {
    setStatus(null)
    // Só /pet aplica o decaimento e grava `last_decay_at`; as listas são
    // somente leitura. Buscar o estado primeiro também garante que o retrato
    // nunca seja montado com inventário novo e estado antigo.
    const previous = currentPet.current
    const state = await api.get('/api/pet')
    const [kinds, owned] = await Promise.all([api.get('/api/pet/species'), api.get('/api/pet/items')])
    if (!mounted.current) return
    setPets(state.pets || []); setSpecies(kinds.species); setItems(owned.items)
    if (currentPet.current === previous) {
      receivePet(state.pet)
      if (state.since?.mess_born) setStatus({ kind: 'warn', text: `${state.since.mess_born} sujeira nova apareceu na casa.` })
    }
  }
  function reload() {
    load().catch((e) => { if (mounted.current) setStatus({ kind: 'error', text: e.message }) })
  }

  useEffect(() => {
    mounted.current = true
    reload()
    const unsubscribe = subscribe('pet', receivePet)
    const resume = subscribe('resumed', reload)
    const inventory = subscribe('inventory', (event) => {
      if (event?.category !== 'pet') return
      api.get('/api/pet/items')
        .then((next) => { if (mounted.current) setItems(next.items) })
        .catch(() => { if (mounted.current) setStatus({ kind: 'warn', text: 'Falta atualizar o inventário.' }) })
    })
    return () => {
      mounted.current = false
      unsubscribe()
      resume()
      inventory()
      clearTimeout(sceneTimer.current)
      arrastoRef.current?.cancel()
    }
  }, [])

  const stagePet = useMemo(() => (
    scene && scene.petId === pet?.id ? { ...pet, action: scene.action, actionKey: scene.actionKey, prop: scene.code } : pet
  ), [pet, scene])

  useEffect(() => {
    const deadlines = [pet?.can_cuddle_at, ...Object.values(pet?.care || {}).map((o) => o.ready_at),
      ...Object.values(pet?.toy_ready || {})]
    const remaining = deadlines.map((d) => Date.parse(d) - now).filter((ms) => ms > 0)
    if (!remaining.length) return
    const nearest = Math.min(...remaining)
    const unit = nearest <= 60000 ? 1000 : 60000
    const timer = setTimeout(() => setNow(Date.now()), nearest % unit || unit)
    return () => clearTimeout(timer)
  }, [pet, now])

  // O decaimento pode liberar uma escovação (ou o descanso devolver energia)
  // mesmo que ninguém toque na tela. Reconfere só enquanto há bloqueio de estado.
  const blockedByState = pet?.chosen && Object.values(pet.care || {}).some((o) => o.blocked)
  useEffect(() => {
    if (!blockedByState) return
    let disposed = false
    async function refresh() {
      if (document.hidden || pending.current) return
      const previous = currentPet.current
      const state = await api.get('/api/pet').catch(() => null)
      if (state && !disposed && currentPet.current === previous) receivePet(state.pet)
    }
    const timer = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [blockedByState, receivePet])

  // ------------------------------------------------------------- arrastar
  //
  // Arrastar a comida (ou o brinquedo, ou o acessório) até o bichinho, em vez de
  // só apertar um botão. É o gesto que a criança faz com o brinquedo de verdade,
  // e dá ao item um destino: você vê a ração ir até ele.
  //
  // Feito com eventos de PONTEIRO, não com a API de arrastar do HTML. A API de
  // arrastar do navegador simplesmente **não existe em toque** — no celular ela
  // nunca dispara, e o recurso ficaria só no computador, que é onde ninguém usa
  // este app. Ponteiro é o mesmo caminho para dedo, caneta e mouse.
  //
  // O toque simples continua valendo: só vira arrasto depois de o dedo andar uns
  // pixels. Sem essa folga, qualquer tremida no dedo viraria arrasto e o toque
  // deixaria de funcionar — e a rolagem da lista morreria junto.
  const [arrasto, setArrasto] = useState(null)
  const arrastoRef = useRef(null)

  const sobreOPalco = useCallback((x, y) => {
    const caixa = palcoRef.current?.getBoundingClientRect()
    if (!caixa) return false
    return x >= caixa.left && x <= caixa.right && y >= caixa.top && y <= caixa.bottom
  }, [])

  function comecarArrasto(e, item, path, label) {
    if (pending.current || arrastoRef.current || e.button !== 0 || !e.isPrimary || item.quantity <= 0) return
    arrastoRef.current = {
      item, path, label,
      x0: e.clientX, y0: e.clientY,
      x: e.clientX, y: e.clientY,
      virou: false, sobre: false,
    }
    const mover = (ev) => {
      const a = arrastoRef.current
      if (!a || ev.pointerId !== e.pointerId) return
      const dist = Math.hypot(ev.clientX - a.x0, ev.clientY - a.y0)
      if (!a.virou && dist < 8) return
      a.virou = true
      a.x = ev.clientX
      a.y = ev.clientY
      a.sobre = sobreOPalco(ev.clientX, ev.clientY)
      // impede a página de rolar junto enquanto o item está na mão
      ev.preventDefault?.()
      setArrasto({ code: a.item.code, name: a.item.name, x: a.x, y: a.y, sobre: a.sobre })
    }
    const cancel = () => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
      window.removeEventListener('pointercancel', soltar)
      window.removeEventListener('blur', cancel)
      arrastoRef.current = null
      if (mounted.current) setArrasto(null)
    }
    const soltar = (ev) => {
      if (ev.pointerId !== e.pointerId) return
      const a = arrastoRef.current
      cancel()
      if (ev.type !== 'pointerup' || currentPet.current?.id !== pet.id) return
      if (!a.virou || sobreOPalco(ev.clientX, ev.clientY)) act(a.path, { code: a.item.code }, a.label)
    }
    arrastoRef.current.cancel = cancel
    window.addEventListener('blur', cancel)
    window.addEventListener('pointermove', mover, { passive: false })
    window.addEventListener('pointerup', soltar)
    window.addEventListener('pointercancel', soltar)
  }

  async function act(path, body, label, careSound) {
    if (pending.current) return
    pending.current = true
    setBusy(path + (body?.code || '')); setStatus(null)
    const target = pet?.id
    const query = pet?.chosen ? `?pet_id=${target}` : ''
    try {
      const result = await api.post(`/api/pet/${path}${query}`, body)
      if (!mounted.current || currentPet.current?.id !== target) return
      receivePet(result.pet)
      let contact=careSound
      if(path==='bathe')contact='agua'
      if(path==='feed' && result.pet.species==='coelho')contact='roer'
      if(path==='play' && body?.code==='pet_almofada')contact='deitar'
      if(contact)sceneAudio.current?.play(result.pet.species,contact)
      if (result.pet.interaction) return true
      if (body?.code || path === 'cuddle') showScene({
        petId: target, code: body?.code, action: path === 'cuddle' ? 'feliz' : undefined,
        actionKey: performance.now(),
      })
      setStatus({ kind: 'ok', text: label })
      if (body?.code || path === 'choose') {
        try {
          const inv = await api.get('/api/pet/items')
          if (mounted.current && currentPet.current?.id === target) setItems(inv.items)
        } catch {
          if (mounted.current) setStatus({ kind: 'warn', text: `${label} Falta atualizar o inventário.` })
        }
      }
    }
    catch (e) {
      // Recusa por ESTADO do bichinho (sem fome, já limpo, cansado) não é erro
      // do app: é o jogo funcionando. Vermelho ali fazia parecer defeito — foi
      // a mesma lição do botão "Interagir" na casa.
      const doBicho = e.status === 400 || e.status === 409
      if (mounted.current) setStatus({ kind: doBicho ? 'warn' : 'error', text: e.message })
      if (doBicho) {
        // Pode ter sido o outro aparelho, inclusive durante uma queda do WebSocket.
        const previous = currentPet.current
        const state = await api.get('/api/pet').catch(() => null)
        if (state && mounted.current && currentPet.current === previous) {
          receivePet(state.pet)
          setPets(state.pets || [])
          setStatus({ kind: 'warn', text: e.message })
        }
      }
    } finally {
      pending.current = false
      if (mounted.current) setBusy('')
    }
  }
  /**
   * Fazer carinho com o DEDO, passando a mao nele no palco.
   *
   * O botao "Carinho" continua existindo — mas botao e botao. Passar a mao em
   * cima do bichinho e o gesto que o dono pediu quando falou do Kinectimals, e
   * e o unico que parece carinho de verdade.
   *
   * A regra ja travada continua valendo: a REACAO e sempre, o PREMIO tem hora.
   * Fora da janela o servidor recusa com 400, e aqui isso vira um aviso
   * tranquilo — nao um erro vermelho. Ele reagiu de qualquer jeito; o que
   * estava em descanso era a alegria, nao o afeto.
   */
  const [soltando, setSoltando] = useState(null)

  /** Dispensa um bichinho. O servidor recusa se for o último. */
  async function soltarBichinho(alvo) {
    if (pending.current) return
    pending.current = true
    setBusy('soltar'); setStatus(null)
    try {
      const r = await api.post(`/api/pet/${alvo.id}/soltar`)
      receivePet(r.pet)
      const estado = await api.get('/api/pet')
      setPets(estado.pets || [])
      setStatus({ kind: 'ok', text: `${alvo.name} foi dispensado.` })
    } catch (e) {
      setStatus({ kind: 'warn', text: e.message })
    }
    setSoltando(null)
    pending.current = false
    setBusy('')
  }

  const afagoRef = useRef(0)
  async function aoAfagar(acao) {
    if (acao !== 'carinho' || pending.current) return
    const agora = Date.now()
    if (agora - afagoRef.current < 3500) return
    afagoRef.current = agora
    sceneAudio.current?.play(pet.species,'carinho')
    const descanso = espera(pet.can_cuddle_at, agora)
    if (descanso) setStatus({ kind: 'warn', text: `Carinho recebido. Próximo bônus em ${descanso}.` })
    else await act('cuddle', undefined, `${pet.name} adorou o carinho.`)
  }

  async function trocarPara(alvo) {
    if (pending.current) return
    pending.current = true
    setBusy('select')
    setStatus(null)
    try {
      const r = await api.post(`/api/pet/${alvo.id}/select`)
      receivePet(r.pet)
      window.casalSound?.('nav')
      const estado = await api.get('/api/pet')
      setPets(estado.pets || [])
      setItems((await api.get('/api/pet/items')).items)
    } catch (e) { setStatus({ kind: 'error', text: e.message }) }
    finally { pending.current = false; setBusy('') }
  }

  const shown = useMemo(() => items.filter((i) => i.subcategory === tab), [items, tab])
  if (!pet) return status?.kind === 'error'
    ? <div className="card center"><Icon name="paw" size={42} /><p>{status.text}</p><button className="btn btn-primary" onClick={reload}>Tentar de novo</button></div>
    : <div className="full-center"><div className="spinner" /></div>
  if (!pet.chosen) return <><SpeciesChooser species={species} onChoose={(code, name) => act('choose', { species: code, name }, 'Agora vocês têm alguém esperando em casa.')} busy={busy} />{status && <p className={`notice ${status.kind}`}>{status.text}</p>}</>

  function requestCare(action) {
    const care = CARE.find((c) => c.action === action)
    const option = pet.care?.[action]
    const motivo = option?.blocked || espera(action === 'carinho' ? pet.can_cuddle_at : option?.ready_at, Date.now())
    if (motivo) {
      setStatus({ kind: 'warn', text: option?.blocked || `Aguarde ${motivo} para repetir.` })
      return
    }
    return act(care.path, undefined, `${pet.name} ganhou um carinho.`,action==='carinho' ? 'carinho' : null)
  }
  return <>
    <div className="pet-tela pet-garden-screen">
    <div className="row between"><div><h1 className="screen-title pet-name">{pet.name}</h1><p className="muted small pet-sub">{pet.species_name} · nível {pet.level} · {pet.stage}</p></div><span className={`pill ${pet.sick ? 'rose' : 'sage'}`}>{MOOD[pet.mood] || pet.mood}</span></div>
    {/* A casa pode ter mais de um bichinho. A fila mostra todos e troca quem
        está na tela — de graça, e sem apagar nada de ninguém. */}
    {pets.length > 1 && (
      <>
        <div className="pet-fila">
          {pets.map((x) => (
            <PetChip key={x.id} dados={x} ativo={x.id === pet.id} onTrocar={trocarPara} busy={busy} />
          ))}
        </div>
        {/* SOLTAR: faltava um jeito de desfazer uma adoção.
            Cada licença de espécie da loja traz um bichinho NOVO — então comprar
            a segunda licença de gato deixa dois gatos na fila pra sempre, sem
            saída. Fica pequeno e com confirmação porque é o único botão do app
            que apaga alguma coisa de verdade. */}
        <button
          className="btn-ghost btn-sm pet-soltar"
          onClick={() => setSoltando(pet)}
        >
          <Icon name="close" size={13} /> Dispensar {pet.name}
        </button>
      </>
    )}
    {soltando && (
      <div className="card center">
        <h3>Dispensar {soltando.name}?</h3>
        <p className="muted small">
          Ele sai da casa e o histórico dele vai junto. Não dá pra desfazer —
          e a licença da espécie não volta. Os outros continuam onde estão.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-ghost btn-block" onClick={() => setSoltando(null)}>
            Deixa quieto
          </button>
          <button
            className="btn btn-primary btn-block"
            disabled={!!busy}
            onClick={() => soltarBichinho(soltando)}
          >
            Dispensar
          </button>
        </div>
      </div>
    )}
    {/* A ARENA: o bichinho grande no meio, as opções na lateral.
        Antes o palco era uma faixa baixa e a lista de itens ocupava a largura
        toda embaixo — o bichinho ficava pequeno e longe do que se faz com ele.
        Com as opções em pé, do lado, sobra altura pro cenário e o arrasto vira
        um caminho curto: o item sai da lateral e cai em cima dele. */}
    <div className="pet-arena">
      {/* `--pet-ceu` é o conserto do quadrado verde: a sobra da caixa acima do
          canvas recebe a cor do céu QUE O DESENHO usa naquela hora, em vez de
          ter um fundo próprio de outra época. Ver `corDoCeu` em petCena.js. */}
      <div
        ref={palcoRef}
        style={{ '--pet-ceu': corDoCeuAgora() }}
        className={`pet-stage pet-garden-frame card ${pet.sick ? 'sick' : ''} ${arrasto ? (arrasto.sobre ? 'alvo-aceso' : 'alvo') : ''}`}
      >
        <PetStage3D key={pet.id} pet={stagePet} onPoke={aoAfagar} onCall={() => requestCare('chamar')}
          arrastando={!!arrasto} playGame={play.game}>
          <div className="pet-garden-caption">
            <strong>Jardim da serra</strong>
            <span role="status" data-kind={status?.kind}>{play.game && !scene && (!status || status.kind === 'ok')
              ? 'Brincando de buscar' : status?.text || play.feedback || (pet.mess_count
                ? `${pet.mess_count} sujeira${pet.mess_count > 1 ? 's' : ''} pela casa` : 'Toque no chão para chamar')}</span>
          </div>
        </PetStage3D>
        {/* As barras viraram um HUD de canto.
            Elas ocupavam quatro cartões num grid embaixo do cenário — metade da
            tela pra dizer quatro números. Aqui são quatro tracinhos no canto,
            como em jogo: dá pra ler de relance e o cenário fica com o espaço.
            O prazo até zerar não se perdeu (é ele que mostra que o tempo está
            correndo, decisão registrada no HANDOFF): virou o `title` de cada
            barra, e aparece escrito quando o atributo está baixo — que é
            justamente quando importa. */}
        <div className="pet-hud">
          {Object.entries(pet.stats).map(([key, value]) => (
            <div
              key={key}
              className={`hud-linha ${value < 30 ? 'baixo' : ''}`}
              title={`${STAT[key][0]}: ${value}${pet.empty_in_hours[key] != null ? ` · zera em cerca de ${pet.empty_in_hours[key]}h` : ''}`}
            >
              <Icon name={STAT[key][1]} size={11} />
              <i><b style={{ width: `${value}%` }} /></i>
              {value < 30 && pet.empty_in_hours[key] != null && <em>{pet.empty_in_hours[key]}h</em>}
            </div>
          ))}
          <div className="hud-xp" title={pet.xp_need ? `${pet.xp_into}/${pet.xp_need} XP` : 'nível máximo'}>
            <span>Nv {pet.level}</span>
            <i><b style={{ width: `${pet.xp_ratio * 100}%` }} /></i>
          </div>
        </div>
        {arrasto && <span className="pet-stage-dica">{arrasto.sobre ? `Solte para dar ${arrasto.name}` : `Arraste até ${pet.name}`}</span>}
      </div>

      <div className="pet-lateral">
        <div className="pet-tabs">{[['comida', 'Comer', 'bag'], ['brinquedo', 'Brincar', 'game'], ['acessorio', 'Vestir', 'sparkle']].map(([code, label, ic]) => (
          <button key={code} className={tab === code ? 'active' : ''} onClick={() => setTab(code)} title={label}>
            <Icon name={ic} size={15} /><span>{label}</span>
          </button>
        ))}</div>
        {(tab === 'brinquedo' || play.game) && <PetStagePlayControls play={play} />}
        <div className="pet-items">{shown.map((item) => {
          // POR QUE ESTE ITEM NAO PODE SER USADO AGORA — dito no cartao, antes
          // do toque.
          //
          // O botao so ficava cinza, e cinza nao explica nada: o dono tentou dar
          // sushi, nao aconteceu nada (ou apareceu um erro vermelho depois) e
          // leu como app quebrado. Sao tres motivos diferentes e cada um tem uma
          // saida diferente — comprar mais, esperar o brinquedo, ou dar comida
          // mais tarde —, entao cada um diz o seu.
          const cheio = item.effect.hunger && pet.stats?.hunger >= 100
          const limpo = item.effect.hygiene && !item.effect.hunger && pet.stats?.hygiene >= 100
          const motivo = item.quantity <= 0
            ? 'acabou'
            : tab === 'brinquedo' && espera(pet.toy_ready?.[item.code], now)
              ? 'descansando'
              : tab === 'brinquedo' && -item.effect.energy > pet.stats.energy
                ? 'sem energia'
                : cheio
                  ? 'sem fome'
                  : limpo
                    ? 'já limpo'
                    : ''
          const can = !motivo
          const path = tab === 'comida' && item.effect.hygiene ? 'bathe' : tab === 'comida' ? 'feed' : tab === 'brinquedo' ? 'play' : 'accessory'
          const vestido = pet.accessories?.[item.effect.slot] === item.code
          const label = tab === 'acessorio' ? `${item.name} ${vestido ? 'retirado' : 'vestido'}.` : `${pet.name} recebeu ${item.name}.`
          return <button
            key={item.code}
            className={`pet-item ${arrasto?.code === item.code ? 'na-mao' : ''} ${motivo ? 'sem-uso' : ''}`}
            disabled={busy || !can}
            title={motivo ? `${item.name} — ${motivo}` : item.name}
            onPointerDown={(e) => { if (can) comecarArrasto(e, item, path, label) }}
            onClick={(e) => { if (can && e.detail === 0) act(path, { code: item.code }, label) }}
          >
            <span className="pet-item-art"><ItemPreview item={{ ...item, category: 'pet' }} scale={1.15} /></span>
            <strong>{item.name}</strong>
            <small>{motivo || `×${item.quantity}`}</small>
          </button>
        })}</div>
      </div>
    </div>
    <div className="pet-cuidados-compartilhados" role="group" aria-label="Cuidados do bichinho">
      {CARE.map(({ action, label, icon }) => {
        const option = pet.care?.[action]
        const prazo = action === 'carinho' ? pet.can_cuddle_at : option?.ready_at
        const motivo = option?.blocked || espera(prazo, now)
        return <button key={action} className="btn btn-ghost" disabled={!!busy || !!motivo}
          onClick={() => requestCare(action)}>
          <Icon name={icon} size={17} />
          <span>{label}{motivo && <small>{motivo}</small>}</span>
        </button>
      })}
    </div>
    </div>
    {!shown.some((i) => i.quantity) && <Link to="/loja" className="btn btn-accent btn-block"><Icon name="bag" size={17} /> Ir comprar na loja</Link>}
    <PetRoutinePanel key={pet.id} />
    {arrasto && (
      <span
        className={`arrasto-fantasma ${arrasto.sobre ? 'aceso' : ''}`}
        style={{ left: arrasto.x, top: arrasto.y }}
        aria-hidden="true"
      >
        <ItemPreview item={{ code: arrasto.code, category: 'pet', subcategory: tab }} scale={1.6} />
      </span>
    )}
    {pet.mess_count > 0 && <div className="card mess-list"><p className="card-title">A casa não se limpa sozinha</p>{pet.mess.map((m) => <div className="row between" key={m.id}><span><Icon name="drop" size={16} /> Sujeira na {m.room_code}</span><button className="btn btn-sm btn-sage" disabled={!!busy} onClick={() => act(`mess/${m.id}/clean`, undefined, 'Uma sujeira a menos.')}>Limpar</button></div>)}</div>}
  </>
}
