// Estado global: sessao, presenca do outro, avisos e o canal de tempo real.
//
// O WebSocket vive aqui, num lugar so, e reconecta sozinho com espera crescente.
// Quem quiser reagir a um evento chama `subscribe(evento, callback)` — assim cada
// tela escuta o que lhe interessa sem abrir conexao propria.

import { create } from 'zustand'
import { api, getToken, setToken, wsUrl } from './api'
import { limparAvisos, sincronizarPush } from './push'

let socket = null
let retry = 0
let reconnectTimer = null
let pingTimer = null
// Quando chegou a última palavra do servidor, e por quanto tempo o silêncio é
// aceitável. 65 s dá dois pings de folga: menos que isso derrubaria conexão boa
// num engasgo de rede, e a reconexão custa mais do que esperar mais um ping.
let ultimoSinal = 0
const SILENCIO_LIMITE = 65000
// Se a conexao ja subiu alguma vez nesta sessao. Serve pra separar a PRIMEIRA
// conexao (a tela ja carregou o historico sozinha) de uma RECONEXAO (houve um
// buraco, e o que chegou nele precisa ser buscado).
let jaConectou = false
const listeners = new Map()
const ME_CACHE_KEY = 'casal.me.v1'
let privacyRevision = 0

export function canOpenCycle({ user, partner, cyclePrivacy }) {
  return !!user?.tracks_cycle || (!!partner?.tracks_cycle &&
    ['resumo', 'completo'].includes(cyclePrivacy?.share))
}

function loadCachedMe(token) {
  try {
    const value = JSON.parse(localStorage.getItem(ME_CACHE_KEY) || 'null')
    if (!value?.user?.id) return null
    // O servidor assina a sessão. Aqui o identificador serve apenas para
    // escolher o perfil local correto enquanto a resposta de /me não chega.
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { sub } = JSON.parse(atob(payload))
    return String(value.user.id) === sub ? value : null
  } catch {
    return null
  }
}

function saveCachedMe(me) {
  try {
    localStorage.setItem(ME_CACHE_KEY, JSON.stringify(me))
  } catch {
    /* Safari privado pode negar armazenamento; a sessão em memória continua */
  }
}

function clearCachedMe() {
  try {
    localStorage.removeItem(ME_CACHE_KEY)
  } catch {
    /* sem efeito */
  }
}

function meState(me) {
  return {
    user: me.user,
    partner: me.partner,
    balance: me.balance,
    couple: me.couple,
    cyclePrivacy: me.cycle_privacy,
    pushEnabled: me.push_enabled,
    vapidKey: me.vapid_public_key,
  }
}

/**
 * O numerinho vermelho no icone do app.
 *
 * Com o app ABERTO quem manda e a tela; com ele fechado, quem manda e o service
 * worker (ver `sw.js`). Os dois chamam a mesma API do navegador, entao o numero
 * nao briga consigo mesmo.
 */
export function marcarIcone(total) {
  try {
    if (!navigator.setAppBadge) return
    const p = total > 0 ? navigator.setAppBadge(total) : navigator.clearAppBadge()
    Promise.resolve(p).catch(() => {})
  } catch {
    /* navegador sem suporte: o contador na aba continua valendo */
  }
}

export function subscribe(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event).add(handler)
  return () => listeners.get(event)?.delete(handler)
}

function emit(event, data) {
  listeners.get(event)?.forEach((fn) => {
    try {
      fn(data)
    } catch (err) {
      console.error('listener quebrou', event, err)
    }
  })
  listeners.get('*')?.forEach((fn) => fn({ event, data }))
}

