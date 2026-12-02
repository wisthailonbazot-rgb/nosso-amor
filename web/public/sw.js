// Service worker do app.
//
// Ele existe por dois motivos: receber push (no iOS, push SO funciona com service
// worker registrado e o app aberto pela Tela de Inicio) e deixar o app abrir mesmo
// sem internet, mostrando a ultima casca carregada.
//
// Cuidado deliberado: a estrategia de cache e "rede primeiro" pra navegacao e
// "nunca cachear" pra /api. Um app de casal com chat nao pode servir mensagem
// velha do cache achando que e a atual.

// A versao do cache SOBE a cada vez que a casca muda de forma. O `activate`
// descarta a casca velha e mantém uma geração de JS/CSS com hash para
// páginas já abertas durante a troca. v7: entrou o kit Kenney.
// v9 acrescentou prazo máximo de rede em dados móveis. v10 renova a casca para
// entregar chat com vídeo, cidade viva e as novas gravações dos bichinhos. v11
// corrige o quadro animado da cidade e a abertura inicial da tela do bichinho.
// v13 contém o catálogo 3D, retratos e cenários usados sob demanda pelo jogo.
// v14 recupera transferências interrompidas e preserva o código da aba anterior.
// v15 entrega a preferência por AAC-LC nas novas mensagens de voz.
// v16 inclui a cozinha em 3D e os controles por gesto das cenas.
// v17 abre a casa como início e guarda a nova entrada dos mapas e minigames.
// v18 guarda o calendário e o jardim atualizados na mesma versão da entrada.
// v19 atualiza a leitura do álbum em duas páginas no celular.
// v20 entrega a foto na conversa e as mensagens revisadas.
const CACHE = 'casal-v20'
const SHELL = ['/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']

async function fetchWithTimeout(request, timeoutMs, { verificarCorpo = false, controller = new AbortController() } = {}) {
  const abortar = () => controller.abort()
  const origem = request.signal
  if (origem.aborted) controller.abort()
  else origem.addEventListener('abort', abortar, { once: true })
  let timeout
  function renovar() {
    clearTimeout(timeout)
    timeout = setTimeout(abortar, timeoutMs)
  }
  renovar()
  try {
    const resposta = await fetch(request, { signal: controller.signal })
    if (verificarCorpo && resposta.ok && resposta.body) {
      // Uma vez enviados bytes ao navegador, não há como trocar para a cópia
      // offline. Leia até o fim antes de entregar HTML/código. A resposta
      // original conserva URL final, headers e base dos imports relativos.
      const leitor = resposta.clone().body.getReader()
      try {
        renovar()
        for (;;) {
          const { done, value } = await leitor.read()
          if (done) break
          if (value.byteLength) renovar()
        }
      } finally {
        leitor.releaseLock()
      }
    }
    return resposta
  } finally {
    clearTimeout(timeout)
    // Nos downloads em streaming o sinal do cliente continua valendo após
    // os cabeçalhos: sair da cena ainda cancela o modelo que ficou em voo.
    if (verificarCorpo || controller.signal.aborted) origem.removeEventListener('abort', abortar)
  }
}

function cachedHere(request) {
  return caches.match(request, { cacheName: CACHE }).catch(() => undefined)
}

function bundleDoBuild(request) {
  const url = new URL(request.url)
  return url.origin === self.location.origin && !url.search &&
    /^\/assets\/[^/]+-[\w-]{8,}\.(?:m?js|css)$/.test(url.pathname)
}

async function cachedAsset(request) {
  const atual = await cachedHere(request)
  if (atual || !bundleDoBuild(request)) return atual
  // Um documento servido antes de clients.claim() ainda pode pedir o hash
  // antigo depois da ativação. O URL completo identifica o mesmo conteúdo.
  const nomes = await caches.keys().catch(() => [])
  for (const nome of nomes) {
    if (nome === CACHE || !/^casal-v\d+$/.test(nome)) continue
    const anterior = await caches.match(request, { cacheName: nome }).catch(() => undefined)
    if (anterior) return anterior
  }
}

