// GET, WebSocket e POST convergem para a mesma vista. Uma casa já marcada
// não volta a soar quando chega a segunda cópia da resposta.
export function eventoNaval(antes, agora) {
  if (!antes || !agora || antes.id !== agora.id || antes.status === 'finished') return
  if (agora.status === 'finished') {
    if (agora.sou_o_vencedor == null) return
    return agora.sou_o_vencedor ? 'vitoria' : 'derrota'
  }
  if (!antes.lado_pronto && agora.lado_pronto) return 'frota'

  if (agora.meus_tiros.length === antes.meus_tiros.length + 1) {
    const tiro = agora.meus_tiros.at(-1)
    return tiro.afundou ? 'afunda' : tiro.acertou ? 'acerto' : 'agua'
  }
  const meu = agora.meu_tabuleiro
  if (meu.tiros_recebidos.length !== antes.meu_tabuleiro.tiros_recebidos.length + 1) return
  const { linha, coluna } = meu.tiros_recebidos.at(-1)
  const navio = meu.navios.find(n => n.casas.some(([l, c]) => l === linha && c === coluna))
  if (!navio) return 'agua'
  return navio.atingidas.length >= navio.tamanho ? 'afunda' : 'acerto'
}
