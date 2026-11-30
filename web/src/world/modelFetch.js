// No WebKit/Windows, o abort da página pode rejeitar fetch sem avisar o
// FetchEvent do worker. Identifique esta transferência até chegarem os headers;
// daí em diante, cancelar o corpo encerra também o leitor de modelo no worker.
export function fetchModel(url, { signal, priority }) {
  const workers = globalThis.navigator?.serviceWorker
  const owner = workers?.controller
  if (!owner || !globalThis.crypto?.getRandomValues || signal.aborted) return fetch(url, { signal, priority })
  const target = new URL(url, globalThis.location.href)
  target.hash = ''
  if (target.origin !== location.origin || !target.pathname.startsWith('/modelos/') || target.search) {
    return fetch(url, { signal, priority })
  }
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
  const cancel = () => {
    const message = { tipo: 'cancelar-modelo', url: target.href, token }
    for (const worker of new Set([owner, workers.controller])) {
      try { worker?.postMessage(message) } catch { /* o worker anterior já foi encerrado */ }
    }
  }
  signal.addEventListener('abort', cancel, { once: true })
  return fetch(target.href, { signal, priority, headers: { 'X-Casal-Modelo': token } })
    .finally(() => signal.removeEventListener('abort', cancel))
}
