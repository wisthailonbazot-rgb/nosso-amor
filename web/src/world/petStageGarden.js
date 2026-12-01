import * as THREE from 'three'
import { canopyMap, clearing, GROUND, seededRandom, tintTerrain } from './petStageTextures'
import soilUrl from './petStageAssets/petStageSoil.webp'
import soilNormalUrl from './petStageAssets/petStageSoilNormal.webp'
import stoneUrl from './petStageAssets/petStageLichen.webp'
import stoneNormalUrl from './petStageAssets/petStageLichenNormal.webp'
import woodUrl from './petStageAssets/petStageWood.webp'

const TAU = Math.PI * 2

// Uma folha dobrada ao longo da nervura, com ponta curvada para fora.
function bladeGeometry() {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0,0,0, -0.35,0.32,0.09, 0,0.36,0.19, 0.35,0.32,0.09,
    -0.44,0.66,0.28, 0,0.69,0.36, 0.44,0.66,0.28, 0,1,0.59,
  ],3))
  g.setIndex([0,2,1,0,3,2,1,2,4,2,5,4,2,3,6,2,6,5,4,5,7,5,6,7])
  g.computeVertexNormals()
  return g
}

export function makeGarden(scene, renderer, refresh) {
  const root = new THREE.Group()
  scene.add(root)
  const random = seededRandom(9092)
  const between = (a,b) => a + random() * (b-a)
  const pick = list => list[Math.floor(random() * list.length)]
  // Local adaptations of Poly Haven's Forest Floor, Mossy Rock and Wood Planks Grey (CC0).
  const loader=new THREE.TextureLoader()
  const maps=[]
  function scan(url,normal=false,repeatX=1,repeatY=1) {
    const map=loader.load(url,refresh)
    map.colorSpace=normal ? THREE.NoColorSpace : THREE.SRGBColorSpace
    map.wrapS=map.wrapT=THREE.RepeatWrapping
    map.repeat.set(repeatX,repeatY)
    map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy())
    maps.push(map)
    return map
  }
  const wood=scan(woodUrl)
  const groundMaterial = new THREE.MeshStandardMaterial({
    map: scan(soilUrl,false,14,14), normalMap:scan(soilNormalUrl,true,14,14),
    normalScale:new THREE.Vector2(0.65,0.65), roughness: 1, transparent: true, vertexColors:true,
  })
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND.width, GROUND.depth,100,80), groundMaterial)
  tintTerrain(ground.geometry)
  ground.rotation.x = -Math.PI / 2
  ground.position.z = GROUND.z
  ground.receiveShadow = true
  root.add(ground)

  const geometry = {
    rock: new THREE.DodecahedronGeometry(0.5,0),
    stone: new THREE.IcosahedronGeometry(0.5,2),
    spray: new THREE.PlaneGeometry(1,1),
    leaf: bladeGeometry(),
    // Essas pétalas têm poucos pixels de espessura mesmo na câmera próxima.
    petal: new THREE.SphereGeometry(0.5,6,2),
    post: new THREE.CylinderGeometry(0.42,0.52,1,8),
    plank: new THREE.BoxGeometry(1,1,1),
    stem: new THREE.CylinderGeometry(0.36,0.5,1,5),
    clay: new THREE.CylinderGeometry(0.5,0.38,1,22),
    disk: new THREE.CylinderGeometry(0.5,0.5,1,24),
    rim: new THREE.TorusGeometry(0.46,0.045,6,32),
  }
  const matte = new THREE.MeshStandardMaterial({roughness: 0.91})
  const granite = new THREE.MeshStandardMaterial({map:scan(stoneUrl),normalMap:scan(stoneNormalUrl,true),
    normalScale:new THREE.Vector2(0.45,0.45),roughness:0.94})
  const frond=canopyMap()
  const foliage=new THREE.MeshStandardMaterial({map:frond,alphaTest:0.38,side:THREE.DoubleSide,roughness:0.9})
  const timber = new THREE.MeshStandardMaterial({map: wood, roughness: 0.94})
  const leaves = new THREE.MeshStandardMaterial({side: THREE.DoubleSide, roughness: 0.84})
  const metal = new THREE.MeshStandardMaterial({metalness: 0.32, roughness: 0.53})
  const batches = new Map()
  const transform = new THREE.Object3D()
  function add(shape, x,y,z, w,h,d, color, rx=0,ry=0,rz=0, material=matte) {
    transform.position.set(x,y,z)
    transform.scale.set(w,h,d)
    transform.rotation.set(rx,ry,rz,'YXZ')
    transform.updateMatrix()
    // A câmera vê apenas uma parte dos canteiros. Separar a vegetação por
    // trecho permite ao Three descartar trechos inteiros ao girar a vista.
    const patch = shape === 'leaf' || shape === 'petal' || shape === 'spray'
      ? `:${Math.floor(x / 6)}:${Math.floor(z / 6)}` : ''
    const key = shape + material.id + patch
    if (!batches.has(key)) batches.set(key, {shape, material, list: []})
    batches.get(key).list.push([transform.matrix.clone(),color])
  }
  const beamAxis = new THREE.Vector3(0,1,0)
  function beam(a,b,width,depth,color,shape='plank',material=timber) {
    const direction = new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
    const length = direction.length()
    const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion()
      .setFromUnitVectors(beamAxis,direction.normalize()),'YXZ')
    add(shape,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,
      width,length,depth,color,rotation.x,rotation.y,rotation.z,material)
  }

  const greens = ['#52613a','#738043','#909a54','#a8a561','#656e3e']
  function tuft(x,y,z,height,count=8,broad=false) {
    for (let j=0;j<count;j++) {
      const h = height * between(0.55,1.18)
      add('leaf',x+between(-0.045,0.045),y,z+between(-0.045,0.045),
        h * (broad ? 0.43 : between(0.07,0.17)),h,h*between(0.65,1.4),
        pick(greens),between(-0.12,0.52),j*2.4+random(),0,leaves)
    }
  }
  for (let i=0;i<2100;i++) {
    const x=between(-8,8), z=between(-8,8), edge=clearing(x,z)
    if (Math.hypot(x,z)>8.8 || edge < -0.3 || (edge < 0.25 && random() < 0.76)) continue
    const h=between(0.06,0.23) * (1+Math.min(0.7,edge*0.32))
    tuft(x,0,z,h,5)
  }

  function bloom(x,y,z,h,type) {
    const tilt = between(-0.21,0.21)
    const tip = x + h * tilt
    beam([x,y,z],[tip,y+h,z],0.014,0.015,'#596741','stem',matte)
    for(let j=0;j<2;j++) add('leaf',x+h*tilt*(0.33+j*0.23),y+h*(0.33+j*0.23),z,
      0.045,0.13,0.17,'#78814b',0.1,j*2.8+0.8,0,leaves)
    if(type === 'lavender') {
      for(let j=0;j<5;j++) {
        const size = 0.055-j*0.006
        add('petal',tip+j*0.003,y+h+j*0.027,z,size,0.052,size,
          pick(['#816b93','#997eaa','#b09bbb','#715e88']),0,j,0)
      }
      return
    }
    const petals = type==='poppy' ? 5 : 8
    const shade = type==='poppy' ? pick(['#c26742','#e28b52','#df7044']) : pick(['#fff1ca','#e9deac','#fff8d9'])
    for(let j=0;j<petals;j++) {
      const a=j*TAU/petals
      add('petal',tip+Math.sin(a)*0.035,y+h+0.013,z+Math.cos(a)*0.035,
        type==='poppy' ? 0.075 : 0.032,0.028,0.085,shade,-0.45,a,0)
    }
    add('petal',tip,y+h+0.026,z,0.045,0.032,0.045,type==='poppy'?'#5c4731':'#d6a442')
  }

  // Cada maciço se organiza em torno de um centro, com bordas irregulares.
  const beds = [[-1.85,0.5,0.64,'daisy'],[1.92,0.48,0.5,'poppy'],
    [-2.15,-2.4,0.65,'lavender'],[1.28,-2.32,0.64,'daisy'],
    [-3.6,1.5,0.7,'poppy'],[3.6,-0.7,1.0,'lavender'],[-0.85,-4.1,0.58,'poppy'],[1.0,4.5,.75,'lavender'],[-2.8,5.6,.9,'daisy']]
  for (const [x,z,r,type] of beds) {
    for(let j=0;j<24;j++) {
      const a=random()*TAU, d=r*Math.sqrt(random())
      const px=x+d*Math.cos(a), pz=z+d*Math.sin(a)*0.65
      tuft(px,0,pz,between(0.14,0.26),5)
      bloom(px,0,pz,between(0.21,0.47),type)
    }
  }

  const stoneShades = ['#dedacd','#f6e9d5','#d6d7be','#eae2d2','#d0c9ba']
  // Pedras de passagem embutidas no caminho que chega à porteira.
  for(let i=0;i<16;i++) {
    const z=-1.35-i*0.44, x=0.36*Math.sin(z*0.94)-0.13*z
    add('stone',x+between(-0.22,0.22),0.012,z,between(0.54,0.86),0.12,between(0.34,0.51),
      pick(stoneShades),0,random(),0,granite)
  }
  for(let j=0;j<560;j++) {
    const x=between(-5,5),z=between(-4.9,3.1), h=between(0.018,0.082)
    if (clearing(x,z)<-0.2 && h>0.038) continue
    add('rock',x,h*0.14,z,h*1.6,h*0.78,h,pick(stoneShades),0,random()*TAU,0,granite)
  }
  // Mureta de pedra seca, com juntas desencontradas e musgo no topo.
  for(let row=0;row<3;row++) for(let i=0;i<29;i++) {
    const x=-8.7+i*0.62+row%2*0.29, z=-7.65-0.20*Math.cos(x)
    if(x>-0.5 && x<1.6) continue
    add('stone',x,0.13+row*0.21,z,between(0.69,0.88),between(0.29,0.37),between(0.46,0.59),
      pick(stoneShades),between(-0.1,0.1),between(-0.30,0.30),between(-0.10,0.10),granite)
    if(row===2 && i%3!==0) tuft(x,0.63,z,0.17,6,true)
  }

  const fenceZ = x => -8.15+0.20*Math.sin(x*0.56)
  for(let i=-6;i<=5;i++) {
    const x=1.08+i*1.78,z=fenceZ(x), xx=x+1.78, zz=fenceZ(xx)
    const top=between(0.99,1.16)
    beam([x,0,z],[x+0.03,top,z],0.15,0.16,'#96816b','post')
    if(i===5) continue
    const gate=i===-1
    for(const h of (gate?[0.21,0.52,0.84]:[0.43,0.76])) {
      beam([x,h,z],[xx,h+0.025,zz],gate?0.095:0.082,0.075,gate?'#baa384':'#a38f72')
    }
    if(gate) {
      beam([x+0.04,0.22,z+0.05],[xx-0.06,0.84,zz+0.05],0.09,0.073,'#958066')
      for(const h of [0.34,0.78]) add('plank',x+0.1,h,z+0.093,0.19,0.041,0.026,'#514f45',0,0,0,metal)
    }
  }

  function flowerPot(x,z,h,r) {
    add('clay',x,h*0.46,z,r*2,h*0.92,r*2,'#af694e')
    add('disk',x,h*0.91,z,r*2.09,h*0.14,r*2.09,'#c98060')
    add('disk',x,h*0.984,z,r*1.82,0.014,r*1.82,'#594737')
    for(let i=0;i<14;i++) {
      const a=random()*TAU,d=r*0.74*Math.sqrt(random())
      const px=x+Math.cos(a)*d,pz=z+Math.sin(a)*d
      tuft(px,h*0.98,pz,h*0.6,4)
      bloom(px,h,pz,h*between(0.5,1.2),'lavender')
    }
  }
  flowerPot(-1.58,-1.48,0.55,0.28)
  flowerPot(-2.06,-1.20,0.36,0.20)

  // Trevos baixos no primeiro plano dão escala às patas mesmo no corte vertical.
  for(const [x,z] of [[-0.92,1.58],[0.97,1.32],[-1.38,0.92],[1.53,1.82]]) {
    for(let i=0;i<19;i++) {
      const a=random()*TAU, r=between(0.03,0.30)
      const px=x+r*Math.sin(a), pz=z+r*Math.cos(a)*0.66, h=between(0.04,0.095)
      beam([px,0,pz],[px+0.025,h,pz],0.008,0.008,'#57653a','stem',matte)
      for(let l=0;l<3;l++) {
        const yaw=a+l*TAU/3
        add('petal',px+0.025+0.021*Math.sin(yaw),h,pz+0.021*Math.cos(yaw),
          0.047,0.012,0.063,pick(['#84914f','#77884c','#a7a46c']),-0.25,yaw,0)
      }
      if(i%7===0) tuft(px,0,pz,0.12,5)
    }
  }

  // Regador de zinco com alça, bico cônico e crivo perfurado.
  const canX=2.12, canZ=-1.56
  add('clay',canX,0.23,canZ,0.57,0.46,0.45,'#718c82',0,0,0,metal)
  add('disk',canX,0.46,canZ,0.55,0.035,0.43,'#aec0a5',0,0,0,metal)
  add('disk',canX-0.07,0.48,canZ,0.23,0.016,0.24,'#3d554e')
  add('rim',canX+0.26,0.39,canZ,0.34,0.53,0.38,'#7d9288',0,0,-0.21,metal)
  beam([canX-0.20,0.14,canZ],[canX-0.52,0.49,canZ+0.025],0.10,0.10,'#81988e','post',metal)
  add('stone',canX-0.54,0.51,canZ+0.035,0.18,0.085,0.16,'#b0ac8b',0,0,0.74,metal)

  // Troncos e ramos nas bordas emolduram o horizonte. A folhagem tem silhueta aberta.
  for(const [x,z,h] of [[-5.8,-7.2,3.25],[4.8,-8,3.0],[-8.4,2.6,3.7],
    [8.7,1.6,3.6],[-4.8,8.6,3.3],[5.4,8.1,3.6]]) {
    beam([x,0,z],[x-0.1,h*0.76,z],0.30,0.27,'#82735b','post')
    for(let i=0;i<14;i++) {
      const a=i*2.39, radius=between(0.45,1.35)
      const bx=x+Math.cos(a)*radius, bz=z+Math.sin(a)*radius, by=h*between(0.7,1.03)
      beam([x-0.06,h*(0.4+0.32*random()),z],[bx,by,bz],0.082,0.073,'#bdad8b','post')
      for(let j=0;j<16;j++) {
        const lx=bx+between(-0.45,0.45), ly=by+between(-0.18,0.34), lz=bz+between(-0.44,0.44)
        const s=between(0.53,0.97)
        if(j%4===0) beam([bx,by,bz],[lx,ly,lz],0.026,0.024,'#9c8e73','stem',matte)
        add('spray',lx,ly,lz,s,s,1,pick(['#fff6d4','#e5ebca','#e7dbb9','#cedcba']),
          between(-0.85,0.85),random()*TAU,between(-1.2,1.2),foliage)
      }
    }
  }

  const tint=new THREE.Color()
  for(const {shape,material,list} of batches.values()) {
    const mesh=new THREE.InstancedMesh(geometry[shape],material,list.length)
    list.forEach(([matrix,color],index)=>{
      mesh.setMatrixAt(index,matrix)
      mesh.setColorAt(index,tint.set(color))
    })
    // O animal, árvores e objetos projetam sombra. A vegetação rasteira
    // continua recebendo essa sombra sem repetir suas milhares de faces.
    mesh.castShadow = !['stem','petal','leaf','rock'].includes(shape)
    mesh.receiveShadow = true
    root.add(mesh)
  }
  return () => {
    root.traverse(obj=>{ if(obj.isInstancedMesh) obj.dispose() })
    root.removeFromParent()
    Object.values(geometry).forEach(g=>g.dispose())
    ground.geometry.dispose()
    for(const resource of [matte,timber,leaves,metal,granite,foliage,frond,groundMaterial,...maps]) resource.dispose()
  }
}