const modelosEmCurso = new Map()
const canceladosAntesDoFetch = new Set()
function chaveModelo(cliente, url, token) {
  if (!cliente || typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null
  return JSON.stringify([cliente, url, token])
}

self.addEventListener('message', event => {
  const msg = event.data
  if (msg?.tipo !== 'cancelar-modelo' || event.source?.type !== 'window' ||
      typeof msg.url !== 'string' || !msg.url.startsWith(self.location.origin + '/modelos/')) return
  const chave = chaveModelo(event.source.id, msg.url, msg.token)
  if (!chave) return
  const transfer = modelosEmCurso.get(chave)
  if (transfer) transfer.abort()
  else if (!canceladosAntesDoFetch.has(chave)) {
    // Mensagem e fetch usam filas diferentes. Um cancelamento antecipado
    // pertence só a este pedido, inclusive após remontar na mesma URL.
    canceladosAntesDoFetch.add(chave)
    setTimeout(() => canceladosAntesDoFetch.delete(chave), 15000)
  }
})

function modeloCancelavel(resposta, controller, fim) {
  // A Cache API também lê a resposta. Cancelar só o leitor da cena deixaria
  // essa segunda leitura consumindo dados móveis até o fim do arquivo.
  const leitor = resposta.body.getReader()
  return new Response(new ReadableStream({
    async pull(saida) {
      try {
        const { value, done } = await leitor.read()
        if (done) { fim(); saida.close() }
        else saida.enqueue(value)
      } catch (erro) { fim(); throw erro }
    },
    cancel() {
      controller.abort()
      fim()
      return leitor.cancel().catch(() => {})
    },
  }), resposta)
}

async function cachedShell() {
  return (
    (await cachedHere('/index.html')) ||
    (await cachedHere('/')) ||
    new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Nosso app</title><body style="font:16px system-ui;background:#fff0f4;padding:32px;color:#49363d"><h1>Sem conexão</h1><p>Não consegui falar com o servidor. Confira os dados móveis e abra novamente.</p></body>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    )
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const index = await fetchWithTimeout(new Request('/index.html', { cache: 'reload' }), 6500, { verificarCorpo: true })
    if (!index.ok) throw new Error('Falha ao instalar a casca: HTTP ' + index.status)
    // A mesma resposta fornece a lista de entradas e, depois, o HTML offline.
    // Uma tentativa com bundle ausente não substitui a última casca completa.
    const html = await index.clone().text()
    const assets = new Set(Array.from(html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g), match => match[1]))
    const arquivos = [...SHELL.filter(path => path !== '/index.html'), ...assets]
    await cache.addAll(arquivos.map(path => new Request(path, {cache:'reload'})))
    await cache.put('/index.html', index)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const antigas = (await caches.keys()).filter(k => /^casal-v\d+$/.test(k) && k !== CACHE).reverse()
    let preservouBundles = false
    for (const nome of antigas) {
      if (!preservouBundles) {
        const cache = await caches.open(nome)
        const chaves = await cache.keys()
        if (chaves.some(bundleDoBuild)) {
          // Conserve só uma geração de código para abas em trânsito. Arte,
          // HTML e dados da edição antiga saem sem copiar nem baixar arquivos.
          await Promise.all(chaves.filter(r => !bundleDoBuild(r)).map(r => cache.delete(r)))
          preservouBundles = true
          continue
        }
      }
      await caches.delete(nome)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return
  if (url.pathname.startsWith('/media')) return
  if (event.request.headers.has('range')) return

  // Os arquivos de arte têm nomes estáveis dentro de uma edição do jogo.
  // Só o cache desta versão pode atendê-los. Ao trocar de edição o catálogo
  // muda junto e o telefone baixa apenas as peças que voltar a ver.
  if (/^\/(modelos|cenarios|sons|fonts)\//.test(url.pathname) && !url.search) {
    event.respondWith((async () => {
      let request = event.request
      const modelo = url.pathname.startsWith('/modelos/')
      const chave = modelo && chaveModelo(event.clientId, request.url, request.headers.get('X-Casal-Modelo'))
      const controller = new AbortController()
      const fim = () => { if (chave) modelosEmCurso.delete(chave) }
      if (chave) {
        if (canceladosAntesDoFetch.delete(chave)) return Response.error()
        modelosEmCurso.set(chave, controller)
        controller.signal.addEventListener('abort', fim, { once: true })
        const headers = new Headers(request.headers)
        headers.delete('X-Casal-Modelo')
        request = new Request(request, { headers })
      }
      try {
        const cache = await caches.open(CACHE).catch(() => null)
        const hit = cache && await cache.match(request)
        if (hit) { fim(); return hit }
        const response = await fetchWithTimeout(request, 15000, { controller })
        if (cache && response.status === 200 && !response.headers.get('Content-Type')?.includes('text/html')) {
          event.waitUntil(cache.put(request, response.clone()).catch(() => {}))
        }
        if (modelo && response.body) return modeloCancelavel(response, controller, fim)
        fim()
        return response
      } catch (erro) {
        fim()
        throw erro
      }
    })())
    return
  }

  if (event.request.mode === 'navigate') {
    // `cache: 'reload'` pula o cache HTTP do proprio navegador.
    //
    // "Rede primeiro" nao bastava: o `fetch` daqui ainda passava pelo cache do
    // Safari, que guardava o index.html por adivinhacao (ele vinha sem
    // `Cache-Control`). O aparelho reabria o app com um HTML velho apontando
    // pra um bundle ja apagado pelo deploy, e a tela ficava BRANCA. O servidor
    // agora manda `no-cache` nessa resposta; isto aqui e o cinto de seguranca,
    // e tambem o que destrava um aparelho que ja esta com o HTML velho preso.
    event.respondWith(
      fetchWithTimeout(
        new Request(event.request, { cache: 'reload', credentials: 'same-origin' }),
        6500, { verificarCorpo: true }
      )
        .then((res) => {
          if (res.status >= 500) return cachedShell()
          if (res.ok) {
            const copia = res.clone()
            event.waitUntil(caches.open(CACHE).then((c) => c.put('/index.html', copia)).catch(() => {}))
          }
          return res
        })
        .catch(() => cachedShell())
    )
    return
  }
  // Rede primeiro também para JS/CSS. Cache primeiro aqui misturava módulos de
  // builds diferentes (inclusive duas cópias incompatíveis do React) e podia
  // deixar a interface quebrada até o usuário limpar os dados do navegador.
  //
  // ------------------------------------ `cache: 'reload'` TAMBÉM aqui, e por quê
  //
  // Esta é a causa da tela rosa que travou o Android do dono, e ela tem quatro
  // passos:
  //
  //   1. publicar troca os containers em rolagem. Durante alguns segundos existe
  //      uma janela em que o `index.html` vem de um e o bundle do outro — e o
  //      pedido do bundle novo volta **404**;
  //   2. o navegador GUARDA esse 404 no cache HTTP dele;
  //   3. este `fetch` usava o modo padrão, que consulta esse cache — então ele
  //      devolvia o 404 guardado **para sempre**, mesmo com o servidor já
  //      inteiro. (Foi medido: `curl` recebia 200 no mesmo endereço em que o
  //      navegador recebia 404.);
  //   4. e a recuperação do `index.html` não salvava, porque `caches.delete()`
  //      apaga a Cache API — **não apaga o cache HTTP**.
  //
  // Resultado: o aparelho ficava preso no fundo rosa por tempo indeterminado, e
  // de fora tudo parecia certo. O mesmo `cache: 'reload'` que a navegação já
  // usava logo acima resolve: força ir na rede e ignora o que estiver guardado.
  const codigo = ['script', 'style', 'worker', 'sharedworker'].includes(event.request.destination) ||
    /\.(?:m?js|css|html?)$/i.test(url.pathname)
  event.respondWith(fetchWithTimeout(new Request(event.request, {
    cache: 'reload',
    credentials: 'same-origin',
  }), 9000, { verificarCorpo: codigo }).then(async (res) => {
    if (!res.ok) return (await cachedAsset(event.request)) || res
    if (res.status === 200 && !url.search) {
      const copy = res.clone()
      event.waitUntil(caches.open(CACHE).then((c) => c.put(event.request, copy)).catch(() => {}))
    }
    return res
  }).catch(async () => (await cachedAsset(event.request)) || Response.error()))
})

