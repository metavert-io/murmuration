import * as THREE from 'three'
import type { Sky } from '../types'
import { clock, useUI } from '../state'
import { phaseAt, positionAt, tokenColor, tokenSize } from '../lib/sky'

/**
 * Per-token values the shaders read, packed into N x 1 float textures and
 * rewritten every frame: position + presence, a lagged position (so the
 * flock streams when it turns), colour, and meta (pulse, focus, size, flash).
 */
export class Engine {
  sky: Sky
  n: number
  pos: Float32Array
  prev: Float32Array
  color: Float32Array
  meta: Float32Array
  posTex: THREE.DataTexture
  prevTex: THREE.DataTexture
  colorTex: THREE.DataTexture
  metaTex: THREE.DataTexture
  sizes: number[]
  baseColors: THREE.Color[]
  /** Focus per token, eased toward its target each frame. */
  focus: Float32Array
  /** First Wing altitude per token (NaN = not ranked): vanguards high, echoes low. */
  altitude: Float32Array
  private v = new THREE.Vector4()

  constructor(sky: Sky) {
    this.sky = sky
    this.n = sky.tokens.length
    const w = Math.max(1, this.n)
    const tex = (a: Float32Array) => {
      const t = new THREE.DataTexture(a, w, 1, THREE.RGBAFormat, THREE.FloatType)
      t.minFilter = t.magFilter = THREE.NearestFilter
      t.needsUpdate = true
      return t
    }
    this.pos = new Float32Array(w * 4)
    this.prev = new Float32Array(w * 4)
    this.color = new Float32Array(w * 4)
    this.meta = new Float32Array(w * 4)
    this.posTex = tex(this.pos)
    this.prevTex = tex(this.prev)
    this.colorTex = tex(this.color)
    this.metaTex = tex(this.meta)
    this.sizes = sky.tokens.map(tokenSize)
    this.baseColors = sky.tokens.map((t) => tokenColor(t))
    this.focus = new Float32Array(w).fill(1)
    this.altitude = new Float32Array(w).fill(NaN)
    const wind = sky.wind
    if (wind && wind.tokens.length > 1) {
      for (const t of wind.tokens) {
        // By rank, so the ladder is evenly spaced and a single outlier can't flatten it.
        this.altitude[t.index] = (1 - (2 * (t.rank - 1)) / (wind.tokens.length - 1)) * 7
      }
    }
    // Alpha carries the depth of each token's gravity well (top-10 share).
    const depth = new Map((sky.gravity?.wells ?? []).map((w) => [w.index, w.top10 ?? 0]))
    this.baseColors.forEach((c, i) => {
      this.color[i * 4] = c.r
      this.color[i * 4 + 1] = c.g
      this.color[i * 4 + 2] = c.b
      this.color[i * 4 + 3] = depth.get(i) ?? 0
    })
    this.colorTex.needsUpdate = true
    this.update(clock.hour, 0, null, [], 0)
  }

  /**
   * @param focusSet tokens to keep bright; everything else dims. Empty = all bright.
   */
  update(hour: number, time: number, focusSet: Set<number> | null, _unused: number[], dt: number) {
    const { sky } = this
    // The lag: where the flock was a little earlier in the replay.
    const lagHours = clock.playing ? Math.min(10, clock.speed * 0.45) : 0
    // Ease the First Wing tilt toward its toggle.
    const want = useUI.getState().showWind && sky.wind ? 1 : 0
    clock.wind += (want - clock.wind) * (dt > 0 ? 1 - Math.exp(-dt * 2.2) : 1)
    const tilt = clock.wind * clock.wind * (3 - 2 * clock.wind)
    const wantG = useUI.getState().showGravity && sky.gravity ? 1 : 0
    clock.gravity += (wantG - clock.gravity) * (dt > 0 ? 1 - Math.exp(-dt * 1.8) : 1)
    // Ripples whose moment has come light their token.
    if (clock.ripples.length) {
      clock.ripples = clock.ripples.filter((r) => {
        if (time < r.at) return true
        clock.flash[r.index] = 0
        return false
      })
    }
    for (let i = 0; i < this.n; i++) {
      positionAt(sky, i, hour, this.v)
      const alt = this.altitude[i]
      if (tilt > 0) {
        if (Number.isNaN(alt)) this.v.w *= 1 - 0.75 * tilt
        else this.v.y += (alt - this.v.y) * tilt
      }
      this.pos.set([this.v.x, this.v.y, this.v.z, this.v.w], i * 4)
      positionAt(sky, i, hour - lagHours, this.v)
      if (tilt > 0 && !Number.isNaN(alt)) this.v.y += (alt - this.v.y) * tilt
      // Ease the lagged copy so it is smooth even when paused.
      const k = 1 - Math.exp(-dt * 3)
      for (let c = 0; c < 3; c++) {
        const target = lagHours > 0 ? this.v.getComponent(c) : this.pos[i * 4 + c]
        this.prev[i * 4 + c] += (target - this.prev[i * 4 + c]) * (dt > 0 ? k : 1)
      }
      this.prev[i * 4 + 3] = this.pos[i * 4 + 3]

      const ph = phaseAt(sky.tokens[i], hour)
      // One shared beat: tokens in the same phase of their swell blink together.
      const pulse = ph == null ? 0.55 : 0.5 + 0.5 * Math.cos(ph - time * 1.7)
      const want = !focusSet || focusSet.size === 0 || focusSet.has(i) ? 1 : 0.14
      this.focus[i] += (want - this.focus[i]) * (dt > 0 ? 1 - Math.exp(-dt * 5) : 1)
      clock.flash[i] += dt
      const flash = Math.exp(-clock.flash[i] * 2.5)
      this.meta[i * 4] = pulse
      this.meta[i * 4 + 1] = this.focus[i]
      this.meta[i * 4 + 2] = this.sizes[i]
      this.meta[i * 4 + 3] = flash
    }
    this.posTex.needsUpdate = true
    this.prevTex.needsUpdate = true
    this.metaTex.needsUpdate = true
  }

  /** World position of token i right now. */
  world(i: number, out: THREE.Vector3) {
    return out.set(this.pos[i * 4], this.pos[i * 4 + 1], this.pos[i * 4 + 2])
  }
  presence(i: number) {
    return this.pos[i * 4 + 3]
  }
}
