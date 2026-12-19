const PROJECT_PATH = /^\/project\/[^/]+\/?$/
const HEADER_HEIGHT = 64
let revealCard = false
let current: ViewTransition | undefined

function morph(kind: 'open' | 'close', update: () => void) {
  const root = document.documentElement
  if (
    !document.startViewTransition ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    update()
    return
  }
  root.dataset.projectMorph = kind
  root.removeAttribute('data-project-scrolled')
  const transition = document.startViewTransition(update)
  current = transition
  transition.ready.catch(() => {})
  transition.finished.finally(() => {
    if (current === transition) current = undefined
  })
  return transition
}

function clearMorph() {
  document
    .querySelectorAll<HTMLElement>('.project-card[data-morph]')
    .forEach((card) => delete card.dataset.morph)
}

function setup(card: HTMLAnchorElement) {
  const dialog = document.getElementById(card.dataset.dialog!)
  if (!(dialog instanceof HTMLDialogElement)) return
  let closing = false

  const close = async () => {
    if (closing) return
    closing = true
    await morph('close', () => {
      dialog.close()
      card.dataset.morph = ''
    })?.finished
    if (!current) clearMorph()
  }

  const preload = () => {
    const preview = dialog.querySelector<HTMLImageElement>('.project-preview')
    if (preview) preview.loading = 'eager'
  }
  card.addEventListener('pointerenter', preload, { once: true })
  card.addEventListener('focus', preload, { once: true })

  card.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    clearMorph()
    card.dataset.morph = ''
    morph('open', () => {
      if (dialog.open) return
      delete card.dataset.morph
      card.dataset.open = ''
      dialog.showModal()
    })
  })

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  dialog.addEventListener('click', (event) => {
    const target = event.target as Element
    if (target === dialog || target.closest('[data-close]')) close()
  })
  dialog.addEventListener('close', () => {
    delete card.dataset.open
    closing = false
  })
}

document.addEventListener(
  'click',
  async (event) => {
    const running = current
    if (!running || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
    if (event.detail > 1) return

    running.skipTransition()
    await running.finished
    await new Promise(requestAnimationFrame)
    const { clientX, clientY } = event
    document.elementFromPoint(clientX, clientY)?.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      }),
    )
  },
  { capture: true },
)

document.addEventListener('astro:page-load', () => {
  document.querySelectorAll<HTMLAnchorElement>('.project-card').forEach(setup)
})

function milliseconds(time: string) {
  return parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000)
}

function navigationMorph({ from, to }: { from: URL; to: URL }) {
  if (PROJECT_PATH.test(to.pathname)) return 'page'
  if (to.pathname === '/' && PROJECT_PATH.test(from.pathname)) return 'back'
}

function visiblePanel() {
  const panel = document.querySelector(
    '.project-card[data-morph], .project-dialog[open] .project-panel, .project-page',
  )
  if (!panel) return
  const rect = panel.getBoundingClientRect()
  const clip = panel.matches('.project-page')
    ? Math.max(0, HEADER_HEIGHT - rect.top)
    : 0
  const bottom = Math.min(rect.bottom, window.innerHeight)
  return { clip, height: Math.max(0, bottom - rect.top - clip) }
}

document.addEventListener('astro:before-preparation', (event) => {
  const root = document.documentElement
  const kind = navigationMorph(event)
  if (kind) root.dataset.projectMorph = kind
  else delete root.dataset.projectMorph
  root.toggleAttribute(
    'data-project-scrolled',
    kind === 'back' && window.scrollY > 0,
  )
})

document.addEventListener('astro:before-swap', (event) => {
  const { from, newDocument, navigationType, viewTransition } = event
  const kind = navigationMorph(event)
  const root = newDocument.documentElement

  root.dataset.still = ''
  if (!kind) return

  root.dataset.projectMorph = kind
  root.toggleAttribute(
    'data-project-scrolled',
    document.documentElement.hasAttribute('data-project-scrolled'),
  )

  if (kind === 'back') {
    const slug = from.pathname.split('/')[2]
    const card = newDocument.querySelector<HTMLElement>(
      `[data-dialog="project-${slug}"]`,
    )
    if (card) {
      card.dataset.morph = ''
      revealCard = navigationType !== 'traverse'
      viewTransition.finished.finally(clearMorph)
    }
  }

  const before = visiblePanel()
  if (!before) return
  root.style.setProperty('--morph-clip', `${before.clip}px`)
  viewTransition.ready
    .then(() => {
      const after = visiblePanel()
      if (!after) return
      const style = getComputedStyle(document.documentElement)
      const page = style.getPropertyValue('--background')
      const card = style.getPropertyValue('--secondary')
      const [start, end] = kind === 'page' ? [card, page] : [page, card]
      const animation = document.documentElement.animate(
        [
          {
            marginTop: `${before.clip}px`,
            height: `${before.height}px`,
            backgroundColor: `hsl(${start})`,
          },
          {
            marginTop: '0px',
            height: `${after.height}px`,
            backgroundColor: `hsl(${end})`,
          },
        ],
        {
          pseudoElement: '::view-transition-group(project-panel)',
          duration: milliseconds(style.getPropertyValue('--morph-duration')),
          easing: style.getPropertyValue('--morph-ease'),
          fill: 'both',
        },
      )
      viewTransition.finished.finally(() => animation.cancel())
    })
    .catch(() => {})
  viewTransition.finished.finally(() => {
    document.documentElement.style.removeProperty('--morph-clip')
    document.documentElement.removeAttribute('data-project-cropped')
  })
})

document.addEventListener('astro:after-swap', () => {
  const root = document.documentElement
  if (revealCard) {
    document
      .querySelector('.project-card[data-morph]')
      ?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    revealCard = false
  }
  root.toggleAttribute(
    'data-project-cropped',
    root.dataset.projectMorph === 'page' && window.scrollY === 0,
  )
})
