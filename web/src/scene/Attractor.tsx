import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useUI } from '../state'
import type { Fine, Token } from '../types'
import type { Engine } from './engine'

export interface Shape {
  points: Float32Array
  count: number
  tau: number
  source: '5m' | '1h'
}

function movingAverage(x: number[], w: number) {
  const h = Math.floor(w / 2)
  const pre = new Float64Array(x.length + 1)
  for (let i = 0; i < x.length; i++) pre[i + 1] = pre[i] + x[i]
  return x.map((_, i) => {
    const a = Math.max(0, i - h)
    const b = Math.min(x.length, i + h + 1)
    return (pre[b] - pre[a]) / (b - a)
  })
}

/**
 * Takens' delay embedding: plot the swell against itself, tau and 2·tau
 * steps back. A price path that only looked like a wiggle in time unfolds
 * into the shape of the process that drew it.
 */
export function embed(swell: number[], tau: number, source: Shape['source']): Shape | null {
  const n = swell.length - 2 * tau
  if (n < 16) return null
  const pts = new Float32Array(n * 3)
  for (let k = 0; k < n; k++) {
    const t = k + 2 * tau
    pts[k * 3] = swell[t]
    pts[k * 3 + 1] = swell[t - tau]
    pts[k * 3 + 2] = swell[t - 2 * tau]
  }
  let m = 0
  const mean = [0, 0, 0]
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) mean[c] += pts[k * 3 + c] / n
  for (let k = 0; k < n; k++)
    for (let c = 0; c < 3; c++) {
      pts[k * 3 + c] -= mean[c]
      m = Math.max(m, Math.abs(pts[k * 3 + c]))
    }
  if (m > 0) for (let k = 0; k < pts.length; k++) pts[k] /= m
  // A smooth curve through the samples, so the eye follows the loops.
  const curve = new THREE.CatmullRomCurve3(
    Array.from({ length: n }, (_, k) => new THREE.Vector3(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2])),
    false,
    'centripetal',
  )
  const fine = curve.getPoints(Math.min(4000, n * 4))
  const out = new Float32Array(fine.length * 3)
  fine.forEach((p, k) => out.set([p.x, p.y, p.z], k * 3))
  return { points: out, count: fine.length, tau, source }
}

/** Hourly fallback, from the sky itself. */
export function hourlyShape(t: Token): Shape | null {
  const lp = t.logp.filter((x): x is number => x != null)
  if (lp.length < 96) return null
  const a = movingAverage(lp, 5)
  const b = movingAverage(lp, 49)
  return embed(
    a.map((x, i) => x - b[i]),
    Math.max(1, t.tau ?? 6),
    '1h',
  )
}

const fineCache = new Map<string, { at: number; p: Promise<Fine> }>()

/** One request per token per five minutes, shared by every caller. */
export function loadFine(id: string): Promise<Fine> {
  const hit = fineCache.get(id)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.p
  const p = fetch(`/api/token/${id}/fine`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  p.catch(() => fineCache.delete(id))
  fineCache.set(id, { at: Date.now(), p })
  return p
}

export function useShape(i: number | null): { shape: Shape | null; fine: Fine | null; loading: boolean } {
  const sky = useUI((s) => s.sky)
  const [state, setState] = useState<{ shape: Shape | null; fine: Fine | null; loading: boolean }>({
    shape: null,
    fine: null,
    loading: false,
  })
  useEffect(() => {
    if (i == null || !sky) {
      setState({ shape: null, fine: null, loading: false })
      return
    }
    const tok = sky.tokens[i]
    let alive = true
    setState({ shape: hourlyShape(tok), fine: null, loading: true })
    loadFine(tok.id)
      .then((f: Fine) => {
        if (!alive) return
        const s = embed(f.swell, Math.max(1, f.tau), '5m')
        setState({ shape: s ?? hourlyShape(tok), fine: f, loading: false })
      })
      .catch(() => alive && setState((s) => ({ ...s, loading: false })))
    return () => {
      alive = false
    }
  }, [i, sky])
  return state
}

const OLD = new THREE.Color('#5a2a14')
const MID = new THREE.Color('#c9a45a')
const NEW = new THREE.Color('#fff4dc')

export function Attractor({ engine, index, shape }: { engine: Engine; index: number; shape: Shape }) {
  const group = useRef<THREE.Group>(null)
  const head = useRef<THREE.Mesh>(null)
  const born = useRef(0)
  const v = useMemo(() => new THREE.Vector3(), [])
  const SIZE = 3.2

  const { line, points } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(shape.points, 3))
    const col = new Float32Array(shape.count * 3)
    const c = new THREE.Color()
    for (let k = 0; k < shape.count; k++) {
      const u = k / (shape.count - 1)
      if (u < 0.6) c.copy(OLD).lerp(MID, u / 0.6)
      else c.copy(MID).lerp(NEW, (u - 0.6) / 0.4)
      c.multiplyScalar(0.35 + 1.1 * u)
      col.set([c.r, c.g, c.b], k * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setDrawRange(0, 0)
    const lm = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    const pm = new THREE.PointsMaterial({
      vertexColors: true,
      size: 0.05,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    return { line: new THREE.Line(g, lm), points: new THREE.Points(g, pm) }
  }, [shape])

  // Start drawing the curve on from the moment a new shape arrives, and
  // release the previous curve's GPU objects when it is replaced.
  useEffect(() => {
    born.current = performance.now()
    return () => {
      line.geometry.dispose()
      ;(line.material as THREE.Material).dispose()
      ;(points.material as THREE.Material).dispose()
    }
  }, [shape, line, points])

  useFrame(({ clock }) => {
    engine.world(index, v)
    if (group.current) {
      group.current.position.lerp(v, 0.2)
      group.current.rotation.y = clock.elapsedTime * 0.06
    }
    // Draw itself on, oldest first, over three seconds.
    const u = Math.min(1, (performance.now() - born.current) / 3000)
    const n = Math.max(2, Math.floor(shape.count * (1 - Math.pow(1 - u, 3))))
    line.geometry.setDrawRange(0, n)
    if (head.current) {
      const p = shape.points
      const k = n - 1
      head.current.position.set(p[k * 3] * SIZE, p[k * 3 + 1] * SIZE, p[k * 3 + 2] * SIZE)
      head.current.scale.setScalar(0.07 + 0.03 * Math.sin(clock.elapsedTime * 4))
    }
  })

  return (
    <group ref={group}>
      <group scale={SIZE}>
        <primitive object={line} />
        <primitive object={points} />
      </group>
      <mesh ref={head}>
        <sphereGeometry args={[1, 16, 8]} />
        <meshBasicMaterial color="#fff4dc" toneMapped={false} />
      </mesh>
    </group>
  )
}
