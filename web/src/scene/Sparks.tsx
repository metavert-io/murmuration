import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { clock } from '../state'
import type { Engine } from './engine'

const MAX = 3000

const vertex = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aVel;
  attribute vec4 aColor; // rgb, birth time
  attribute float aSize;
  uniform float uTime;
  uniform float uPixel;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float age = uTime - aColor.a;
    float life = 2.6;
    float k = clamp(age / life, 0.0, 1.0);
    vec3 p = aOrigin + aVel * (1.0 - exp(-age * 1.4)) * 2.2;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vColor = aColor.rgb;
    vAlpha = (age < 0.0 || age > life) ? 0.0 : (1.0 - k) * (1.0 - k);
    gl_PointSize = uPixel * aSize * (1.0 + 1.5 * (1.0 - k)) / max(0.1, -mv.z);
  }
`
const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    if (r > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, r), 1.6) * vAlpha;
    gl_FragColor = vec4(vColor * a * 2.0, a);
  }
`

/** Live trades: a buy throws a warm spark outward, a sell lets a cool one fall. */
export function Sparks({ engine }: { engine: Engine }) {
  const head = useRef(0)
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3))
    g.setAttribute('aOrigin', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3))
    g.setAttribute('aVel', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3))
    const col = new Float32Array(MAX * 4)
    for (let i = 0; i < MAX; i++) col[i * 4 + 3] = -100
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 4))
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX), 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
    const m = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { uTime: { value: 0 }, uPixel: { value: 60 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [])
  const index = useMemo(() => new Map(engine.sky.tokens.map((t, i) => [t.id, i])), [engine])
  const v = useMemo(() => new THREE.Vector3(), [])
  const dir = useMemo(() => new THREE.Vector3(), [])
  const warm = useMemo(() => new THREE.Color('#ffcf7a'), [])
  const cool = useMemo(() => new THREE.Color('#8fb4cf'), [])

  useFrame(({ clock: c, size, viewport }) => {
    const now = c.elapsedTime
    material.uniforms.uTime.value = now
    material.uniforms.uPixel.value = (size.height / 900) * 80 * viewport.dpr
    if (!clock.sparks.length) return
    const o = geometry.attributes.aOrigin.array as Float32Array
    const vel = geometry.attributes.aVel.array as Float32Array
    const col = geometry.attributes.aColor.array as Float32Array
    const sz = geometry.attributes.aSize.array as Float32Array
    const batch = clock.sparks.splice(0, 200)
    for (const tr of batch) {
      const i = index.get(tr.id)
      if (i == null || engine.presence(i) < 0.2) continue
      clock.flash[i] = 0
      engine.world(i, v)
      const usd = Math.max(1, tr.usd)
      const strength = Math.min(1, Math.log10(usd) / 5)
      const count = 1 + Math.floor(strength * 5)
      for (let s = 0; s < count; s++) {
        const k = head.current
        head.current = (k + 1) % MAX
        dir.copy(v).normalize()
        if (!isFinite(dir.x)) dir.set(0, 1, 0)
        dir.x += (Math.random() - 0.5) * 1.2
        dir.y += (Math.random() - 0.5) * 1.2
        dir.z += (Math.random() - 0.5) * 1.2
        dir.normalize()
        if (tr.buy) dir.y = Math.abs(dir.y) + 0.3
        else dir.y = -Math.abs(dir.y) - 0.3
        dir.multiplyScalar(0.4 + strength * 1.6)
        o.set([v.x, v.y, v.z], k * 3)
        vel.set([dir.x, dir.y, dir.z], k * 3)
        const cc = tr.buy ? warm : cool
        col.set([cc.r, cc.g, cc.b, now + s * 0.05], k * 4)
        sz[k] = 0.5 + strength * 1.6
      }
    }
    for (const name of ['aOrigin', 'aVel', 'aColor', 'aSize']) geometry.attributes[name].needsUpdate = true
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}
