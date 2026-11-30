import * as THREE from 'three'

const COLORS = { clay: '#bf7755', cream: '#efe1b7', dark: '#514833', mint: '#729c86', rose: '#bd6265' }

// Os objetos usam a mesma unidade local do esqueleto. +Z aponta para o focinho.
export function makeStageProp(code) {
  const root = new THREE.Group()
  const geometry = {
    ball: new THREE.SphereGeometry(0.5,16,12), box: new THREE.BoxGeometry(1,1,1),
    pot: new THREE.CylinderGeometry(0.50,0.35,1,24),
    disk: new THREE.CylinderGeometry(0.5,0.5,1,24),
    ring: new THREE.TorusGeometry(0.44,0.06,8,32),
  }
  const materials = new Map()
  function part(shape,color,x,y,z,w,h,d,rz=0) {
    if (!materials.has(color)) materials.set(color,new THREE.MeshStandardMaterial({
      color, roughness: color==='#c1e6db' ? 0.18 : 0.72,
    }))
    const mesh = new THREE.Mesh(geometry[shape],materials.get(color))
    mesh.position.set(x,y,z)
    mesh.scale.set(w,h,d)
    mesh.rotation.z = rz
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
    return mesh
  }
  const oval = (color,x,y,z,w,h,d) => part('ball',color,x,y,z,w,h,d)
  const disk = (color,x,y,z,w,h,d) => part('disk',color,x,y,z,w,h,d)
  const box = (color,x,y,z,w,h,d) => part('box',color,x,y,z,w,h,d)
  const hoop = (color,x,y,z,size) => {
    const m = part('ring',color,x,y,z,size,size,size)
    m.rotation.x = -Math.PI/2
    return m
  }
  const contents=[]
  let flying
  switch(code) {
    case 'pet_racao':
      part('pot',COLORS.clay,0,0.055,0,0.37,0.11,0.31)
      disk(COLORS.dark,0,0.112,0,0.32,0.011,0.275)
      hoop(COLORS.cream,0,0.112,0,0.33).scale.y *= 0.87
      for(let i=0;i<18;i++) {
        const r=0.11*Math.sqrt(i/18)
        contents.push(oval(i%2?'#965a35':'#b17b44',r*Math.cos(i*2.4),0.128+0.015*(1-i/18),
          r*Math.sin(i*2.4),0.043,0.035,0.042))
      }
      break
    case 'pet_sushi':
      box('#956b43',0,0.018,0,0.41,0.036,0.21)
      for(const x of [-0.095,0.095]) {
        contents.push(oval('#f6ead2',x,0.084,0,0.14,0.11,0.16))
        contents.push(oval('#dd8265',x,0.126,0,0.15,0.048,0.17))
        contents.push(box('#454b3d',x,0.098,0,0.038,0.091,0.15))
      }
      break
    case 'pet_bolo':
      disk(COLORS.cream,0,0.013,0,0.34,0.025,0.34)
      for(const [y,h,tint] of [[0.062,0.075,'#cd9d68'],[0.110,0.026,COLORS.rose],[0.147,0.05,'#d3ad80'],[0.18,0.022,'#f3d8c3']])
        disk(tint,0,y,0,0.24,h,0.24)
      disk(COLORS.mint,0,0.23,0,0.022,0.08,0.022)
      oval('#f2ae43',0,0.286,0,0.031,0.041,0.031)
      break
    case 'pet_petisco':
      disk('#d1995b',0,0.035,0,0.23,0.07,0.19)
      for(let j=0;j<5;j++) oval('#946541',0.061*Math.cos(j*2),0.07,0.055*Math.sin(j*2),0.025,0.009,0.028)
      break
    case 'pet_ossinho':
      oval(COLORS.cream,0,0.061,0,0.26,0.065,0.07)
      for(const x of [-0.12,0.12]) for(const z of [-0.027,0.027]) oval('#e8dec6',x,0.06,z,0.097,0.105,0.081)
      break
    case 'pet_bolinha':
      flying = oval('#c86e54',0,0.13,0,0.245,0.245,0.245)
      for(const y of [-0.034,0.034]) {
        const stripe = hoop('#f4d898',0,0.13+y,0,0.243)
        flying.attach(stripe)
      }
      break
    case 'pet_varinha':
      part('disk','#a57a4e',0.09,0.37,0,0.018,0.62,0.018,-0.53)
      part('disk','#806448',-0.096,0.47,0,0.008,0.31,0.008,-0.2)
      flying=oval('#c36b57',-0.12,0.31,0,0.088,0.17,0.052)
      break
    case 'pet_almofada':
      oval('#a57862',0,0.072,0,0.65,0.15,0.49)
      oval('#c29a79',0,0.112,0,0.61,0.11,0.45)
      break
    case 'pet_banho_kit':
      part('pot','#90a99b',0,0.06,0,0.36,0.12,0.27)
      disk('#a4cebc',0,0.121,0,0.32,0.015,0.23)
      box('#779f91',0.23,0.093,0,0.10,0.18,0.086)
      disk('#c1b799',0.23,0.204,0,0.061,0.044,0.059)
      for(let i=0;i<10;i++)
        contents.push(oval('#c1e6db',0.1*Math.sin(i*2.4),0.14+i*0.01,0.055*Math.cos(i*2.4),0.063,0.063,0.063))
      break
    case 'escovar': {
      // Mesmos shaders das instâncias do jardim, inclusive ao desenhar as sombras.
      const material=new THREE.MeshStandardMaterial({roughness:0.72})
      materials.set('escova',material)
      const handle=new THREE.InstancedMesh(geometry.ball,material,4)
      const bristles=new THREE.InstancedMesh(geometry.disk,material,16)
      const transform=new THREE.Object3D(),tint=new THREE.Color()
      function piece(mesh,index,color,x,y,z,w,h,d) {
        transform.position.set(x,y,z)
        transform.scale.set(w,h,d)
        transform.updateMatrix()
        mesh.setMatrixAt(index,transform.matrix)
        mesh.setColorAt(index,tint.set(color))
      }
      piece(handle,0,'#cf9f65',0,0.40,0,0.175,0.058,0.17)
      piece(handle,1,'#85a895',0,0.427,0,0.145,0.027,0.14)
      piece(handle,2,'#cda675',0.14,0.406,-0.025,0.25,0.037,0.053)
      piece(handle,3,'#8aa897',0.235,0.407,-0.027,0.077,0.041,0.059)
      for(let i=0;i<16;i++) piece(bristles,i,'#e9d2a1',(i%4-1.5)*0.032,0.365,(Math.floor(i/4)-1.5)*0.032,0.015,0.05,0.015)
      for(const mesh of [handle,bristles]) {
        mesh.castShadow=mesh.receiveShadow=true
        root.add(mesh)
      }
      break
    }
  }
  const restY = flying?.position.y
  return {
    root,
    animate(t,reduced,dimensions) {
      const wave=reduced ? 0 : Math.sin(t*6)
      const z=dimensions.front
      root.position.set(0.13,0.012,z+0.04)
      switch(code) {
        case 'pet_almofada':
          root.position.set(0,0.004,0)
          break
        case 'escovar':
          root.position.set(0.105,dimensions.height*0.75-0.36,0.025+wave*0.095)
          root.rotation.z=-0.12+wave*0.08
          break
        case 'pet_bolinha':
          flying.position.y=restY+(reduced?0:Math.abs(Math.sin(t*6.5))*Math.max(0,0.22-t*0.085))
          flying.rotation.z=reduced?0:-t*3.5
          break
        case 'pet_varinha':
          root.position.x=0.25
          root.rotation.z=wave*0.15
          break
        case 'pet_ossinho':
          root.rotation.y=wave*0.17
          break
        case 'pet_banho_kit':
          contents.forEach((bubble,i)=>{bubble.position.y=0.14+(reduced?0.03:(t*0.23+i/10)%0.33)})
          break
        case 'pet_racao':
          contents.forEach((piece,i)=>{piece.visible=i>=Math.min(14,Math.floor(t*5))})
          break
        case 'pet_sushi':
          contents.forEach((piece,i)=>{piece.visible=i<3 || t<1.4})
          break
      }
    },
    dispose() {
      root.removeFromParent()
      for(const mesh of root.children) if(mesh.isInstancedMesh) mesh.dispose()
      Object.values(geometry).forEach(g=>g.dispose())
      materials.forEach(m=>m.dispose())
    },
  }
}
