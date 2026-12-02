import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { clock, useUI } from '../state'
import { priceAt } from '../lib/sky'
import type { Engine } from './engine'

/**
 * Skywriting: the flock writes its own ticker. Every so often the token that
 * moved most in the last hour sends out starlings in its own colour; they
 * form its symbol and its move across the sky, hold for a few breaths, and
 * fray back home. A very large live trade gets a short skywrite of its own.
 */

const MAX = 3200
const OUT = 1.8 // seconds to fly out
const HOLD = 3.4 // seconds spelled
const BACK = 2.0 // seconds to fray home
const GAP = 22 // seconds between ticker writes

const vertex = /* glsl */ `
  attribute vec2 aGlyph;
  attribute vec4 aSeed;
  uniform vec3 uOrigin;
  uniform vec3 uCenter;
  uniform vec3 uRight;
  uniform vec3 uUp;
  uniform float uScale;
  uniform float uT;
  uniform float uPixel;
  uniform float uTime;
  varying float vAlpha;
  varying float vSeed;

  float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

  void main() {
    // Each bird leaves and returns at its own moment, so the letters
    // assemble and fray rather than snap.
    float lag = aSeed.w * 0.9;
    float tOut = ease((uT - lag) / ${OUT.toFixed(1)});
    float tBack = ease((uT - ${(OUT + HOLD).toFixed(1)} - lag * 0.8) / ${BACK.toFixed(1)});
    vec3 target = uCenter + (uRight * aGlyph.x + uUp * aGlyph.y) * uScale;
    // Hold: a gentle shimmer, like birds keeping station.
    target += (uRight * sin(uTime * 2.1 + aSeed.x * 31.0) + uUp * cos(uTime * 1.7 + aSeed.y * 23.0)) * 0.035 * uScale;
    // The flight path bows sideways, so birds stream rather than travel in lines.
    vec3 bow = normalize(cross(target - uOrigin + 1e-3, uUp + vec3(0.001))) * (aSeed.z - 0.5) * 3.0;
    vec3 outward = mix(uOrigin, target, tOut) + bow * sin(3.14159 * tOut) * (1.0 - tBack);
    vec3 home = uOrigin + (vec3(aSeed.x, aSeed.y, aSeed.z) - 0.5) * 1.2;
    vec3 p = mix(outward, home, tBack) + bow * 0.6 * sin(3.14159 * tBack);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vAlpha = smoothstep(0.0, 0.25, uT - lag) * (1.0 - tBack * tBack);
    vSeed = aSeed.y;
    gl_PointSize = uPixel * (0.55 + 0.6 * aSeed.x) / max(0.1, -mv.z);
  }
`
const fragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.0, r) * vAlpha * (0.7 + 0.3 * vSeed);
    gl_FragColor = vec4(uColor * a * 2.2, a);
  }