// ------------------------------------------------------------------ push
//
// Duas coisas aqui existem por causa de um caso real: o servidor mandava, a
// Apple aceitava, e nada aparecia no iPhone.
//
// 1. **Plano B na hora de mostrar.** `showNotification` REJEITA se alguma opcao
//    nao agradar o navegador — e a Safari e mais exigente que as outras. Uma
//    opcao ruim (um `badge` que ela nao aceita, por exemplo) fazia o aviso
//    inteiro nao aparecer, sem erro em lugar nenhum. Se a versao completa
//    falhar, mostra a versao simples: melhor um aviso sem enfeite do que aviso
//    nenhum.
//
// 2. **Bilhete de volta.** O `ack` que veio no push e devolvido pro servidor
//    dizendo se deu certo. E o que separa "o aparelho nem acordou" de "acordou e
//    nao conseguiu mostrar" — do lado de fora, os dois parecem a mesma coisa.
async function contar(ack, ok, modo, erro) {
  if (!ack) return
  try {
    await fetch('/api/push/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ack, ok, modo, erro: String(erro || '').slice(0, 200) }),
    })
  } catch (e) {
    /* sem rede: paciencia, o aviso e o que importa */
  }
}

// Quantas mensagens ja estao acumuladas no aviso que esta na tela.
//
// O jeito do WhatsApp e UM aviso por conversa, que se atualiza e diz quantas
// mensagens tem. Ja tivemos os dois extremos aqui, e os dois estavam errados:
//
//   - tag unica "chat" sem contagem: a mensagem nova SUBSTITUIA a anterior e o
//     dono via uma so, achando que as outras nao chegaram;
//   - uma tag por mensagem (`chat-123`): nada substituia nada, e a tela de
//     bloqueio virava uma pilha de avisos separados. Foi o que ele reclamou.
//
// O certo e o meio: tag unica E contagem. Quem sabe quantas ja estao na tela e
// o proprio aparelho — `getNotifications` devolve as que estao aparecendo, e a
// contagem viaja dentro do `data` da anterior. Contar no servidor nao serviria:
// ele nao sabe quais avisos a pessoa ja dispensou com o dedo.
async function agrupar(tag, data) {
  if (!tag || !self.registration.getNotifications) return { titulo: data.title, corpo: data.body, n: 1 }
  let n = 1
  try {
    const abertas = await self.registration.getNotifications({ tag })
    for (const aviso of abertas) {
      n += (aviso.data && aviso.data.contagem) || 1
    }
  } catch (e) {
    /* navegador sem a API: segue como aviso unico */
  }
  const titulo = n > 1 ? `${data.title} (${n} mensagens)` : data.title
  return { titulo, corpo: data.body, n }
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (e) {
    data = {}
  }
  if (!data || typeof data !== 'object') data = {}
  data.title = typeof data.title === 'string' && data.title || 'Nosso app'
  if (typeof data.body !== 'string') data.body = ''
  const ack = data.ack || ''

  // O numerinho vermelho no icone do app.
  //
  // No iPhone, com o app fechado, ele e a UNICA pista de que chegou coisa nova.
  // Precisa ser posto AQUI, no service worker, e nao na tela: a tela nem esta
  // rodando quando o push chega. `setAppBadge` existe no iOS 16.4+ pra web app
  // da Tela de Inicio; onde nao existir, o `catch` engole e o aviso normal
  // continua valendo.
  if (typeof data.badge === 'number' && self.navigator && self.navigator.setAppBadge) {
    const acao =
      data.badge > 0
        ? self.navigator.setAppBadge(data.badge)
        : self.navigator.clearAppBadge()
    Promise.resolve(acao).catch(() => {})
  }

  const tag = data.tag || data.kind || 'geral'

  event.waitUntil(
    agrupar(tag, data).then(({ titulo, corpo, n }) => {
      const completa = {
        body: corpo || '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        // `tag` unica junta; `renotify` faz o aparelho avisar de novo em vez de
        // trocar o texto caladamente (sem ele, mensagem nova nao vibra).
        tag: tag,
        renotify: true,
        data: { url: data.url || '/', contagem: n },
      }
      const simples = {
        body: corpo || '',
        icon: '/icon-192.png',
        data: { url: data.url || '/', contagem: n },
      }
      return self.registration
        .showNotification(titulo, completa)
        .then(() => contar(ack, true, 'completa'))
        .catch((err) =>
          self.registration
            .showNotification(titulo, simples)
            .then(() => contar(ack, true, 'simples', err))
            .catch((err2) => contar(ack, false, 'nenhuma', err2))
        )
    })
  )
})

