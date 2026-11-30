import { OrthographicCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'

const ELEVATION=37*Math.PI/180
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
const floorPlane=new Plane(new Vector3(0,1,0),0)

/** Camera target and view width are expressed in the same units as the saved floor. */
export function createLotCamera() {
  const camera=new OrthographicCamera(-5,5,5,-5,.1,150)
  const ray=new Raycaster(), ndc=new Vector2(), hit=new Vector3()
  const at=new Vector3(),offset=new Vector3()
  let width=1,height=1,view=15,angle=Math.PI/4,pitch=ELEVATION
  let bounds={cols:32,rows:32},frameBounds=null

  function apply() {
    camera.left=-view/2;camera.right=view/2
    camera.top=view*height/width/2;camera.bottom=-camera.top
    offset.set(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(65)
    camera.position.copy(at).add(offset)
    camera.lookAt(at)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function fitFrame() {
    if (!frameBounds) return
    const {x,z,w,d,tall,margin}=frameBounds
    const projectedWidth=Math.abs(Math.cos(angle))*w+Math.abs(Math.sin(angle))*d
    const projectedHeight=(Math.abs(Math.sin(angle))*w+Math.abs(Math.cos(angle))*d)*Math.sin(pitch)+tall*Math.cos(pitch)
    view=Math.max(projectedWidth,projectedHeight*width/height)*margin
    at.set(x+w/2,tall*.33,z+d/2)
  }
  function resize(w,h) {
    width=Math.max(1,w);height=Math.max(1,h)
    fitFrame();apply()
  }
  function frame(room,plan) {
    bounds={cols:plan.cols,rows:plan.rows}
    frameBounds=room ? {x:room.x,z:room.y,w:room.w,d:room.h,tall:room.outdoor ? .6 : 2.1,margin:1.13}
      : {x:0,z:0,w:plan.cols,d:plan.rows,tall:2.5,margin:1.04}
    fitFrame();apply()
  }
  function rotate(step) {
    angle+=step*Math.PI/2
    fitFrame();apply()
    return quadrant()
  }
  function quadrant() {
    return ((Math.floor(angle/(Math.PI/2))%4)+4)%4
  }
  function orbit(dx,dy) {
    frameBounds=null
    angle-=dx*.012
    pitch=clamp(pitch+dy*.008,.28,1.28)
    apply()
    return quadrant()
  }
  function pointOnFloor(x,y) {
    ndc.set(x/width*2-1,1-y/height*2)
    ray.setFromCamera(ndc,camera)
    if(!ray.ray.intersectPlane(floorPlane,hit)) return null
    return {x:hit.x,z:hit.z}
  }
  function pan(from,to) {
    if(!from || !to) return
    frameBounds=null
    at.x=clamp(at.x+from.x-to.x,-3,bounds.cols+3)
    at.z=clamp(at.z+from.z-to.z,-3,bounds.rows+3)
    apply()
  }
  function zoom(factor,screenX=width/2,screenY=height/2) {
    const before=pointOnFloor(screenX,screenY)
    frameBounds=null
    view=clamp(view/factor,3.8,Math.max(45,Math.hypot(bounds.cols,bounds.rows)*1.18))
    apply()
    pan(before,pointOnFloor(screenX,screenY))
  }
  function track(x,z,dt) {
    frameBounds=null
    const amount=1-Math.exp(-Math.min(.2,dt)*5)
    at.x+=(x-at.x)*amount;at.z+=(z-at.z)*amount
    apply()
  }
  function pick(x,y,objects) {
    ndc.set(x/width*2-1,1-y/height*2)
    ray.setFromCamera(ndc,camera)
    return ray.intersectObjects(objects,true)[0] || null
  }
  apply()
  return {camera,resize,frame,rotate,orbit,zoom,pan,track,pointOnFloor,pick,
    get center(){return at},get span(){return view}}
}