`

/** Points sampled from text drawn on a canvas, centred, height 1. */
function glyphPoints(text: string, n: number) {
  const W = 1400
  const H = 220
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.font = '700 150px "Schibsted Grotesk", system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, W / 2, H / 2 + 6)
  const data = g.getImageData(0, 0, W, H).data
  const hits: [number, number][] = []
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) if (data[(y * W + x) * 4 + 3] > 128) hits.push([x, y])
  if (!hits.length) return new Float32Array(n * 2)
  // Measure the ink so the word is centred whatever its length.
  let minX = W
  let maxX = 0
  for (const [x] of hits) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
  }
  const cx = (minX + maxX) / 2
  const out = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    const [x, y] = hits[Math.floor((i / n) * hits.length + Math.random() * (hits.length / n)) % hits.length]
    out[i * 2] = (x - cx) / 150
    out[i * 2 + 1] = -(y - H / 2) / 150
  }
  return out
}

function fmtMove(pct: number) {
  return `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`
}

export function Skywriter({ engine }: { engine: Engine }) {
  const camera = useThree((s) => s.camera)
  const job = useRef<{ index: number; start: number; color: THREE.Color } | null>(null)
  const nextAt = useRef(6)
  const rotation = useRef(0)
  const lastBigTrade = useRef(0)

  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3))
    g.setAttribute('aGlyph', new THREE.BufferAttribute(new Float32Array(MAX * 2), 2))
    const seed = new Float32Array(MAX * 4)
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random()
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
    g.setDrawRange(0, 0)
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
    const m = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uOrigin: { value: new THREE.Vector3() },
        uCenter: { value: new THREE.Vector3() },
        uRight: { value: new THREE.Vector3(1, 0, 0) },
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uScale: { value: 3 },
        uT: { value: 99 },
        uPixel: { value: 60 },
        uTime: { value: 0 },
        uColor: { value: new THREE.Color('#fff1d2') },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [])

  /** Write `text` with starlings from token `index`. */
  const write = (index: number, text: string, now: number) => {
    const t = engine.sky.tokens[index]
    // More traders, more birds: the letters are as thick as the crowd.
    const n = Math.round(Math.min(MAX, 1600 + Math.sqrt(Math.max(0, t.traders_24h)) * 20))
    ;(geometry.attributes.aGlyph as THREE.BufferAttribute).set(glyphPoints(text, n))
    geometry.attributes.aGlyph.needsUpdate = true
    geometry.setDrawRange(0, n)
    job.current = { index, start: now, color: engine.baseColors[index].clone() }
    material.uniforms.uColor.value.copy(engine.baseColors[index]).lerp(new THREE.Color('#fff1d2'), 0.35)
  }

  // The ticker's subject: the biggest movers over the hour under the
  // playhead, taken in turn so one token can't hog the sky.
  const pick = () => {
    const sky = engine.sky
    const h = Math.floor(clock.hour)
    const moves: { i: number; pct: number }[] = []
    sky.tokens.forEach((t, i) => {
      if (engine.presence(i) < 0.5) return
      const now = priceAt(t, h)
      const before = priceAt(t, h - 1)
      if (now && before) moves.push({ i, pct: (now / before - 1) * 100 })
    })
    moves.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    const top = moves.slice(0, 8).filter((m) => Math.abs(m.pct) >= 0.2)
    if (!top.length) return null
    const m = top[rotation.current++ % top.length]
    return { index: m.i, text: `${sky.tokens[m.i].symbol} ${fmtMove(m.pct)}` }
  }

  useEffect(() => {
    // Fonts must be ready before the first word is sampled.
    void document.fonts?.ready
  }, [])

  const basis = useMemo(() => ({ r: new THREE.Vector3(), u: new THREE.Vector3(), f: new THREE.Vector3(), o: new THREE.Vector3() }), [])

  useFrame(({ clock: c, size, viewport }) => {
    const now = c.elapsedTime
    const on = useUI.getState().showSky
    material.uniforms.uTime.value = now
    material.uniforms.uPixel.value = (size.height / 900) * 64 * viewport.dpr

    // A very large live trade writes itself, at most every 10 seconds.
    if (on && clock.live && now - lastBigTrade.current > 10 && (!job.current || now - job.current.start > OUT + HOLD + BACK)) {
      const big = clock.recentBig
      if (big && performance.now() / 1000 - big.seenAt < 2) {
        lastBigTrade.current = now
        clock.recentBig = null
        write(big.index, `${engine.sky.tokens[big.index].symbol} ${big.buy ? 'BUY' : 'SELL'} ${fmtK(big.usd)}`, now)
        nextAt.current = Math.max(nextAt.current, now + GAP / 2)
      }
    }
    if (on && now >= nextAt.current && (!job.current || now - job.current.start > OUT + HOLD + BACK)) {
      const p = pick()
      if (p) write(p.index, p.text, now)
      nextAt.current = now + GAP
    }

    const j = job.current
    if (!j) return
    const t = now - j.start
    material.uniforms.uT.value = t
    if (t > OUT + HOLD + BACK + 1.2) {
      job.current = null
      geometry.setDrawRange(0, 0)
      return
    }
    // Write facing the camera, a little above the flock's middle.
    basis.f.set(0, 0, -1).applyQuaternion(camera.quaternion)
    basis.r.set(1, 0, 0).applyQuaternion(camera.quaternion)
    basis.u.set(0, 1, 0).applyQuaternion(camera.quaternion)
    const dist = camera.position.length()
    material.uniforms.uCenter.value.copy(camera.position).addScaledVector(basis.f, dist * 0.55).addScaledVector(basis.u, dist * 0.06)
    material.uniforms.uRight.value.copy(basis.r)
    material.uniforms.uUp.value.copy(basis.u)
    material.uniforms.uScale.value = dist * 0.045
    engine.world(j.index, basis.o)
    material.uniforms.uOrigin.value.copy(basis.o)
  })

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />
}

function fmtK(usd: number) {
  if (usd >= 1e6) return `${(usd / 1e6).toFixed(1)}M`
  if (usd >= 1e3) return `${Math.round(usd / 1e3)}K`
  return `${Math.round(usd)}`
}
