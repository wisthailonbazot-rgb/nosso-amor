export const FLOOR_MATERIALS = {
  saibro:   { label: 'Saibro',       base: '#ba7854', accent: '#865238', pattern: 'earth' },
  seixo:    { label: 'Seixo rolado', base: '#b6aba0', accent: '#766d62', pattern: 'pebbles' },
  ladrilho: { label: 'Ladrilho',     base: '#dfd4ae', accent: '#45716c', pattern: 'encaustic' },
  padrao:   { label: 'Original',     base: '#ba8b61', accent: '#896040', pattern: 'planks' },
  madeira:  { label: 'Carvalho',     base: '#9f714d', accent: '#67432e', pattern: 'planks' },
  ceramica: { label: 'Cerâmica',     base: '#e0c7ab', accent: '#a88b74', pattern: 'square' },
  carpete:  { label: 'Carpete',      base: '#9b7f88', accent: '#715b68', pattern: 'woven' },
  grama:    { label: 'Grama',        base: '#869862', accent: '#556f43', pattern: 'grass' },
  pedra:    { label: 'Pedra',        base: '#a2a5a0', accent: '#767e79', pattern: 'ashlar' },
}

export const WALL_MATERIALS = {
  padrao: { label: 'Areia', base: '#e8dccd' },
  rosa: { label: 'Rosa', base: '#e9b9bd' },
  azul: { label: 'Azul', base: '#b6ccda' },
  verde: { label: 'Verde', base: '#b6c6a3' },
}

export function sampleFinish(code, room) {
  if (code !== 'padrao') return code
  if (room.outdoor) return 'grama'
  if (room.code === 'cozinha') return 'ceramica'
  if (room.code === 'varanda') return 'barro'
  return 'madeira'
}
