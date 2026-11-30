import { acquireReflectionMap, radianceRange } from './lotReflectionMap.js'

const finishes = new Set(['wood', 'enamel', 'ceramic', 'metal', 'glass', 'glassTinted', 'Lote/metal', 'Lote/vidro'])

// The hemisphere already supplies the diffuse sky and ground. Keep Three's
// roughness-filtered specular, Fresnel and occlusion, without adding a second
// diffuse irradiance term from the studio.
const specularEnvironment = `
  #define getIBLIrradiance(normal) vec3(0.0)
  #include <lights_fragment_maps>
  #undef getIBLIrradiance
`

export function createLotReflections(scene) {
  const bound = new Map(), groups = new Set()
  let probe, strength = 0
  function apply(node) {
    const mat = node.material
    if (!mat?.isMeshStandardMaterial || !finishes.has(mat.name) || mat.envMap || bound.has(mat)) return
    probe ??= acquireReflectionMap()
    const compile = mat.onBeforeCompile, cacheKey = mat.customProgramCacheKey, previousIntensity = mat.envMapIntensity
    const key = cacheKey.call(mat) + '/lot-specular-v1'
    mat.envMap = probe.texture
    mat.envMapIntensity = strength
    mat.customProgramCacheKey = () => key
    mat.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer)
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', specularEnvironment)
    }
    function release() {
      mat.envMap = null
      mat.envMapIntensity = previousIntensity
      mat.onBeforeCompile = compile
      mat.customProgramCacheKey = cacheKey
      mat.removeEventListener('dispose', release)
      mat.needsUpdate = true
      bound.delete(mat)
    }
    mat.addEventListener('dispose', release)
    mat.needsUpdate = true
    bound.set(mat, release)
  }

  // lotWorld installs loaded GLBs and shells into scene-level groups. Bind
  // on insertion so movement and camera changes have no discovery cost.
  const added = ({child}) => child.traverse(apply)
  function watch({child}) {
    added({child})
    if (child.isGroup) {
      groups.add(child)
      child.addEventListener('childadded', added)
    }
  }
  function unwatch({child}) {
    if (groups.delete(child)) child.removeEventListener('childadded', added)
  }
  for (const child of scene.children) watch({child})
  scene.addEventListener('childadded', watch)
  scene.addEventListener('childremoved', unwatch)
  return {
    setPeriod(key) {
      strength = radianceRange * (key === 'noite' ? .16 : key === 'manha' ? .82 : .95)
      for (const mat of bound.keys()) mat.envMapIntensity = strength
    },
    dispose() {
      scene.removeEventListener('childadded', watch)
      scene.removeEventListener('childremoved', unwatch)
      for (const child of groups) unwatch({child})
      for (const release of bound.values()) release()
      probe?.dispose()
    },
  }
}
