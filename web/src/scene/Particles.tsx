import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { clock } from '../state'
import type { Engine } from './engine'

/**
 * The starlings. Every token is attended by a cloud of particles, more for
 * tokens with more traders. Each particle orbits its token, trails behind it
 * when the flock turns, and brightens on the token's beat and on each trade.
 */
const vertex = /* glsl */ `
  attribute float aToken;
  attribute vec4 aSeed;
  uniform sampler2D uPos;
  uniform sampler2D uPrev;
  uniform sampler2D uColor;
  uniform sampler2D uMeta;
  uniform float uTime;
  uniform float uPixel;
  uniform float uGravity;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    ivec2 at = ivec2(int(aToken), 0);
    vec4 p = texelFetch(uPos, at, 0);
    vec4 q = texelFetch(uPrev, at, 0);
    vec4 c = texelFetch(uColor, at, 0);
    vec4 m = texelFetch(uMeta, at, 0);
    float size = m.z;

    // Trailing birds sit further back along the turn.
    vec3 center = mix(p.xyz, q.xyz, pow(aSeed.w, 0.7));

    vec3 dir = normalize(aSeed.xyz - 0.5 + 1e-4);
    vec3 axis = normalize(cross(dir, normalize(vec3(0.31, 1.0, 0.17) + aSeed.zxy * 0.4)));
    float speed = 0.12 + 0.45 * fract(aSeed.w * 7.31);
    float ang = uTime * speed + aSeed.w * 6.2831;
    float ca = cos(ang), sa = sin(ang);
    vec3 r = dir * ca + cross(axis, dir) * sa + axis * dot(axis, dir) * (1.0 - ca);

    float reach = pow(fract(aSeed.x * 3.7 + aSeed.y), 2.0);
    float shell = size * (1.6 + 15.0 * reach);
    shell *= 0.85 + 0.3 * sin(uTime * 0.6 + aSeed.y * 12.0);
    // Gravity: a token held in few hands pulls its starlings into a tight well.
    shell *= 1.0 - 0.72 * uGravity * smoothstep(0.15, 0.85, c.a);
    vec3 wob = size * 0.9 * vec3(
      sin(uTime * 0.9 + aSeed.y * 17.0),
      sin(uTime * 0.7 + aSeed.z * 13.0),
      sin(uTime * 0.8 + aSeed.x * 11.0));
    vec3 world = center + r * shell + wob;
    // One shared wind: birds that are near each other drift the same way,
    // whichever token they belong to, so the clouds stream together.
    vec3 w = world * 0.16;
    vec3 flow = vec3(
      sin(w.y * 1.7 + uTime * 0.23) + sin(w.z * 2.3 - uTime * 0.17),
      sin(w.z * 1.9 + uTime * 0.19) * 0.6,
      sin(w.x * 2.1 + uTime * 0.21) + sin(w.y * 1.3 - uTime * 0.13));
    world += flow * (0.25 + 1.6 * reach);

    vec4 mv = modelViewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mv;
    float beat = 0.35 + 0.65 * m.x;
    float flash = m.w;
    vColor = c.rgb * (0.8 + 0.6 * flash);
    vAlpha = p.w * m.y * (0.16 + 0.45 * beat + 0.8 * flash) * (0.55 + 0.45 * fract(aSeed.z * 5.1)) * (1.0 - 0.45 * reach);
    gl_PointSize = uPixel * (0.45 + 1.0 * fract(aSeed.y * 9.7)) / max(0.1, -mv.z);
  }
`

const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.0, r);
    gl_FragColor = vec4(vColor * a, a * vAlpha);
  }
`

export function Particles({ engine }: { engine: Engine }) {
  const { geometry, material } = useMemo(() => {
    const counts = engine.sky.tokens.map((t) =>
      Math.round(Math.min(900, 90 + Math.sqrt(Math.max(0, t.traders_24h)) * 9) + (t.role === 'sun' ? 900 : 0)),
    )
    const total = counts.reduce((a, b) => a + b, 0)
    const token = new Float32Array(total)
    const seed = new Float32Array(total * 4)
    let k = 0
    counts.forEach((c, i) => {
      for (let j = 0; j < c; j++, k++) {
        token[k] = i
        seed[k * 4] = Math.random()
        seed[k * 4 + 1] = Math.random()
        seed[k * 4 + 2] = Math.random()
        seed[k * 4 + 3] = Math.random()
      }
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3))
    g.setAttribute('aToken', new THREE.BufferAttribute(token, 1))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
    const m = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uPos: { value: engine.posTex },
        uPrev: { value: engine.prevTex },
        uColor: { value: engine.colorTex },
        uMeta: { value: engine.metaTex },
        uTime: { value: 0 },
        uPixel: { value: 60 },
        uGravity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return { geometry: g, material: m }
  }, [engine])

  useFrame(({ clock: c, size, viewport }) => {
    material.uniforms.uTime.value = c.elapsedTime
    material.uniforms.uGravity.value = clock.gravity
    material.uniforms.uPixel.value = (size.height / 900) * 70 * viewport.dpr
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}
