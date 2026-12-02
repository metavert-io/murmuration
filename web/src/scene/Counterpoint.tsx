import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useUI } from '../state'
import type { Engine } from './engine'

const SEG = 96
const TURNS = 5

const vertex = /* glsl */ `
  attribute float aT;
  attribute float aStrand;
  attribute float aW;
  varying float vT;
  varying float vStrand;
  varying float vW;
  void main() {
    vT = aT; vStrand = aStrand; vW = aW;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const fragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying float vT;
  varying float vStrand;
  varying float vW;
  void main() {
    // The two voices travel in opposite directions along the duet.
    float dir = vStrand < 0.5 ? 1.0 : -1.0;
    float pulse = pow(0.5 + 0.5 * sin((vT * 4.0 - dir * uTime * 0.35) * 6.2831), 10.0);
    vec3 together = vec3(1.0, 0.8, 0.45);
    vec3 apart = vec3(0.5, 0.86, 0.82);
    vec3 col = vStrand < 0.5 ? together : apart;
    float a = (0.12 + 0.75 * pulse) * vW * uOpacity;
    gl_FragColor = vec4(col * a, a);
  }
`

/**
 * Counterpoint: a duet drawn as two strands winding round the line between
 * its tokens: gold for the tempo where they move together, aqua for the
 * tempo where they move apart.
 */
export function CounterpointLayer({ engine }: { engine: Engine }) {
  const duets = engine.sky.counterpoint?.duets ?? []
  const opacity = useRef(0)
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const nV = duets.length * 2 * SEG * 2
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nV * 3), 3))
    const t = new Float32Array(nV)
    const st = new Float32Array(nV)
    const w = new Float32Array(nV).fill(1)
    duets.forEach((_, d) => {
      for (let strand = 0; strand < 2; strand++) {
        for (let s = 0; s < SEG; s++) {
          const o = ((d * 2 + strand) * SEG + s) * 2
          t[o] = s / SEG
          t[o + 1] = (s + 1) / SEG
          st[o] = st[o + 1] = strand
        }
      }
    })
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1))
    g.setAttribute('aStrand', new THREE.BufferAttribute(st, 1))
    g.setAttribute('aW', new THREE.BufferAttribute(w, 1))
    const m = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [duets])

  const a = useMemo(() => new THREE.Vector3(), [])
  const b = useMemo(() => new THREE.Vector3(), [])
  const axis = useMemo(() => new THREE.Vector3(), [])
  const u = useMemo(() => new THREE.Vector3(), [])
  const v = useMemo(() => new THREE.Vector3(), [])
  const p = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Vector3(), [])

  const at = (s: number, strand: number, time: number, r: number, out: THREE.Vector3) => {
    const ang = s * TURNS * Math.PI * 2 + strand * Math.PI + time * 0.6
    // The strands pinch to a point at each token.
    const rr = r * Math.sin(Math.PI * s)
    return out
      .copy(a)
      .lerp(b, s)
      .addScaledVector(u, Math.cos(ang) * rr)
      .addScaledVector(v, Math.sin(ang) * rr)
  }

  useFrame(({ clock: c }) => {
    const { showCounter, duet } = useUI.getState()
    opacity.current += ((showCounter ? 1 : 0) - opacity.current) * 0.08
    material.uniforms.uOpacity.value = opacity.current
    material.uniforms.uTime.value = c.elapsedTime
    if (opacity.current < 0.01) return
    const pos = geometry.attributes.position.array as Float32Array
    const w = geometry.attributes.aW.array as Float32Array
    duets.forEach((d, k) => {
      engine.world(d.a, a)
      engine.world(d.b, b)
      axis.subVectors(b, a)
      const len = axis.length() || 1
      axis.divideScalar(len)
      u.set(0, 1, 0).cross(axis)
      if (u.lengthSq() < 1e-6) u.set(1, 0, 0).cross(axis)
      u.normalize()
      v.crossVectors(axis, u)
      const r = Math.min(0.8, 0.12 + len * 0.04)
      const weight = duet == null ? 1 : duet === k ? 2.2 : 0.2
      for (let strand = 0; strand < 2; strand++) {
        for (let s = 0; s < SEG; s++) {
          at(s / SEG, strand, c.elapsedTime, r, p)
          at((s + 1) / SEG, strand, c.elapsedTime, r, q)
          const o = ((k * 2 + strand) * SEG + s) * 2
          pos.set([p.x, p.y, p.z, q.x, q.y, q.z], o * 3)
          w[o] = w[o + 1] = weight
        }
      }
    })
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.aW.needsUpdate = true
  })

  if (!duets.length) return null
  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />
}
