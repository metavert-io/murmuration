/** Small line icons, drawn for this piece. 18px, stroke = currentColor. */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

export function Icon({ name }: { name: string }) {
  const body = (() => {
    switch (name) {
      case 'skeleton':
        return (
          <>
            <path {...P} d="M9 16V9M9 9L4.5 5M9 9l4.5-4M9 12l3.5 1.5M4.5 5l-2-1M13.5 5l2-1.5" />
            <circle cx="9" cy="9" r="1.3" fill="currentColor" />
          </>
        )
      case 'currents':
        return (
          <>
            <path {...P} d="M3 13c2-7 10-7 12 0" />
            <circle cx="3" cy="13" r="1.4" fill="currentColor" />
            <circle cx="15" cy="13" r="1.4" fill="currentColor" />
          </>
        )
      case 'first-wing':
        return <path {...P} d="M3 11l6-6 6 6M5.5 15l3.5-3.5 3.5 3.5" />
      case 'gravity':
        return (
          <>
            <circle {...P} cx="9" cy="9" r="6.5" opacity="0.45" />
            <circle {...P} cx="9" cy="9" r="3.8" opacity="0.75" />
            <circle cx="9" cy="9" r="1.6" fill="currentColor" />
          </>
        )
      case 'counterpoint':
        return (
          <>
            <path {...P} d="M1.5 9c2-5 4-5 6 0s4 5 6 0 2.5-3 3-2" />
            <path {...P} d="M1.5 9c2 5 4 5 6 0s4-5 6 0 2.5 3 3 2" opacity="0.55" />
          </>
        )
      case 'skywriting':
        return (
          <>
            <path {...P} d="M2 12c2.5-6 5-6 6.5-2.5S12 13 16 6" />
            <circle cx="4" cy="5" r="0.9" fill="currentColor" />
            <circle cx="7" cy="3.6" r="0.9" fill="currentColor" />
            <circle cx="10.2" cy="4.4" r="0.9" fill="currentColor" />
          </>
        )
      case 'notes':
        return <path {...P} d="M4 4.5h10M4 8h10M4 11.5h7M4 15h5" />
      case 'read':
        return (
          <>
            <path {...P} d="M1.8 9S4.5 4 9 4s7.2 5 7.2 5-2.7 5-7.2 5S1.8 9 1.8 9z" />
            <circle {...P} cx="9" cy="9" r="2.2" />
          </>
        )
      case 'sound':
        return <path {...P} d="M3 7v4h2.5L9 14V4L5.5 7H3zM12 6.5a3.5 3.5 0 010 5M14 4.5a6.5 6.5 0 010 9" />
      case 'postcard':
        return (
          <>
            <rect {...P} x="2" y="4" width="14" height="10" rx="1" />
            <path {...P} d="M4.5 11.5l3-3 2.5 2.5 1.5-1.5 2 2" />
          </>
        )
      case 'wallet':
        return (
          <>
            <path {...P} d="M2.5 5.5h12a1 1 0 011 1v7a1 1 0 01-1 1h-12a1 1 0 01-1-1v-8a1.5 1.5 0 011.5-1.5h9" />
            <circle cx="12.3" cy="10" r="1.1" fill="currentColor" />
          </>
        )
      case 'plus':
        return <path {...P} d="M9 3.5v11M3.5 9h11" />
      case 'minus':
        return <path {...P} d="M3.5 9h11" />
      case 'fit':
        return <path {...P} d="M3 7V3h4M15 7V3h-4M3 11v4h4M15 11v4h-4" />
      case 'info':
        return (
          <>
            <circle {...P} cx="9" cy="9" r="7" />
            <path {...P} d="M9 8v4.5" />
            <circle cx="9" cy="5.6" r="0.9" fill="currentColor" />
          </>
        )
      default:
        return null
    }
  })()
  return (
    <svg className="icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {body}
    </svg>
  )
}
