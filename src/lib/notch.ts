export const NOTCH = {
  width: 360,
  height: 74,
  side: 26,
  fillet: 24,
  corner: 18,
}

export function notchPath(open: number) {
  const { width, height, side, fillet, corner } = NOTCH
  const base = height - 0.5
  const h = (height - 1) * Math.max(0, Math.min(1, open))
  if (h < 0.5) return ''
  const squeeze = Math.min(1, h / (fillet + corner))
  const f = fillet * squeeze
  const r = corner * squeeze
  const top = base - h
  const x0 = side
  const x1 = width - side
  return [
    `M ${x0 - f} ${base}`,
    `A ${f} ${f} 0 0 0 ${x0} ${base - f} V ${top + r}`,
    `A ${r} ${r} 0 0 1 ${x0 + r} ${top} H ${x1 - r}`,
    `A ${r} ${r} 0 0 1 ${x1} ${top + r} V ${base - f}`,
    `A ${f} ${f} 0 0 0 ${x1 + f} ${base}`,
  ].join(' ')
}

export function notchFill(path: string) {
  return path && `${path} v 1 H ${path.split(' ')[1]} Z`
}

export function createNotch(root: HTMLElement) {
  const [fill, edge] = root.querySelectorAll('path')
  const content = root.querySelector<HTMLElement>('[data-notch-content]')
  const drum = root.querySelector<HTMLElement>('[data-drum]')
  let open = 1
  let speed = 0

  function render() {
    const shown = Math.max(0, Math.min(1, open))
    const path = notchPath(shown)
    fill?.setAttribute('d', notchFill(path))
    edge?.setAttribute('d', path)
    if (content) content.style.transform = `translateY(${(1 - shown) * 110}%)`
  }

  function show(view: string) {
    const angle = root.querySelector<HTMLElement>(`[data-view="${view}"]`)
      ?.dataset.angle
    drum?.style.setProperty('--turn', `${-Number(angle ?? 0)}deg`)
  }

  return {
    show,
    open: () => Math.max(0, Math.min(1, open)),
    set(target: number) {
      open = target
      speed = 0
      render()
    },
    step(target: number, dt: number) {
      if (Math.abs(target - open) < 0.001 && Math.abs(speed) < 0.01) return
      const stiffness = target ? 110 : 150
      const damping = 2 * Math.sqrt(stiffness)
      speed += ((target - open) * stiffness - speed * damping) * dt
      open += speed * dt
      if (Math.abs(target - open) < 0.001 && Math.abs(speed) < 0.01)
        open = target
      render()
    },
  }
}