export const useStore = create((set, get) => ({
  ready: false,
  user: null,
  partner: null,
  balance: 0,
  couple: { start_date: '', name: 'Nosso app' },
  cyclePrivacy: null,
  pushEnabled: false,
  vapidKey: '',
  online: [],
  unread: 0,
  // Mensagens do outro ainda não lidas. Fica separado de `unread` (que é o
  // contador de AVISOS) porque são duas coisas diferentes e apareciam no lugar
  // errado: o chat não mostrava número nenhum.
  naoLidas: 0,
  connection: 'offline',

  async boot() {
    const bootToken = getToken()
    if (!bootToken) {
      set({ ready: true, user: null })
      return
    }
    const cached = loadCachedMe(bootToken)
    // Abre imediatamente com a última sessão confirmada. A atualização roda
    // abaixo; assim uma operadora lenta não deixa apenas o fundo rosa na tela.
    if (cached) set({ ...meState(cached), ready: true, connection: 'conectando' })
    try {
      await get().refreshMe()
      if (getToken() !== bootToken) return
      get().connect()
      get().refreshUnread()
      // Abriu o app: a bandeja do celular nao pode continuar com a pilha de
      // avisos que a pessoa acabou de vir ler.
      limparAvisos()
    } catch (error) {
      // Falha de rede não significa senha inválida. Só um 401 do servidor pode
      // apagar uma sessão e o retrato local usado na abertura sem internet.
      const currentToken = getToken()
      if (currentToken && currentToken !== bootToken) return
      if (error?.status === 401) {
        setToken('')
        clearCachedMe()
        set({ user: null, partner: null })
      } else if (!cached) {
        set({ user: null })
      }
      set({ connection: 'offline' })
    } finally {
      set({ ready: true })
    }
  },

  async refreshMe() {
    const token = getToken()
    const revision = privacyRevision
    const me = await api.get('/api/me', { timeoutMs: 10000 })
    if (!token || token !== getToken()) return
    // Um evento recebido durante a consulta já contém a preferência mais recente.
    if (revision !== privacyRevision) me.cycle_privacy = get().cyclePrivacy
    saveCachedMe(me)
    set(meState(me))
    // Reconfere o endereco de push deste aparelho. Ver `sincronizarPush`: o
    // iPhone troca a assinatura sozinho com o app fechado, e sem isto o
    // servidor continuava mandando pro endereco morto — a notificacao parava
    // de chegar sem nenhum erro em lugar nenhum.
    sincronizarPush(me.vapid_public_key)
    return me
  },

  async refreshUnread() {
    try {
      const data = await api.get('/api/notifications?limit=1')
      set({ unread: data.unread })
    } catch {
      /* sem rede: mantem o que tinha */
    }
    try {
      const chat = await api.get('/api/chat/unread')
      get().definirNaoLidas(chat.unread)
    } catch {
      /* idem */
    }
  },

  async login(slug, password) {
    const data = await api.post('/api/auth/login', { slug, password })
    setToken(data.token)
    await get().refreshMe()
    get().connect()
    get().refreshUnread()
    set({ ready: true })
    return data.user
  },

  logout() {
    setToken('')
    clearCachedMe()
    jaConectou = false
    get().disconnect()
    set({ user: null, partner: null, cyclePrivacy: null, balance: 0, online: [], unread: 0, naoLidas: 0 })
    marcarIcone(0)
  },

  setBalance(balance) {
    set({ balance })
  },

  setCyclePrivacy(share) {
    if (!get().user || !['nada', 'resumo', 'completo'].includes(share)) return
    privacyRevision++
    const cyclePrivacy = { share }
    set({ cyclePrivacy })
    const cached = loadCachedMe(getToken())
    if (cached) saveCachedMe({ ...cached, cycle_privacy: cyclePrivacy })
  },

  // ---------------------------------------------------------------- tempo real
  connect() {
    const token = getToken()
    if (!token || socket) return
    set({ connection: 'conectando' })
    let ws
    try {
      ws = new WebSocket(wsUrl(token))
    } catch {
      get().scheduleReconnect()
      return
    }
    socket = ws

    ws.onopen = () => {
      if (socket !== ws) return
      const reconexao = jaConectou
      jaConectou = true
      retry = 0
      set({ connection: 'online' })
      // RECONEXÃO significa que houve um buraco: tudo o que o outro mandou
      // enquanto a conexão estava caída não passou por evento nenhum — o
      // WebSocket só entrega o que acontece com ele de pé. Quem estiver numa
      // tela que depende de histórico (o chat) tem que ir BUSCAR o que perdeu.
      //
      // Isto é separado do `visibilitychange` de propósito: perder sinal na rua
      // derruba a conexão sem esconder o app, então a visibilidade sozinha não
      // cobriria o caso.
      if (reconexao) {
        get().refreshMe().catch(() => {})
        get().refreshUnread()
        emit('resumed', null)
      } else if (import.meta.env.MODE === 'album-pessoal') {
        emit('resumed', null)
      }
      clearInterval(pingTimer)
      ultimoSinal = Date.now()
      // ------------------------------------------------ o ping que ESPERA resposta
      //
      // Isto era um monólogo, e foi a causa do "a batalha naval não carrega as
      // jogadas na hora, tá lento pra jogar" (26/08).
      //
      // O app mandava um `ping` a cada 25 segundos e NUNCA conferia se voltou
      // alguma coisa — o servidor sempre respondeu `pong`, só que ninguém do
      // lado de cá olhava. E uma conexão de celular não morre de um jeito
      // limpo: trocar de Wi-Fi pra 4G, passar por um proxy que desiste, ou o
      // sistema congelar a aba deixam o socket MEIO ABERTO. Nesse estado o
      // `readyState` continua `OPEN` pra sempre, `onclose` nunca dispara, e o
      // app fica se achando conectado — com o indicador verde e tudo.
      //
      // O efeito era exatamente o que ele descreveu: a jogada do outro não
      // chegava por evento nenhum, e só aparecia quando alguma coisa forçasse
      // uma busca (trocar de tela, minimizar e voltar). Parecia lentidão do
      // jogo; era uma conexão morta que ninguém tinha como perceber.
      //
      // Agora todo sinal que chega — inclusive o `pong` — marca a hora. Se
      // passarem dois pings sem UMA palavra do servidor, o socket é fechado na
      // marra, e o `onclose` que já existe cuida de reconectar com a espera
      // crescente. A queda deixa de ser eterna e passa a durar ~1 minuto.
      pingTimer = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return
        if (Date.now() - ultimoSinal > SILENCIO_LIMITE) {
          // Morto. Fechar é o que devolve o controle pro `onclose`.
          try {
            ws.close()
          } catch {
            /* ja fechou */
          }
          return
        }
        ws.send('ping')
      }, 25000)
    }

    ws.onmessage = (raw) => {
      if (socket !== ws) return
      // QUALQUER coisa que chega prova que a conexão está viva — inclusive o
      // `pong`, que não tem outro efeito além deste. Ver o comentário do
      // heartbeat, logo acima.
      ultimoSinal = Date.now()
      let message
      try {
        message = JSON.parse(raw.data)
      } catch {
        return
      }
      if (message.event === 'presence') set({ online: message.data.online || [] })
      if (message.event === 'cycle' && message.data?.reason === 'privacy') {
        if (message.data.share) get().setCyclePrivacy(message.data.share)
        else {
          privacyRevision++
          get().refreshMe().catch(() => {})
        }
      }
      if (message.event === 'notification') {
        set({ unread: get().unread + 1 })
      }
      if (message.event === 'wallet' && message.data?.balance !== undefined) {
        set({ balance: message.data.balance })
      }
      // Mensagem do parceiro chegando com o app aberto: soma no contador do
      // chat, a não ser que a conversa já esteja na tela.
      if (message.event === 'chat' && message.data?.message) {
        const minha = message.data.message.sender_id === get().user?.id
        const noChat = location.pathname.startsWith('/chat')
        if (!minha && !noChat) get().somarNaoLida(1)
      }
      if (message.event === 'chat_read') get().zerarNaoLidas()
      emit(message.event, message.data)
    }

    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      clearInterval(pingTimer)
      set({ connection: 'offline' })
      emit('disconnected', null)
      if (getToken()) get().scheduleReconnect()
    }

    ws.onerror = () => {
      try {
        ws.close()
      } catch {
        /* ja fechou */
      }
    }
  },

  somarNaoLida(quantas = 1) {
    const total = Math.max(0, get().naoLidas + quantas)
    set({ naoLidas: total })
    marcarIcone(total)
  },

  definirNaoLidas(total) {
    const n = Math.max(0, Number(total) || 0)
    set({ naoLidas: n })
    marcarIcone(n)
  },

  zerarNaoLidas() {
    set({ naoLidas: 0 })
    marcarIcone(0)
  },

  scheduleReconnect() {
    clearTimeout(reconnectTimer)
    // espera crescente ate 15s: sem isso, celular sem sinal vira metralhadora
    const wait = Math.min(1000 * 2 ** retry, 15000)
    retry += 1
    reconnectTimer = setTimeout(() => get().connect(), wait)
  },

  disconnect() {
    clearTimeout(reconnectTimer)
    clearInterval(pingTimer)
    retry = 0
    if (socket) {
      const ws = socket
      socket = null
      try {
        ws.close()
      } catch {
        /* ja fechou */
      }
    }
    set({ connection: 'offline' })
  },
}))

// O celular fecha a conexao quando o app vai pro segundo plano. Ao voltar, o
// estado precisa ser re-sincronizado — senao a tela mostra dado de meia hora atras.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    const store = useStore.getState()
    if (!store.user) return
    store.connect()
    store.refreshMe().catch(() => {})
    store.refreshUnread()
    limparAvisos()
    emit('resumed', null)
  })
}

export function partnerOnline() {
  const { partner, online } = useStore.getState()
  return !!partner && online.includes(partner.id)
}
