// Conversa com a API. Um lugar so pra token, erro e URL.
//
// O app e servido pelo proprio backend em producao, e em desenvolvimento o Vite
// faz proxy de /api — entao a URL e sempre relativa e o codigo nao precisa saber
// onde esta rodando. A excecao e o APK do Capacitor, que roda em
// capacitor://localhost e precisa do endereco cravado: e o que VITE_API_URL faz.

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')

// Dentro do APK o app NAO e servido pelo backend: ele roda de
// `https://localhost` (Capacitor), e ali "/" e o pacote embutido, nao o
// servidor. Por isso o endereco vem cravado no build por `VITE_API_URL` — e a
// mesma estrutura que ja funciona no `hvac-system`.
export const RODANDO_EMPACOTADO =
  typeof window !== 'undefined' &&
  (window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'file:' ||
    (window.location.hostname === 'localhost' && !!BASE))

const TOKEN_KEY = 'casal.token'
let sessionToken = ''
let memoryOnly = false

export function getToken() {
  if (!memoryOnly) {
    try {
      sessionToken = localStorage.getItem(TOKEN_KEY) || ''
    } catch {
      // O armazenamento pode ficar inacessível depois de um login válido.
    }
  }
  return sessionToken
}

export function setToken(token) {
  sessionToken = token || ''
  try {
    if (sessionToken) localStorage.setItem(TOKEN_KEY, sessionToken)
    else localStorage.removeItem(TOKEN_KEY)
    memoryOnly = false
  } catch {
    // Uma leitura pode continuar devolvendo o token antigo mesmo quando a
    // gravação ou a saída falhou. A identidade desta aba passa a valer em memória.
    memoryOnly = true
  }
}

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message)
    this.status = status
    this.body = body
  }
}

// Only reviewed, user-facing validation messages may cross into the interface.
const validationMessages = new Set([
  'Login ou senha errados', 'Senha atual errada', 'Digite um nome com pelo menos 2 letras',
  'Vocês não começaram no futuro', 'Data inválida', 'Data não encontrada',
  'Não dá pra registrar no futuro', 'O fim não pode ser antes do início',
  'O intervalo se sobrepõe a outra menstruação registrada', 'Não havia registro nesse dia',
  'Só quem registra o ciclo pode mudar isso', 'O ciclo está privado', 'Fluxo inválido',
  'Humor inválido', 'Essa missão ainda não terminou', 'Essa recompensa já foi recebida',
  'Essa tarefa é da outra pessoa', 'Quem concluiu foi a outra pessoa', 'Tarefa não encontrada',
  'Essa tarefa não está concluída', 'A mensagem respondida não existe mais',
  'Só dá pra apagar o que você mandou', 'Essa figurinha não existe', 'Mensagem não encontrada',
])

function responseMessage(status, detail) {
  if (status >= 400 && status < 500 && validationMessages.has(detail)) return detail
  if (status === 400 && typeof detail === 'string') {
    const refund = /^Você já gastou essas moedas\. Precisa de (\d{1,9}) para desfazer\.$/.exec(detail)
    if (refund) return `Você precisa de ${refund[1]} corações para desfazer.`
  }
  switch (status) {
    case 400:
    case 422: return 'Confira os dados informados e tente novamente.'
    case 401: return 'Entre novamente para continuar.'
    case 403: return 'Seu perfil não tem permissão para fazer isso.'
    case 404: return 'Este conteúdo não está mais disponível.'
    case 409: return 'O registro mudou. Confira como ele está antes de tentar novamente.'
    case 413: return 'O arquivo é grande demais. Escolha um menor.'
    case 415: return 'Este arquivo não pode ser usado. Escolha outro.'
    case 429: return 'Aguarde um pouco antes de tentar novamente.'
    default: return 'Não foi possível concluir agora. Tente novamente em instantes.'
  }
}

export function feedback(error, fallback) {
  return error instanceof ApiError ? error.message : fallback
}

export function apiUrl(path) {
  return `${BASE}${path}`
}

/**
 * Resolve o endereco de uma foto ou audio que veio do servidor.
 *
 * ESTE ERA O BUG DA FOTO E DO AUDIO NO APK. O servidor devolve o caminho
 * RELATIVO ("/media/abc.jpg?token=..."), porque ele nao tem como saber com
 * seguranca por qual endereco publico esta sendo acessado. No navegador isso
 * resolve sozinho, porque o app e servido pelo proprio backend. Dentro do APK,
 * nao: `<img src="/media/...">` vira `https://localhost/media/...`, que aponta
 * pro pacote embutido no aparelho — onde nao existe foto nenhuma. A imagem
 * ficava quebrada e o audio nao tocava, sem erro na tela.
 *
 * Toda foto, miniatura e audio TEM que passar por aqui.
 */
export function mediaUrl(path) {
  if (!path) return path
  // ja e absoluto (http, blob de previa local, data:) — nao mexe
  if (/^(https?:|blob:|data:|capacitor:)/.test(path)) return path
  return `${BASE}${path}`
}

export function wsUrl(token) {
  const path = import.meta.env.MODE === 'album-pessoal' ? '/api/couple/album/events' : '/ws'
  if (BASE) {
    return `${BASE.replace(/^http/, 'ws')}${path}?token=${encodeURIComponent(token)}`
  }
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}${path}?token=${encodeURIComponent(token)}`
}

async function request(method, path, body, options = {}) {
  const headers = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let payload
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  // Rede móvel ruim pode deixar `fetch` pendurado por minutos sem dar erro.
  // Um prazo explícito permite que a casca em cache assuma o controle e mostra
  // uma mensagem útil. Uploads podem pedir um prazo maior por opção.
  const { timeoutMs = 25000, signal: externalSignal, ...fetchOptions } = options
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (externalSignal?.aborted) cancel()
  else externalSignal?.addEventListener('abort', cancel, { once: true })
  let expired = false
  const timeout = setTimeout(() => {
    expired = true
    cancel()
  }, timeoutMs)

  let response, text
  try {
    response = await fetch(apiUrl(path), {
      method,
      headers,
      body: payload,
      ...fetchOptions,
      signal: controller.signal,
    })
    if (response.status === 204) return null
    // Há operadoras que entregam os cabeçalhos e interrompem o restante.
    text = await response.text()
  } catch {
    if (expired) throw new ApiError(0, 'A conexão demorou demais. Confira os dados móveis e tente novamente.')
    if (externalSignal?.aborted) throw new ApiError(0, 'Pedido cancelado.')
    throw new ApiError(0, 'Confira sua conexão e tente novamente.')
  } finally {
    clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', cancel)
  }

  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    if (response.ok) throw new ApiError(response.status, 'Não foi possível carregar os dados. Tente novamente.')
  }

  if (!response.ok) {
    const detail = responseMessage(response.status, data?.detail)
    // Uma resposta da identidade anterior pode chegar depois de um novo login.
    if (response.status === 401 && token && getToken() === token) setToken('')
    throw new ApiError(response.status, detail, data)
  }
  return data
}

export const api = {
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, body, options) => request('POST', path, body, options),
  put: (path, body, options) => request('PUT', path, body, options),
  patch: (path, body, options) => request('PATCH', path, body, options),
  del: (path, body, options) => request('DELETE', path, body, options),
}
