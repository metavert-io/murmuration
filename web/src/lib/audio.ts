import type { LiveTrade, Token } from '../types'

/**
 * The flock, heard. Each live trade plucks a note: the token's tide picks the
 * scale degree, buys sound an octave above sells, size sets loudness. Under
 * it a low drone opens as the flock's synchrony rises.
 */
const SCALE = [0, 2, 4, 7, 9] // major pentatonic, in semitones

class Sound {
  ctx: AudioContext | null = null
  master: GainNode | null = null
  droneFilter: BiquadFilterNode | null = null
  last = 0
  notes = 0

  droneGain: GainNode | null = null

  /** Sound on: the context, the drone and the trade notes. */
  start() {
    this.ensure()
    void this.ctx!.resume()
    this.droneGain?.gain.setTargetAtTime(0.06, this.ctx!.currentTime, 0.5)
  }

  /** Make the audio graph without letting the drone speak. */
  ensure() {
    if (this.ctx) return
    const ctx = new AudioContext()
    const master = ctx.createGain()
    master.gain.value = 0.55
    const verb = this.reverb(ctx)
    master.connect(ctx.destination)
    master.connect(verb.input)
    verb.connect(ctx.destination)

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 260
    filter.Q.value = 4
    const dg = ctx.createGain()
    dg.gain.value = 0
    this.droneGain = dg
    for (const f of [55, 82.4, 110.3]) {
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.frequency.value = f
      o.detune.value = (Math.random() - 0.5) * 12
      o.connect(filter)
      o.start()
    }
    filter.connect(dg)
    dg.connect(master)
    this.ctx = ctx
    this.master = master
    this.droneFilter = filter
  }

  stop() {
    if (this.ctx && this.droneGain) this.droneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2)
    // Let the drone fade, then rest the context.
    setTimeout(() => {
      if (!this.playing) void this.ctx?.suspend()
    }, 600)
  }

  /** True while Sound is on or a duet is playing. */
  playing = false
  private duetUntil = 0

  private reverb(ctx: AudioContext) {
    const len = ctx.sampleRate * 2.8
    const buf = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c)
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6)
    }
    const conv = ctx.createConvolver()
    conv.buffer = buf
    const g = ctx.createGain()
    g.gain.value = 0.35
    conv.connect(g)
    return Object.assign(g, { input: conv }) as GainNode & { input: ConvolverNode }
  }

  /** Synchrony 0..1 opens the drone's filter. */
  sync(r: number) {
    if (!this.ctx || !this.droneFilter) return
    this.droneFilter.frequency.setTargetAtTime(160 + 1400 * r * r, this.ctx.currentTime, 0.8)
  }

  /** A falling arpeggio for the First Wing ripple: the k-th follower to echo. */
  chime(k: number, delay: number) {
    const ctx = this.ctx
    if (!ctx || !this.master || ctx.state !== 'running') return
    const at = ctx.currentTime + delay
    const degree = 14 - Math.min(14, k)
    const semis = SCALE[degree % SCALE.length] + 12 * Math.floor(degree / SCALE.length)
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = 220 * Math.pow(2, semis / 12)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(0.12, at + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, at + 1.6)
    o.connect(g)
    g.connect(this.master)
    o.start(at)
    o.stop(at + 1.8)
  }

  /** Two voices following two traces over `seconds`: hear them move together, or apart. */
  duet(a: number[], b: number[], seconds: number, soundOn: boolean) {
    this.ensure()
    const ctx = this.ctx!
    void ctx.resume()
    if (!this.master) return
    // With Sound off, rest the context again once the duet has played.
    this.duetUntil = Date.now() + seconds * 1000 + 300
    if (!soundOn) {
      setTimeout(() => {
        if (!this.playing && Date.now() >= this.duetUntil) void ctx.suspend()
      }, seconds * 1000 + 400)
    }
    const now = ctx.currentTime + 0.05
    const voice = (tr: number[], base: number, pan: number) => {
      const o = ctx.createOscillator()
      o.type = 'triangle'
      const g = ctx.createGain()
      const p = ctx.createStereoPanner()
      p.pan.value = pan
      const max = Math.max(1e-6, ...tr.map(Math.abs))
      const step = seconds / tr.length
      tr.forEach((v, i) => {
        // A fifth either side of the base note, following the trace.
        o.frequency.setValueAtTime(base * Math.pow(2, ((v / max) * 7) / 12), now + i * step)
      })
      g.gain.setValueAtTime(0, now)
      g.gain.linearRampToValueAtTime(0.09, now + 0.3)
      g.gain.setValueAtTime(0.09, now + seconds - 0.4)
      g.gain.linearRampToValueAtTime(0, now + seconds)
      o.connect(g)
      g.connect(p)
      p.connect(this.master!)
      o.start(now)
      o.stop(now + seconds + 0.1)
    }
    voice(a, 330, -0.6)
    voice(b, 220, 0.6)
  }

  trade(t: Token, tr: LiveTrade) {
    const ctx = this.ctx
    if (!ctx || !this.master || ctx.state !== 'running') return
    // At most a dozen notes a second, so a busy pool can't drown the rest.
    const now = ctx.currentTime
    if (now - this.last > 1) {
      this.last = now
      this.notes = 0
    }
    if (++this.notes > 12) return

    const degree = t.tide ? (t.tide[1] > 0 ? 3 : 1) + t.tide[0] : Math.round(Math.max(0, t.beta ?? 0.5) * 4)
    const semis = SCALE[degree % SCALE.length] + 12 * Math.floor(degree / SCALE.length) + (tr.buy ? 12 : 0)
    const freq = 196 * Math.pow(2, semis / 12)
    const loud = Math.min(1, Math.log10(Math.max(1, tr.usd)) / 5)

    const o = ctx.createOscillator()
    o.type = 'triangle'
    o.frequency.value = freq
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 900 + 3000 * loud
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, now)
    g.gain.linearRampToValueAtTime(0.05 + 0.18 * loud, now + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.6 + loud * 1.4)
    const p = ctx.createStereoPanner()
    p.pan.value = Math.max(-1, Math.min(1, (Math.random() - 0.5) * 1.6))
    o.connect(f)
    f.connect(g)
    g.connect(p)
    p.connect(this.master)
    o.start(now)
    o.stop(now + 2.2)
  }
}

export const sound = new Sound()
