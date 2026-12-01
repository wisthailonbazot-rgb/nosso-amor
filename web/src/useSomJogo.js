import { useCallback, useLayoutEffect, useRef } from 'react'
import { EFEITOS, somJogoDisponivel, pararEfeitos, prepararEfeitos, tocarEfeito } from './jogoAudio.js'

// A instância desmontada não pode emitir a resposta de um POST tardio.
export function useSomJogo(jogo, ativo = true) {
  const disponivel = useRef(false)
  useLayoutEffect(() => {
    disponivel.current = ativo
    if (ativo) prepararEfeitos(jogo + '-')
    return () => {
      disponivel.current = false
      pararEfeitos(jogo)
    }
  }, [jogo, ativo])
  return useCallback((evento, atrasoMs = 0) => {
    const nome = jogo + '-' + evento
    if (!disponivel.current || !somJogoDisponivel() || !Object.hasOwn(EFEITOS, nome)) return
    if (atrasoMs > 0) tocarEfeito(nome, { atraso: atrasoMs / 1000 })
    else window.casalSound?.(nome)
  }, [jogo])
}
