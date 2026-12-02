import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { clock } from '../state'
import type { Engine } from './engine'

const haloVertex = /* glsl */ `
  attribute vec3 iPos;
  attribute float iDepth;
  attribute float iGrow;
  attribute float iSize;
  attribute float iFocus;
  varying vec2 vUv;
  varying float vDepth;
  varying float vGrow;
  varying float vFocus;
  void main() {
    vUv = position.xy;
    vDepth = iDepth; vGrow = iGrow; vFocus = iFocus;
    // A camera-facing disc: offset the corner in view space.
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    float radius = iSize * (1.2 + 6.0 * iDepth * iDepth);
    mv.xy += position.xy * radius;
    gl_Position = projectionMatrix * mv;
  }
`
const haloFragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vDepth;
  varying float vGrow;
  varying float vFocus;
  void main() {
    vec2 d = vUv * 0.5;
    float r = length(vUv);
    if (r > 1.0) discard;
    float ang = atan(d.y, d.x);
    // The rim: a thin ring that turns slowly; gaps in it show the turn.
    float rim = smoothstep(0.86, 0.93, r) * (1.0 - smoothstep(0.95, 1.0, r));
    float dash = 0.55 + 0.45 * sin(ang * 6.0 + uTime * (0.4 + 0.8 * max(vGrow, 0.0)) * sign(vGrow + 1e-3));
    // Inner glow: deeper wells glow more towards their centre.
    float well = pow(1.0 - r, 3.0) * vDepth * 0.35;
    vec3 grow = vec3(1.0, 0.82, 0.48);
    vec3 shrink = vec3(0.78, 0.38, 0.22);
    vec3 col = mix(shrink, grow, smoothstep(-0.6, 0.6, vGrow));
    float a = (rim * dash * (0.08 + 0.92 * pow(vDepth, 2.0)) + well) * uOpacity * vFocus;
    gl_FragColor = vec4(col * a, a);
  }
`

const threadVertex = /* glsl */ `
  attribute float aT;
  attribute float aW;
  varying float vT;
  varying float vW;
  void main() {
    vT = aT; vW = aW;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const threadFragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying float vT;
  varying float vW;
  void main() {
    float glint = pow(0.5 + 0.5 * sin((vT * 3.0 - uTime * 0.5) * 6.2831), 14.0);
    float a = (0.07 + 0.8 * glint) * vW * uOpacity;
    gl_FragColor = vec4(vec3(0.86, 0.88, 0.9) * a, a);
  }
`

const SEG = 24

/**
 * Gravity wells: a halo per token whose size is the share of supply in its
 * ten largest holdings, burning gold if its holder count grew this week and
 * ember if it shrank; silver threads between tokens that share apex winners.
 */
export function GravityLayer({ engine }: { engine: Engine }) {
  const g = engine.sky.gravity
  const wells = g?.wells ?? []
  const links = g?.links ?? []

  const halo = useMemo(() => {
    const n = wells.length
    const geo = new THREE.InstancedBufferGeometry()
    const quad = new THREE.PlaneGeometry(2, 2)
    geo.index = quad.index
    geo.setAttribute('position', quad.attributes.position)
    geo.instanceCount = n
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3))
    geo.setAttribute('iDepth', new THREE.InstancedBufferAttribute(new Float32Array(wells.map((w) => w.top10 ?? 0)), 1))
    geo.setAttribute(
      'iGrow',
      new THREE.InstancedBufferAttribute(new Float32Array(wells.map((w) => Math.max(-1, Math.min(1, (w.change7 ?? 0) / 0.08)))), 1),
    )
    geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(new Float32Array(wells.map((w) => engine.sizes[w.index])), 1))
    geo.setAttribute('iFocus', new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1), 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
    const mat = new THREE.ShaderMaterial({
      vertexShader: haloVertex,
      fragmentShader: haloFragment,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geo, mat }
  }, [wells, engine])

  const thread = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const nV = links.length * SEG * 2
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nV * 3), 3))
    const t = new Float32Array(nV)
    const w = new Float32Array(nV)
    const maxS = Math.max(1, ...links.map((l) => l.shared))
    links.forEach((l, k) => {
      for (let s = 0; s < SEG; s++) {
        const o = (k * SEG + s) * 2
        t[o] = s / SEG
        t[o + 1] = (s + 1) / SEG
        w[o] = w[o + 1] = 0.35 + 0.65 * (l.shared / maxS)
      }
    })
    geo.setAttribute('aT', new THREE.BufferAttribute(t, 1))
    geo.setAttribute('aW', new THREE.BufferAttribute(w, 1))
    const mat = new THREE.ShaderMaterial({
      vertexShader: threadVertex,
      fragmentShader: threadFragment,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geo, mat }
  }, [links])

  const a = useMemo(() => new THREE.Vector3(), [])
  const b = useMemo(() => new THREE.Vector3(), [])
  const mid = useMemo(() => new THREE.Vector3(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Vector3(), [])
  const bez = (t: number, out: THREE.Vector3) => {
    const u = 1 - t
    return out.set(
      u * u * a.x + 2 * u * t * mid.x + t * t * b.x,
      u * u * a.y + 2 * u * t * mid.y + t * t * b.y,
      u * u * a.z + 2 * u * t * mid.z + t * t * b.z,
    )
  }

  useFrame(({ clock: c }) => {
    const op = clock.gravity
    halo.mat.uniforms.uTime.value = c.elapsedTime
    halo.mat.uniforms.uOpacity.value = op
    thread.mat.uniforms.uTime.value = c.elapsedTime
    thread.mat.uniforms.uOpacity.value = op
    if (op < 0.01) return
    const pos = halo.geo.attributes.iPos.array as Float32Array
    const foc = halo.geo.attributes.iFocus.array as Float32Array
    wells.forEach((w, k) => {
      engine.world(w.index, a)
      pos.set([a.x, a.y, a.z], k * 3)
      foc[k] = engine.presence(w.index) * engine.meta[w.index * 4 + 1]
    })
    halo.geo.attributes.iPos.needsUpdate = true
    halo.geo.attributes.iFocus.needsUpdate = true

    const tp = thread.geo.attributes.position.array as Float32Array
    links.forEach((l, k) => {
      engine.world(l.a, a)
      engine.world(l.b, b)
      // Threads arc high over the flock: these ties skip across it.
      mid.addVectors(a, b).multiplyScalar(0.5)
      mid.y += a.distanceTo(b) * 0.55 + 1.5
      for (let s = 0; s < SEG; s++) {
        bez(s / SEG, p)
        bez((s + 1) / SEG, q)
        const o = (k * SEG + s) * 2
        tp.set([p.x, p.y, p.z, q.x, q.y, q.z], o * 3)
      }
    })
    thread.geo.attributes.position.needsUpdate = true
  })

  if (!g) return null
  return (
    <>
      <mesh geometry={halo.geo} material={halo.mat} frustumCulled={false} />
      {links.length > 0 && <lineSegments geometry={thread.geo} material={thread.mat} frustumCulled={false} />}
    </>
  )
}
