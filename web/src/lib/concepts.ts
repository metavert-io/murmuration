import { useEffect, useState } from 'react'

export interface Concept {
  id: string
  title: string
  line: string
  poem: string
  reveals: string
  analysis: string
  math: string
  video: string | null
  poster: string | null
}

let cache: Promise<Map<string, Concept>> | null = null

/** The shared words for every concept (also used by the project page). */
export function loadConcepts() {
  if (!cache) {
    const p = fetch('/concepts.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { concepts: Concept[] }) => new Map(j.concepts.map((c) => [c.id, c])))
    // A failed load is forgotten, so the next ⓘ tries again.
    p.catch(() => {
      if (cache === p) cache = null
    })
    cache = p
  }
  return cache
}

export function useConcept(id: string | null) {
  const [c, setC] = useState<Concept | null>(null)
  useEffect(() => {
    let alive = true
    if (!id) return
    loadConcepts()
      .then((m) => alive && setC(m.get(id) ?? null))
      .catch(() => alive && setC(null))
    return () => {
      alive = false
    }
  }, [id])
  return id ? c : null
}
