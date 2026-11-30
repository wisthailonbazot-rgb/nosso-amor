import * as THREE from 'three'

const smooth=(lo,hi,x)=>THREE.MathUtils.smoothstep(x,lo,hi)

// Upper/lower lid height, canthal tilt, limbus, pupil radii and iris pigment.
export const eyeShape={
  gato:[.53,.40,.10,.79,.125,.51,[137,148,87]],
  cachorro:[.49,.39,.085,.79,.33,.36,[146,108,68]],
  coelho:[.67,.55,.065,.79,.46,.48,[133,99,79]],
  capivara:[.47,.37,.06,.72,.37,.40,[148,107,76]],
  passaro:[.73,.65,.035,.87,.51,.54,[131,105,63]],
  dragao:[.51,.41,.14,.76,.10,.54,[206,153,61]],
}

export function irisTexture(species) {
  const [,,,iris,pw,ph,hue]=eyeShape[species]
  const size=128,data=new Uint8Array(size*size*4)
  for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
    const x=(i/(size-1)-.5)*2.2,y=(j/(size-1)-.5)*2.2
    const r=Math.hypot(x,y),angle=Math.atan2(y,x)
    const pupil=Math.hypot(x/pw,y/ph)
    const radius=r/iris
    // Wisps branch towards the collarette. Vary wavelength, phase and local
    // contrast so small pupils retain a visible iris at sprite resolution.
    const phase=angle+.031*Math.sin(angle*7+radius*5)+.019*Math.sin(angle*3-radius*9)
    const strands=.082*Math.sin(phase*59+radius*7)*Math.cos(angle*11-radius*4)
      +.047*Math.cos(phase*97-radius*13)+.034*Math.sin(angle*23+Math.sin(radius*9))
    const collarette=Math.exp(-(((pupil-1.44-.16*Math.sin(angle*13))/.27)**2))
    const light=(.86+.14*Math.sin(radius*Math.PI)+strands+.06*Math.sin(angle*4+.6)+.10*collarette)
      *(1-.27*smooth(.72,1,radius))*(1-.21*smooth(.04,.61,y))
    const limbus=smooth(.88,1.03,radius), corner=smooth(1.00,1.29,radius)
    for(let k=0;k<3;k++){
      const stroma=hue[k]*light+collarette*[10,0,-9][k]
      const edge=[55,45,33][k], sclera=[127,99,79][k]
      let value=THREE.MathUtils.lerp(stroma,THREE.MathUtils.lerp(edge,sclera,corner),limbus)
      value=THREE.MathUtils.lerp([16,16,17][k],value,smooth(.93,1.07,pupil))
      data[(j*size+i)*4+k]=i<3&&j<3?255:Math.round(value)
    }
    data[(j*size+i)*4+3]=255
  }
  const map=new THREE.DataTexture(data,size,size)
  map.colorSpace=THREE.SRGBColorSpace
  map.magFilter=THREE.LinearFilter
  map.minFilter=THREE.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// The cornea and nose already share a glossy draw. Only the iris chart samples
// this world-fixed patch of open sky. The white atlas corner is bare keratin.
export function cornealLight(material,gaze) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.petGaze={value:gaze}
    shader.fragmentShader='uniform vec2 petGaze;\n'+shader.fragmentShader
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      float irisSurface=step(.026,vMapUv.x)*step(.06,vMapUv.y);
      vec2 eyeUv=clamp(vMapUv-petGaze,.020,.98);
      diffuseColor*=texture2D(map,mix(vMapUv,eyeUv,irisSurface));
    `).replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      roughnessFactor=mix(roughnessFactor,.185,irisSurface);
    `).replace('#include <opaque_fragment>',`
      if(irisSurface>.5){
        vec3 reflected=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        float sky=dot(reflected,normalize(vec3(.28,.80,.54)));
        float skyWindow=smoothstep(.9974,.9996,sky);
        outgoingLight+=vec3(.78,.88,1.)*(.44*skyWindow+.23*smoothstep(.9991,.99986,sky));
      }
      #include <opaque_fragment>
    `)
  }
}
