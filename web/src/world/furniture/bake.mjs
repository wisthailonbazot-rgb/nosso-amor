// node src/world/furniture/bake.mjs "path/to/extracted/Furniture Kit"
// Generated GLBs are committed assets. No converter runs in the browser.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { FURNITURE_SIZES } from '../../render/furnitureSizes.js'
import { Model } from './modeling.mjs'
import { interiors } from './interior.mjs'
import { embedSurfaces } from './surfaceMaps.mjs'
import { gardens } from './garden.mjs'

if (!process.argv[2]) throw new Error('Informe a pasta extraída do Furniture Kit da Kenney.')
const source = resolve(process.argv[2])
const output = fileURLToPath(new URL('../../../public/modelos/moveis/',import.meta.url))
const library = {...interiors,...gardens}
const cache = new Map()
const loader = new GLTFLoader()
if (typeof FileReader === 'undefined') {
  globalThis.FileReader = class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer()
      this.onloadend?.()
    }
  }
}
async function original(name) {
  if (cache.has(name)) return cache.get(name)
  const bytes = await readFile(join(source,'Models','GLTF format',name+'.glb'))
  const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'')
  cache.set(name,gltf.scene)
  return gltf.scene
}
await mkdir(output,{recursive:true})
const inventory=[]
for (const shape of Object.keys(FURNITURE_SIZES)) {
  const model = new Model()
  const asset = async (name,...placement) => model.import(name,await original(name),...placement)
  await library[shape](model,asset)
  const { group, depth, armrestCap } = model.build(shape)
  const sources = [...model.sources]
  const exporter = new GLTFExporter()
  exporter.register(writer=>({beforeParse(){
    writer.json.asset.extras = {shape, depth, kenney:sources, armrestCap}
    if (sources.length) writer.json.asset.copyright = 'Kenney Furniture Kit 2.0 (CC0 1.0)'
  }}))
  const glb = await exporter.parseAsync(group,{binary:true})
  await writeFile(join(output,shape+'.glb'),embedSurfaces(glb))
  inventory.push('| `'+shape+'` | '+FURNITURE_SIZES[shape].join(' × ')+' | '+(sources.join(', ')||'Modelagem própria')+' |')
}
await copyFile(join(source,'License.txt'),join(output,'Kenney-License.txt'))
await writeFile(join(output,'RECURSOS.md'),[
  '# Móveis da casa', '',
  'Cada shape tem um GLB autocontido. As malhas importadas vêm do Furniture Kit 2.0 de Kenney, distribuído sob CC0. A conversão aplica os transformadores dos nós originais, interpreta a paleta sRGB original do kit em cores de vértice lineares e agrupa as superfícies por acabamento PBR. A trama e as costuras dos estofados têm mapas de normais próprios. A madeira usa um recorte de uma única tábua do scan Wood Floor de Dimitrios Savva (Poly Haven, CC0), preparado a partir do material carvalho do lote. Os mapas de cor e relevo estão embutidos nos GLBs. A licença original do kit acompanha os modelos.',
  '', '| Shape | Células no dir 0 | Modelos Kenney utilizados |','|---|---|---|',...inventory,'',
].join('\n'))
console.log(inventory.length+' móveis exportados com '+cache.size+' modelos originais Kenney.')