// Entrou no app: limpa a bandeja.
//
// A tela manda este recado quando o app volta a ficar visivel. Quem tem que
// fechar os avisos e o service worker — a pagina nao tem acesso as notificacoes
// mostradas por ele. Sem isto, o dono abria o app, lia tudo, e os avisos
// continuavam empilhados na tela de bloqueio.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.tipo !== 'limpar-avisos') return
  event.waitUntil(
    self.registration
      .getNotifications()
      .then((lista) => lista.forEach((aviso) => aviso.close()))
      .catch(() => {})
  )
})

// ----------------------------------------------- a assinatura que se renova
//
// ESTE HANDLER FALTAVA, e ele e a segunda causa do "as vezes o iPhone para de
// avisar e nunca mais volta".
//
// A assinatura de push nao e eterna: o proprio sistema a invalida e cria outra
// sozinho (o iOS faz isso com frequencia — ao limpar dados do Safari, ao ficar
// muito tempo sem o app ser aberto, ao atualizar o sistema). Quando isso
// acontece, o navegador dispara `pushsubscriptionchange` — e se ninguem
// escutar, o endpoint novo NUNCA chega ao servidor. Dai em diante o servidor
// manda pro endereco velho, leva 410, apaga o registro, e o aparelho fica sem
// push pra sempre. Do lado de fora parece "a notificacao parou", sem erro
// nenhum, e o unico jeito de voltar era ir no Perfil e ligar de novo na mao.
//
// Aqui a gente reassina com a MESMA chave do servidor e conta o endereco novo.
// A chave vem em `event.oldSubscription` quando o navegador manda (o Safari
// manda); quando nao vem, o `applicationServerKey` guardado no cache serve de
// plano B — sem ele nao da pra reassinar, porque `subscribe()` exige a chave.
const CHAVE_CACHE = '/__vapid__'

