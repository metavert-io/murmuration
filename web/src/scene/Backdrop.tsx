import { useMemo } from 'react'
import * as THREE from 'three'

/** Dusk: the sky a murmuration flies in, warm at the horizon, black above. */
export function Backdrop() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {},
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            float y = vDir.y;
            vec3 top = vec3(0.020, 0.018, 0.016);
            vec3 mid = vec3(0.047, 0.039, 0.031);
            vec3 low = vec3(0.16, 0.075, 0.035);
            vec3 c = mix(mid, top, smoothstep(0.0, 0.7, y));
            c = mix(low, c, smoothstep(-0.45, 0.08, y));
            // A faint grain so the gradient never bands.
            float n = fract(sin(dot(vDir.xy * 917.0, vec2(12.9898, 78.233))) * 43758.5453);
            gl_FragColor = vec4(c + (n - 0.5) * 0.006, 1.0);
          }
        `,
      }),
    [],
  )
  return (
    <mesh material={mat} renderOrder={-1}>
      <sphereGeometry args={[400, 32, 16]} />
    </mesh>
  )
}

/** Far, still dust for depth. */
export function Dust() {
  const geo = useMemo(() => {
    const n = 2500
    const p = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const r = 60 + Math.random() * 200
      const th = Math.random() * Math.PI * 2
      const ph = Math.acos(2 * Math.random() - 1)
      p[i * 3] = r * Math.sin(ph) * Math.cos(th)
      p[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.8 + 5
      p[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(p, 3))
    return g
  }, [])
  return (
    <points geometry={geo}>
      <pointsMaterial size={0.6} sizeAttenuation color="#5c5246" transparent opacity={0.5} depthWrite={false} />
    </points>
  )
}
