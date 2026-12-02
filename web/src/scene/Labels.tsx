import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useUI } from '../state'
import type { Engine } from './engine'

function Label({ engine, index, strong }: { engine: Engine; index: number; strong: boolean }) {
  const g = useRef<THREE.Group>(null)
  const el = useRef<HTMLDivElement>(null)
  const t = engine.sky.tokens[index]
  const v = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    engine.world(index, v)
    g.current?.position.copy(v)
    if (el.current) el.current.style.opacity = String(Math.min(engine.presence(index), engine.meta[index * 4 + 1] + 0.3))
  })
  return (
    <group ref={g}>
      <Html zIndexRange={[8, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={el} className={strong ? 'label label-strong' : 'label'}>
          {t?.symbol}
        </div>
      </Html>
    </group>
  )
}

/** Names for a few tokens at a time: the focused, the hovered, the lit. */
export function Labels({ engine }: { engine: Engine }) {
  const selected = useUI((s) => s.selected)
  const hovered = useUI((s) => s.hovered)
  const highlight = useUI((s) => s.highlight)
  const wallet = useUI((s) => s.wallet)
  const panel = useUI((s) => s.panel)
  const list = useMemo(() => {
    const out = new Set<number>()
    if (selected != null) out.add(selected)
    if (hovered != null) out.add(hovered)
    highlight.slice(0, 16).forEach((i) => out.add(i))
    if (panel === 'wallet' && wallet) wallet.held.slice(0, 16).forEach((h) => out.add(h.index))
    if (selected == null && highlight.length === 0) {
      const top = engine.sky.tokens
        .map((t, i) => ({ i, l: t.liquidity_usd }))
        .sort((a, b) => b.l - a.l)
        .slice(0, 6)
      top.forEach((x) => out.add(x.i))
    }
    return [...out]
  }, [selected, hovered, highlight, wallet, panel, engine])
  return (
    <>
      {list.map((i) => (
        <Label key={i} engine={engine} index={i} strong={i === selected || i === hovered} />
      ))}
    </>
  )
}
