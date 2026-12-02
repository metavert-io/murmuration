// "More" on the project page: opens a modal with the concept's video, what it
// reveals, how it's found and the mathematics. The words come from
// /concepts.json, the same file the app's info cards read.

let concepts = null
const load = () => {
  if (!concepts) {
    const p = fetch('/concepts.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => new Map(j.concepts.map((c) => [c.id, c])))
    // A failed load is forgotten, so the next click tries again.
    p.catch(() => {
      if (concepts === p) concepts = null
    })
    concepts = p
  }
  return concepts
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}

let lastFocus = null

function close(back) {
  back.classList.add('cm-leaving')
  setTimeout(() => back.remove(), 200)
  document.documentElement.style.overflow = ''
  lastFocus?.focus()
}

async function open(id) {
  let c
  try {
    c = (await load()).get(id)
  } catch {
    return
  }
  if (!c) return
  lastFocus = document.activeElement
  const back = el('div', 'cm-back')
  const box = el('div', 'cm')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.setAttribute('aria-labelledby', 'cm-title')
  const x = el('button', 'cm-close', '✕')
  x.type = 'button'
  x.setAttribute('aria-label', 'Close')
  x.onclick = () => close(back)
  box.append(x, el('p', 'cm-eyebrow', c.title))
  const h = el('h2', 'cm-line', c.line)
  h.id = 'cm-title'
  box.append(h)
  if (c.video) {
    const v = el('video', 'cm-video')
    Object.assign(v, { src: c.video, autoplay: true, loop: true, muted: true, playsInline: true })
    if (c.poster) v.poster = c.poster
    v.setAttribute('aria-label', `An animation of ${c.title.toLowerCase()}`)
    v.onerror = () => v.remove()
    box.append(v)
  }
  box.append(el('p', 'cm-poem', c.poem))
  box.append(el('h3', 'cm-h', 'What it reveals'), el('p', 'cm-p', c.reveals))
  box.append(el('h3', 'cm-h', 'How it’s found'), el('p', 'cm-p', c.analysis))
  const math = el('div', 'cm-math')
  math.append(el('h3', 'cm-h', 'The mathematics'))
  for (const para of c.math.split('\n\n')) math.append(el('p', 'cm-p', para))
  box.append(math)
  const go = el('a', 'btn btn--primary cm-go', 'See it in the sky')
  go.href = '/sky?info=' + encodeURIComponent(id)
  box.append(go)
  back.append(box)
  back.addEventListener('click', (e) => e.target === back && close(back))
  back.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close(back)
    if (e.key === 'Tab') {
      // Keep focus inside the modal.
      const f = [...box.querySelectorAll('button, a[href], video')]
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  })
  document.body.append(back)
  document.documentElement.style.overflow = 'hidden'
  x.focus()
}

// Hover a concept's still and its animation plays in place; on a touch
// screen, a tap does the same. Each video loads only when first wanted.
const touch = matchMedia('(hover: none)').matches
for (const img of document.querySelectorAll('.concept img.frame__img')) {
  const box = img.parentElement
  const id = (img.getAttribute('src').match(/explainers\/([\w-]+)\.jpg/) || [])[1]
  if (!id) continue
  let v = null
  const play = () => {
    if (!v) {
      v = document.createElement('video')
      Object.assign(v, { src: `/explainers/${id}.mp4`, muted: true, loop: true, playsInline: true, preload: 'auto' })
      v.className = 'concept__video'
      v.setAttribute('aria-hidden', 'true')
      box.append(v)
    }
    box.classList.add('is-playing')
    v.play().catch(() => {})
  }
  const stop = () => {
    v?.pause()
    box.classList.remove('is-playing')
  }
  if (touch) {
    box.addEventListener('click', () => (box.classList.contains('is-playing') ? stop() : play()))
  } else {
    box.addEventListener('mouseenter', play)
    box.addEventListener('mouseleave', stop)
    // A click on the moving picture opens the full story.
    box.dataset.concept = id
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-concept]')
  if (b) {
    e.preventDefault()
    void open(b.dataset.concept)
  }
})
