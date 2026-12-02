import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { clock, useUI } from '../state'
import type { Engine } from './engine'

/**
 * The skeleton: the minimum spanning tree of price correlation, drawn as
 * fine gold filaments. Tokens joined here move together.
 */
export function Skeleton({ engine }: { engine: Engine }) {
  const edges = engine.sky.skeleton
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edges.length * 6), 3))
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(edges.length * 6), 3))
    const m = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    return { geometry: g, material: m }
  }, [edges])
  const a = useMemo(() => new THREE.Vector3(), [])
  const b = useMemo(() => new THREE.Vector3(), [])
  const gold = useMemo(() => new THREE.Color('#c9a45a'), [])

  useFrame(() => {
    const show = useUI.getState().showSkeleton
    material.opacity += ((show ? 1 - 0.7 * clock.wind : 0) - material.opacity) * 0.1
    const pos = geometry.attributes.position.array as Float32Array
    const col = geometry.attributes.color.array as Float32Array
    edges.forEach(([i, j, rho], k) => {
      engine.world(i, a)
      engine.world(j, b)
      pos.set([a.x, a.y, a.z, b.x, b.y, b.z], k * 6)
      const f = Math.min(engine.meta[i * 4 + 1], engine.meta[j * 4 + 1])
      const p = Math.min(engine.presence(i), engine.presence(j))
      // Long threads fade: the skeleton should read as filaments, not spokes.
      const fade = 1 / (1 + a.distanceTo(b) / 5)
      const w = (0.05 + 0.3 * Math.max(0, rho)) * f * p * fade
      for (let e = 0; e < 2; e++) col.set([gold.r * w, gold.g * w, gold.b * w], k * 6 + e * 3)
    })
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.color.needsUpdate = true
  })

  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />
}

const SEG = 24

const currentVertex = /* glsl */ `
  attribute float aT;
  attribute float aW;
  varying float vT;
  varying float vW;
  void main() {
    vT = aT; vW = aW;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const currentFragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying float vT;
  varying float vW;
  void main() {
    // Pulses run along the arc: wallets carrying attention from one token to the next.
    float pulse = pow(0.5 + 0.5 * sin((vT * 6.0 - uTime * 1.3) * 6.2831), 6.0);
    float a = (0.08 + 0.9 * pulse) * vW * uOpacity;
    gl_FragColor = vec4(vec3(0.55, 0.82, 0.86) * a, a);
  }
`

/**
 * The currents: tokens tied by the wallets that trade both, drawn as arcs
 * that bow away from the core. The bow is larger when the two tokens' prices
 * do not move together: a hidden connection.
 */
export function Currents({ engine }: { engine: Engine }) {
  const list = engine.sky.currents
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const nV = list.length * SEG * 2
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nV * 3), 3))
    const t = new Float32Array(nV)
    const w = new Float32Array(nV)
    list.forEach((_, k) => {
      for (let s = 0; s < SEG; s++) {
        const o = (k * SEG + s) * 2
        t[o] = s / SEG
        t[o + 1] = (s + 1) / SEG
      }
    })
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1))
    g.setAttribute('aW', new THREE.BufferAttribute(w, 1))
    const m = new THREE.ShaderMaterial({
      vertexShader: currentVertex,
      fragmentShader: currentFragment,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [list])
  const a = useMemo(() => new THREE.Vector3(), [])
  const b = useMemo(() => new THREE.Vector3(), [])
  const mid = useMemo(() => new THREE.Vector3(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const p2 = useMemo(() => new THREE.Vector3(), [])
  const maxJ = useMemo(() => Math.max(1e-6, ...list.map((c) => c.jaccard)), [list])

  const bez = (t: number, out: THREE.Vector3) => {
    const u = 1 - t
    return out.set(
      u * u * a.x + 2 * u * t * mid.x + t * t * b.x,
      u * u * a.y + 2 * u * t * mid.y + t * t * b.y,
      u * u * a.z + 2 * u * t * mid.z + t * t * b.z,
    )
  }

  useFrame(({ clock: c }) => {
    const { showCurrents, selected } = useUI.getState()
    material.uniforms.uTime.value = c.elapsedTime
    const u = material.uniforms.uOpacity
    u.value += ((showCurrents ? 1 - 0.8 * clock.wind : 0) - u.value) * 0.1
    const pos = geometry.attributes.position.array as Float32Array
    const w = geometry.attributes.aW.array as Float32Array
    list.forEach((c, k) => {
      engine.world(c.a, a)
      engine.world(c.b, b)
      mid.addVectors(a, b).multiplyScalar(0.5)
      const len = a.distanceTo(b)
      const out = mid.length() > 1e-3 ? mid.clone().normalize() : new THREE.Vector3(0, 1, 0)
      const bow = len * (0.25 + 0.5 * (1 - Math.abs(c.rho ?? 0.5)))
      mid.addScaledVector(out, bow)
      const f = Math.min(engine.meta[c.a * 4 + 1], engine.meta[c.b * 4 + 1])
      const touches = selected != null && (c.a === selected || c.b === selected)
      const pres = Math.min(engine.presence(c.a), engine.presence(c.b))
      // Quiet by default; a token's own currents light up when it is chosen.
      const weight = (0.1 + 0.4 * (c.jaccard / maxJ)) * f * pres * (touches ? 4 : selected != null ? 0.4 : 1)
      for (let s = 0; s < SEG; s++) {
        bez(s / SEG, p)
        bez((s + 1) / SEG, p2)
        const o = (k * SEG + s) * 2
        pos.set([p.x, p.y, p.z, p2.x, p2.y, p2.z], o * 3)
        w[o] = weight
        w[o + 1] = weight
      }
    })
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.aW.needsUpdate = true
  })

  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />
}
