import { useEffect, useRef, useState } from 'react'
import { useUI } from '../state'
import { useConcept } from '../lib/concepts'

function Paragraphs({ text }: { text: string }) {
  return (
    <>
      {text.split('\n\n').map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </>
  )
}

/** What a part of the sky means: first as a picture, then as finance, then (on request) as mathematics. */
export function InfoModal() {
  const id = useUI((s) => s.info)
  const setInfo = useUI((s) => s.setInfo)
  const c = useConcept(id)
  const [deep, setDeep] = useState(false)
  const [videoOk, setVideoOk] = useState(true)
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setDeep(false)
    setVideoOk(true)
    if (!id) return
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setInfo(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, setInfo])

  if (!id || !c) return null
  return (
    <div className="modal-backdrop" onClick={() => setInfo(null)}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button ref={close} className="btn btn-icon modal-close" onClick={() => setInfo(null)} aria-label="Close">
          ✕
        </button>
        <p className="eyebrow">{c.title}</p>
        <h2 id="info-title" className="modal-line">
          {c.line}
        </h2>
        {c.video && videoOk && (
          <video
            className="modal-video"
            src={c.video}
            poster={c.poster ?? undefined}
            autoPlay
            loop
            muted
            playsInline
            onError={() => setVideoOk(false)}
          />
        )}
        <div className="modal-text">
          <p className="modal-poem">{c.poem}</p>
          <h3>What it reveals</h3>
          <p>{c.reveals}</p>
          <h3>How it's found</h3>
          <p>{c.analysis}</p>
          <button className="btn modal-deeper" aria-expanded={deep} onClick={() => setDeep((d) => !d)}>
            {deep ? 'Less' : 'The mathematics, a little deeper'}
          </button>
          {deep && (
            <div className="modal-math">
              <Paragraphs text={c.math} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
