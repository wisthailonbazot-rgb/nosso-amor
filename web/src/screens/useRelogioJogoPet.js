import { useCallback, useLayoutEffect, useRef, useState } from 'react'

// O tempo de reação, o placar e a duração enviada usam o mesmo tempo de jogo.
export default function useRelogioJogoPet(abaAtiva) {
  const [fase, setFase] = useState('pronto')
  const acumulado = useRef(0)
  const desde = useRef(null)

  const jogando = useCallback(() => desde.current !== null, [])
  const tempo = useCallback(() =>
    acumulado.current + (desde.current === null ? 0 : performance.now() - desde.current), [])

  const pausar = useCallback(() => {
    if (!jogando()) return
    acumulado.current = tempo()
    desde.current = null
    setFase('pausado')
  }, [jogando, tempo])

  useLayoutEffect(() => {
    if (!abaAtiva) { pausar(); return }
    const visibilidade = () => { if (document.hidden) pausar() }
    document.addEventListener('visibilitychange', visibilidade)
    window.addEventListener('pagehide', pausar)
    return () => {
      document.removeEventListener('visibilitychange', visibilidade)
      window.removeEventListener('pagehide', pausar)
    }
  }, [abaAtiva, pausar])

  function iniciar() {
    acumulado.current = 0
    desde.current = performance.now()
    setFase('jogando')
  }

  function continuar() {
    if (!abaAtiva || document.hidden || fase !== 'pausado') return
    desde.current = performance.now()
    setFase('jogando')
  }

  function encerrar() {
    acumulado.current = tempo()
    desde.current = null
    setFase('pronto')
    return Math.round(acumulado.current)
  }

  return { fase, jogando, tempo, iniciar, pausar, continuar, encerrar }
}
