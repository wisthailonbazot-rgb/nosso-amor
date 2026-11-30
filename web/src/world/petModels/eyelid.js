import {Vector3} from 'three'

// Sample the lid against the same corneal dome at several degrees of closure.
// Only four small vertex ranges move during a blink; no full-mesh morph target.
export function lidTrack(first,cols,rows,flip,point,steps) {
  const stride=cols+1,count=stride*(rows+1)
  const u=new Vector3(),v=new Vector3(),other=new Vector3()
  const frames=[]
  for(let frame=0;frame<=steps;frame++) {
    const positions=new Float32Array(count*3),normals=new Float32Array(count*3)
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
      point(i/cols,j/rows,frame/steps).toArray(positions,3*(j*stride+i))
    }
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
      const k=j*stride+i
      u.fromArray(positions,3*(k+(i<cols?1:0))).sub(other.fromArray(positions,3*(k-(i>0?1:0))))
      v.fromArray(positions,3*(k+(j<rows?stride:0))).sub(other.fromArray(positions,3*(k-(j>0?stride:0))))
      u.cross(v).normalize().multiplyScalar(flip?-1:1).toArray(normals,k*3)
    }
    frames.push({position:positions,normal:normals})
  }
  return (attributes,amount)=>{
    const index=Math.min(steps-1,Math.floor(amount*steps)),t=amount*steps-index
    for(const name of ['position','normal']) {
      const a=frames[index][name],b=frames[index+1][name],attr=attributes[name]
      const offset=first*3
      for(let i=0;i<a.length;i++)attr.array[offset+i]=a[i]+t*(b[i]-a[i])
      attr.addUpdateRange(offset,a.length)
    }
  }
}
