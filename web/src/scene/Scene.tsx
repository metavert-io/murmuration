import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Bloom, EffectComposer, Noise, Vignette } from '@react-three/postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitImpl } from 'three-stdlib'
import { camera as cam, clock, firstHour, lastHour, useUI } from '../state'
import { kin } from '../lib/sky'
import type { Sky } from '../types'
import { Attractor, useShape } from './Attractor'
import { Backdrop, Dust } from './Backdrop'
import { Cores } from './Cores'
import { Engine } from './engine'
import { Labels } from './Labels'
import { Currents, Skeleton } from './Links'
import { Particles } from './Particles'
import { Sparks } from './Sparks'
import { WindStreams } from './Wind'
import { GravityLayer } from './Gravity'
import { CounterpointLayer } from './Counterpoint'
import { Skywriter } from './Skywriter'

/** Advances the replay and feeds the engine once per frame. */
function Driver({ engine }: { engine: Engine }) {
  useFrame(({ clock: c }, dt) => {
    const sky = engine.sky
    const ui = useUI.getState()
    if (clock.playing) {
      clock.hour += dt * clock.speed
      if (clock.hour >= lastHour(sky)) {
        clock.hour = lastHour(sky)
        clock.playing = false
        clock.live = true
      }
    }
    let focus: Set<number> | null = null
    if (ui.selected != null) {
      focus = new Set([ui.selected, ...kin(sky, ui.selected).map((k) => k.index)])
    } else if (ui.highlight.length) {
      focus = new Set(ui.highlight)
    } else if (ui.panel === 'wallet' && ui.wallet && ui.wallet.held.length) {
      focus = new Set(ui.wallet.held.map((h) => h.index))
    }
    engine.update(clock.hour, c.elapsedTime, focus, [], Math.min(dt, 0.1))
  }, -1)
  return null
}

/** Glides the camera to a token when one is chosen, and back out after. */
function CameraRig({ engine }: { engine: Engine }) {
  const controls = useThree((s) => s.controls) as unknown as OrbitImpl | null
  const camera = useThree((s) => s.camera)
  const selected = useUI((s) => s.selected)
  const flight = useRef<{ until: number; dist: number } | null>(null)
  const target = useMemo(() => new THREE.Vector3(), [])
  const dir = useMemo(() => new THREE.Vector3(), [])

  useEffect(() => {
    flight.current = { until: performance.now() + 1800, dist: selected == null ? 34 : 8.5 }
  }, [selected])

  useFrame(() => {
    if (!controls) return
    // Zoom buttons and keys: ease to a new distance instead of jumping.
    if (cam.reset) {
      cam.reset = false
      cam.zoom = 1
      if (useUI.getState().selected != null) useUI.getState().select(null)
      flight.current = { until: performance.now() + 1500, dist: 34 }
    } else if (cam.zoom !== 1) {
      const dist = camera.position.distanceTo(controls.target)
      const want = Math.max(2.5, Math.min(90, dist * cam.zoom))
      cam.zoom = 1
      flight.current = { until: performance.now() + 900, dist: want }
    }
    const sel = useUI.getState().selected
    if (sel != null) engine.world(sel, target)
    else target.set(0, 0, 0)
    // The target follows the token as the replay moves it.
    controls.target.lerp(target, 0.06)
    if (flight.current) {
      dir.subVectors(camera.position, controls.target).normalize()
      const want = target.clone().addScaledVector(dir, flight.current.dist)
      camera.position.lerp(want, 0.08)
      if (performance.now() > flight.current.until) flight.current = null
    }
    controls.autoRotate = sel == null
    controls.update()
  })
  return null
}

function World({ sky }: { sky: Sky }) {
  const engine = useMemo(() => new Engine(sky), [sky])
  const selected = useUI((s) => s.selected)
  const { shape } = useShape(selected)
  return (
    <>
      <Driver engine={engine} />
      <Backdrop />
      <Dust />
      <Skeleton engine={engine} />
      <Currents engine={engine} />
      <Particles engine={engine} />
      <Cores engine={engine} />
      <Sparks engine={engine} />
      <WindStreams engine={engine} />
      <GravityLayer engine={engine} />
      <CounterpointLayer engine={engine} />
      <Skywriter engine={engine} />
      {selected != null && shape && <Attractor engine={engine} index={selected} shape={shape} />}
      <Labels engine={engine} />
      <CameraRig engine={engine} />
    </>
  )
}

export function Scene({ sky }: { sky: Sky }) {
  const select = useUI((s) => s.select)
  useEffect(() => {
    if (clock.live || clock.hour < firstHour(sky)) clock.hour = lastHour(sky)
  }, [sky])
  return (
    <Canvas
      className="scene"
      camera={{ position: [0, 7, 34], fov: 42, near: 0.1, far: 1200 }}
      dpr={[1, 2]}
      gl={{ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
      onPointerMissed={() => select(null)}
    >
      <color attach="background" args={['#0c0a08']} />
      <World sky={sky} />
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        autoRotateSpeed={0.25}
        minDistance={2.5}
        maxDistance={90}
        enablePan={false}
      />
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur intensity={1.15} luminanceThreshold={0.16} luminanceSmoothing={0.35} radius={0.75} />
        <Vignette eskil={false} offset={0.25} darkness={0.72} />
        <Noise opacity={0.035} premultiply />
      </EffectComposer>
    </Canvas>
  )
}
