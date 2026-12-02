import { useEffect } from 'react'
import { camera } from '../state'
import { Icon } from './icons'

/** Closer, further, and back to the whole flock. The mouse wheel still works too. */
export function ZoomControls() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return
      if (e.key === '+' || e.key === '=') camera.zoom *= 0.75
      if (e.key === '-' || e.key === '_') camera.zoom *= 1.33
      if (e.key === '0') camera.reset = true
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="zoom" role="group" aria-label="Zoom">
      <button className="zoom-btn" onClick={() => (camera.zoom *= 0.7)} aria-label="Zoom in (+)" title="Closer (+)">
        <Icon name="plus" />
      </button>
      <button className="zoom-btn" onClick={() => (camera.zoom *= 1.43)} aria-label="Zoom out (−)" title="Further (−)">
        <Icon name="minus" />
      </button>
      <button className="zoom-btn" onClick={() => (camera.reset = true)} aria-label="Whole flock (0)" title="Whole flock (0)">
        <Icon name="fit" />
      </button>
    </div>
  )
}
