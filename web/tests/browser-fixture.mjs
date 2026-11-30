import {build} from 'esbuild'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

// Mantém os imports de CSS, as imagens referenciadas e import.meta.url reais.
// Serve os arquivos em memória pelo nome que o próprio esbuild emitiu.
export async function browserFixture(entry) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const outdir = path.join(root,'fixture-output')
  const result = await build({
    ...entry, absWorkingDir:root, outdir, entryNames:'fixture', assetNames:'assets/[name]-[hash]',
    bundle:true, write:false, format:'esm', jsx:'automatic', loader:{'.webp':'file'},
    define:{'import.meta.env.VITE_API_URL':'""','process.env.NODE_ENV':'"production"'},
  })
  const mime = {'.js':'text/javascript','.css':'text/css','.webp':'image/webp'}
  return new Map(result.outputFiles.map(file => [
    '/' + path.relative(outdir,file.path).split(path.sep).join('/'),
    {contentType:mime[path.extname(file.path)],body:Buffer.from(file.contents)},
  ]))
}
