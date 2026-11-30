// Running stitch on the crown of the two armrest caps. Model-space distances
// are stable when the user rotates the item, without another mesh, UV or map.
import { Vector2 } from 'three'

export function tailoredSeat(base,shape,cap) {
  const material=base.clone()
  material.name='upholstery-'+shape
  material.onBeforeCompile=shader=>{
    shader.uniforms.armCenter={value:new Vector2(cap.x,cap.z)}
    shader.uniforms.armHalfWidth={value:cap.halfWidth}
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 seamPosition;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nseamPosition = position;')
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>
        varying vec3 seamPosition;
        uniform vec2 armCenter;
        uniform float armHalfWidth;
      `)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec2 arm = abs(vec2(abs(seamPosition.x), seamPosition.z) - armCenter);
        const float radius = .060;
        vec2 straight = vec2(armHalfWidth, .405) - radius;
        vec2 q = arm - straight;
        float distanceToSeam = length(max(q, 0.0)) + min(max(q.x,q.y),0.0) - radius;
        // Arc length through the rounded corner keeps stitches evenly spaced.
        float along = arm.y;
        if(q.y>0.0){
          along = straight.y + radius * (q.x>0.0 ? atan(q.y,q.x) : 1.5707963);
          along += max(-q.x,0.0);
        }
        float pixel = max(fwidth(distanceToSeam), .0004);
        float face = smoothstep(.723,.741,seamPosition.y)*(1.0-smoothstep(.785,.799,seamPosition.y));
        float groove = 1.0-smoothstep(.0018,.0055+pixel,abs(distanceToSeam));
        float thread = 1.0-smoothstep(.0009,.0028+pixel,abs(distanceToSeam-.001));
        float dash = .5+.5*cos(along*315.0);
        float coverage = face*min(1.0,.004/pixel);
        diffuseColor.rgb *= 1.0 + coverage*(.35*thread*smoothstep(.25,.78,dash)-.27*groove);
      `)
  }
  return material
}
