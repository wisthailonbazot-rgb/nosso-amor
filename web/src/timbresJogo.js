// Envelopes de percussão curtos. Cada batida combina uma ressonância que
// desliza em frequência e um ataque de ruído filtrado (papel, pano, madeira).
const borracha = (de, ate, ms) => ({ de, ate, ms, ruido: 0.08, brilho: 0.16 })
const madeira = (de, ate, ms) => ({ de, ate, ms, ruido: 0.35, brilho: 0.32 })
const papel = (de, ate, ms) => ({ de, ate, ms, ruido: 0.85, brilho: 0.72 })
const metal = (de, ate, ms) => ({ de, ate, ms, ruido: 0.025, brilho: 0.9 })
const depois = (atraso, nota) => ({ ...nota, atraso })

export const TIMBRES = {
  'bolinha-inicio': [borracha(255, 145, 85), depois(100, borracha(325, 180, 100))],
  'bolinha-pegar': [borracha(440, 175, 95)],
  'bolinha-escapou': [borracha(210, 85, 140)],
  'bolinha-vitoria': [borracha(400, 485, 110), depois(95, borracha(580, 730, 180))],
  'bolinha-fim': [borracha(225, 120, 150), depois(125, borracha(140, 75, 175))],
  'corrida-inicio': [madeira(170, 120, 60), depois(85, madeira(225, 155, 90))],
  'corrida-pulo': [borracha(190, 530, 130)],
  'corrida-queda': [papel(380, 115, 95)],
  'corrida-pouso': [madeira(130, 70, 70)],
  'corrida-abaixar': [papel(240, 105, 85)],
  'corrida-petisco': [madeira(520, 660, 60), depois(55, madeira(750, 860, 95))],
  'corrida-impacto': [madeira(160, 52, 165)],
  'corrida-vitoria': [madeira(500, 580, 95), depois(85, madeira(700, 840, 160))],
  'corrida-fim': [madeira(165, 120, 125), depois(120, madeira(112, 63, 145))],
  'memoria-virar': [papel(680, 230, 62)],
  'memoria-par': [metal(520, 518, 120), depois(75, metal(780, 778, 155))],
  'memoria-erro': [papel(310, 190, 70), depois(82, papel(200, 110, 90))],
  'memoria-vitoria': [metal(588, 587, 110), depois(80, metal(740, 739, 125)), depois(165, metal(882, 880, 190))],
  'naval-sortear': [madeira(210, 125, 55), depois(62, madeira(265, 138, 72))],
  'naval-frota': [metal(415, 410, 150)],
  'naval-acerto': [madeira(190, 61, 170)],
  'naval-afunda': [madeira(140, 45, 250), depois(95, borracha(210, 75, 145))],
  'naval-agua': [papel(590, 220, 120)],
  'naval-vitoria': [metal(523, 520, 140), depois(110, metal(784, 780, 200))],
  'naval-derrota': [metal(392, 385, 140), depois(120, metal(261, 250, 190))],
  'cozinha-pegar': [madeira(330, 225, 70)],
  'cozinha-largar': [madeira(245, 145, 85)],
  'cozinha-montar': [metal(820, 720, 70), depois(58, madeira(390, 260, 60))],
  'cozinha-lixo': [papel(210, 85, 115)],
  'cozinha-prato': [metal(1050, 870, 95)],
  'cozinha-lavar': [papel(520, 330, 145)],
  'cozinha-panela': [metal(380, 310, 170)],
  'cozinha-picar': [madeira(810, 380, 45)],
  'cozinha-pronto': [metal(900, 890, 155)],
  'cozinha-entregue': [metal(660, 659, 115), depois(85, metal(880, 878, 150))],
  'cozinha-errado': [madeira(270, 195, 95), depois(75, madeira(210, 140, 110))],
  'cozinha-queimou': [papel(460, 140, 260)],
  'cozinha-fim': [metal(540, 525, 170), depois(160, metal(810, 780, 230))],
}

export function criarTimbre(ctx, notas) {
  const taxa = ctx.sampleRate
  const ms = Math.max(...notas.map(n => (n.atraso || 0) + n.ms))
  const buffer = ctx.createBuffer(1, Math.ceil(ms * taxa / 1000) + 1, taxa)
  const canal = buffer.getChannelData(0)
  let semente = 127
  for (const nota of notas) {
    const inicio = Math.floor((nota.atraso || 0) * taxa / 1000)
    const tamanho = Math.floor(nota.ms * taxa / 1000)
    let fase = 0, filtro = 0
    for (let i = 0; i < tamanho; i++) {
      const t = i / tamanho
      fase += 2 * Math.PI * (nota.de + (nota.ate - nota.de) * t) / taxa
      semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0
      filtro += nota.brilho * (semente / 2147483648 - 1 - filtro)
      const corpo = 0.72 * Math.sin(fase) + 0.28 * nota.brilho * Math.sin(2.76 * fase)
      const envelope = Math.min(1, i / (0.003 * taxa)) * (1 - t) ** 3
      canal[inicio + i] += envelope * ((1 - nota.ruido) * corpo + nota.ruido * filtro)
    }
  }
  return buffer
}
