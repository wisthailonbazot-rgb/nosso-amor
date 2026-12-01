// O parceiro recebe a vista via GET, sem o resultado do POST. Só anuncia o
// gesto de um trajeto novo quando a mudança também aparece na estação ou mão.
export function gestoDoParceiro(antes, agora) {
  if (!antes || !agora || antes.id !== agora.id || agora.solo || agora.acabou) return
  const lado = agora.meu_lado === 'p1' ? 'p2' : 'p1'
  const chef = agora.cozinheiros[lado]
  const anterior = antes.cozinheiros[lado]
  if (!chef || !anterior || chef.estacao_alvo == null ||
      (chef.saiu_ms === anterior.saiu_ms && chef.chega_ms === anterior.chega_ms)) return
  if (agora.agora_ms > chef.chega_ms + 150) return
  const estacao = agora.estacoes.find(e => e.id === chef.estacao_alvo)
  if (!estacao) return
  if (estacao.tipo === 'entrega') {
    if (agora.entregues > antes.entregues) return 'entregue'
    if (agora.errados > antes.errados) return 'errado'
    return
  }
  if (estacao.tipo === 'pia' && estacao.fase === 'lavando') return 'lavar'
  if (estacao.tipo === 'lixo' && anterior.mao && !chef.mao) return 'lixo'
  if (!anterior.mao && chef.mao) return estacao.tipo === 'pratos' ? 'prato' : 'pegar'
  if (estacao.fase === 'picando') return 'picar'
  if (estacao.fase === 'cozinhando') return 'panela'
  const antesItem = antes.estacoes.find(e => e.id === estacao.id)?.item
  const partes = item => item?.montado?.length || 0
  if (partes(chef.mao) > partes(anterior.mao) ||
      (antesItem && partes(estacao.item) > partes(antesItem))) return 'montar'
  if (!antesItem && estacao.item && anterior.mao && !chef.mao) return 'largar'
}
