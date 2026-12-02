import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useUI } from '../state'
import type { Engine } from './engine'

/** The bright heart of each token: what you point at and click. */
export function Cores({ engine }: { engine: Engine }) {
  const mesh = useRef<THREE.InstancedMesh>(null)
  const select = useUI((s) => s.select)
  const hover = useUI((s) => s.hover)
  const n = engine.n
  const geo = useMemo(() => new THREE.IcosahedronGeometry(1, 2), [])
  // Additive, so a dimmed token fades into the dusk instead of turning into a dark disc.
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        toneMapped: false,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  )
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const v = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])
  const s = useMemo(() => new THREE.Vector3(), [])
  const c = useMemo(() => new THREE.Color(), [])

  useFrame(() => {
    const im = mesh.current
    if (!im) return
    const { selected, hovered } = useUI.getState()
    for (let i = 0; i < n; i++) {
      engine.world(i, v)
      const pres = engine.presence(i)
      const meta = engine.meta
      const beat = meta[i * 4]
      const focus = meta[i * 4 + 1]
      const flash = meta[i * 4 + 3]
      const boost = i === selected ? 1.6 : i === hovered ? 1.35 : 1
      const r = engine.sizes[i] * (0.75 + 0.25 * beat + 0.6 * flash) * boost * Math.max(0.001, pres)
      s.setScalar(r)
      m4.compose(v, q, s)
      im.setMatrixAt(i, m4)
      const lum = (0.5 + 0.9 * beat + 1.6 * flash) * focus * boost
      c.copy(engine.baseColors[i]).multiplyScalar(lum)
      im.setColorAt(i, c)
    }
    im.instanceMatrix.needsUpdate = true
    if (im.instanceColor) im.instanceColor.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={mesh}
      args={[geo, mat, n]}
      frustumCulled={false}
      onPointerMove={(e) => {
        e.stopPropagation()
        if (e.instanceId != null && engine.presence(e.instanceId) > 0.2) hover(e.instanceId)
      }}
      onPointerOut={() => hover(null)}
      onClick={(e) => {
        e.stopPropagation()
        if (e.instanceId != null && engine.presence(e.instanceId) > 0.2) select(e.instanceId)
      }}
    />
  )
}
