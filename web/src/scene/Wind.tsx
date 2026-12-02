import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { clock, useUI } from '../state'
import { sound } from '../lib/audio'
import type { Engine } from './engine'

const SEG = 20

const vertex = /* glsl */ `
  attribute float aT;
  attribute vec4 aEdge; // weight, speed, cascade share, focus boost
  varying float vT;
  varying vec4 vEdge;
  void main() {
    vT = aT; vEdge = aEdge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const fragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying float vT;
  varying vec4 vEdge;
  void main() {
    // Pulses run from leader to follower; shorter lags run faster.
    float phase = fract(vT - uTime * vEdge.y);
    float pulse = pow(1.0 - phase, 8.0);
    vec3 cascade = vec3(1.0, 0.78, 0.42);
    vec3 eddy = vec3(0.45, 0.85, 0.95);
    vec3 col = mix(eddy, cascade, vEdge.z);
    float a = (0.035 + 0.55 * pulse) * vEdge.x * vEdge.w * uOpacity;
    gl_FragColor = vec4(col * a * 0.8, a);
  }
`

/**
 * First Wing: every significant lead drawn as a stream from leader to
 * follower. Gold where the lead fits the overall cascade, aqua where it
 * runs against it (the circulating part).
 */
export function WindStreams({ engine }: { engine: Engine }) {
  const edges = engine.sky.wind?.edges ?? []
  const r3fClock = useThree((s) => s.clock)
  const selected = useUI((s) => s.selected)

  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const nV = edges.length * SEG * 2
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nV * 3), 3))
    const t = new Float32Array(nV)
    const e = new Float32Array(nV * 4)
    const maxS = Math.max(1e-9, ...edges.map((x) => x.strength))
    edges.forEach((x, k) => {
      for (let s = 0; s < SEG; s++) {
        const o = (k * SEG + s) * 2
        t[o] = s / SEG
        t[o + 1] = (s + 1) / SEG
        for (const v of [o, o + 1]) {
          e.set([0.25 + 0.75 * (x.strength / maxS), 0.25 + 1.2 / Math.max(1, x.lag_min / 5), x.gradient_share, 1], v * 4)
        }
      }
    })
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1))
    g.setAttribute('aEdge', new THREE.BufferAttribute(e, 4))
    const m = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [edges])

  // The ripple: choose a token with the wind up, and its followers light in
  // the order they echo it, one hop and then two, timed by the measured lags.
  useEffect(() => {
    if (selected == null || !useUI.getState().showWind) return
    const now = r3fClock.elapsedTime
    const SECONDS_PER_MINUTE = 0.18
    const seen = new Map<number, number>([[selected, 0]])
    let frontier = [selected]
    for (let hop = 0; hop < 2; hop++) {
      const next: number[] = []
      for (const from of frontier) {
        const base = seen.get(from)!
        for (const e of edges) {
          if (e.lead !== from || seen.has(e.follow)) continue
          const at = base + e.lag_min
          seen.set(e.follow, at)
          next.push(e.follow)
        }
      }
      frontier = next
    }
    const order = [...seen.entries()].filter(([i]) => i !== selected).sort((a, b) => a[1] - b[1])
    clock.ripples = order.map(([index, min]) => ({ index, at: now + 0.6 + min * SECONDS_PER_MINUTE }))
    if (useUI.getState().sound) order.slice(0, 16).forEach(([, min], k) => sound.chime(k, 0.6 + min * SECONDS_PER_MINUTE))
  }, [selected, edges, r3fClock])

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
    material.uniforms.uTime.value = c.elapsedTime
    material.uniforms.uOpacity.value = clock.wind
    if (clock.wind < 0.01) return
    const sel = useUI.getState().selected
    const pos = geometry.attributes.position.array as Float32Array
    const e = geometry.attributes.aEdge.array as Float32Array
    edges.forEach((x, k) => {
      engine.world(x.lead, a)
      engine.world(x.follow, b)
      // Bow each stream outward, away from the flock's vertical axis, so a
      // cascade reads as a fountain rather than as rain.
      mid.addVectors(a, b).multiplyScalar(0.5)
      const len = a.distanceTo(b)
      const rx = mid.x
      const rz = mid.z
      const rl = Math.hypot(rx, rz) || 1
      mid.x += (rx / rl) * len * 0.45
      mid.z += (rz / rl) * len * 0.45
      const touches = sel != null && (x.lead === sel || x.follow === sel)
      const boost = sel == null ? 1 : touches ? 2.4 : 0.2
      for (let s = 0; s < SEG; s++) {
        bez(s / SEG, p)
        bez((s + 1) / SEG, q)
        const o = (k * SEG + s) * 2
        pos.set([p.x, p.y, p.z, q.x, q.y, q.z], o * 3)
        e[o * 4 + 3] = boost
        e[(o + 1) * 4 + 3] = boost
      }
    })
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.aEdge.needsUpdate = true
  })

  if (!edges.length) return null
  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />
}