async function guardarChave(chave) {
  try {
    const c = await caches.open(CACHE)
    await c.put(CHAVE_CACHE, new Response(chave))
  } catch (e) {
    /* sem cache: o plano B fica indisponivel, o principal continua valendo */
  }
}

async function chaveGuardada() {
  try {
    const c = await caches.open(CACHE)
    const r = await c.match(CHAVE_CACHE)
    return r ? await r.text() : null
  } catch (e) {
    return null
  }
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const velha = event.oldSubscription
      let chave = velha && velha.options && velha.options.applicationServerKey
      if (!chave) chave = await chaveGuardada()
      if (!chave) return
      let nova = event.newSubscription
      if (!nova) {
        try {
          nova = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: chave,
          })
        } catch (e) {
          return
        }
      }
      const dados = nova.toJSON()
      try {
        await fetch('/api/push/resubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            old_endpoint: velha ? velha.endpoint : '',
            endpoint: dados.endpoint,
            p256dh: dados.keys.p256dh,
            auth: dados.keys.auth,
          }),
        })
      } catch (e) {
        /* sem rede agora; a tela reconfere o endereco no proximo boot */
      }
    })()
  )
})

// A tela manda a chave do servidor pra ca no boot, pro plano B acima existir.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.tipo !== 'guardar-chave' || !event.data.chave) return
  event.waitUntil(guardarChave(event.data.chave))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        // app ja aberto: leva pra tela certa em vez de abrir outra janela
        if ('focus' in client) {
          client.navigate(target).catch(() => {})
          return client.focus()
        }
      }
      return self.clients.openWindow(target)
    })
  )
})
