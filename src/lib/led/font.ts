type FontData = { ascent: number; descent: number; glyphs: string }
type Glyph = { w: number; rows: number[] }

export type Cell = { x: number; y: number; n: number }
export type TextBlock = { cells: Cell[]; w: number; h: number }
export type LedFont = {
  height: number
  has: (text: string) => boolean
  measure: (text: string) => number
  layout: (text: string) => TextBlock
}

const GAP = 1

export function ledFont(
  data: FontData,
  overrides: Record<string, Glyph> = {},
): LedFont {
  const height = data.ascent + data.descent
  const glyphs = new Map<string, Glyph>()
  for (const entry of data.glyphs.split(' ')) {
    const [code, w, hex] = entry.split(':')
    glyphs.set(String.fromCodePoint(parseInt(code, 16)), {
      w: Number(w),
      rows: Array.from({ length: height }, (_, i) =>
        parseInt(hex.slice(i * 2, i * 2 + 2), 16),
      ),
    })
  }
  for (const [char, glyph] of Object.entries(overrides)) glyphs.set(char, glyph)

  const chars = (text: string) => [...text.normalize('NFC')]
  const glyph = (char: string) =>
    glyphs.get(char) ??
    glyphs.get(char.normalize('NFKD')[0]) ??
    glyphs.get('?')!

  function measure(text: string) {
    const list = chars(text)
    return list.reduce((w, c) => w + glyph(c).w + GAP, list.length ? -GAP : 0)
  }

  function layout(text: string): TextBlock {
    const cells: Cell[] = []
    let x = 0
    chars(text).forEach((char, n) => {
      const g = glyph(char)
      g.rows.forEach((bits, y) => {
        for (let c = 0; c < g.w; c++)
          if (bits & (0x80 >> c)) cells.push({ x: x + c, y, n })
      })
      x += g.w + GAP
    })
    return { cells, w: Math.max(0, x - GAP), h: height }
  }

  return {
    height,
    has: (text) =>
      chars(text).every(
        (c) => glyphs.has(c) || glyphs.has(c.normalize('NFKD')[0]),
      ),
    measure,
    layout,
  }
}

export function rasterText(text: string, size: number): TextBlock {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { cells: [], w: 0, h: size }
  const font = `500 ${size}px Outfit, system-ui, sans-serif`
  ctx.font = font
  const chars = [...text.normalize('NFC')]
  const ends: number[] = []
  let prefix = ''
  for (const char of chars) {
    prefix += char
    ends.push(ctx.measureText(prefix).width)
  }
  const w = Math.max(1, Math.ceil(ends[ends.length - 1] ?? 0))
  const h = size + 2
  canvas.width = w
  canvas.height = h
  ctx.font = font
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, 0, Math.round(size * 0.86))
  const data = ctx.getImageData(0, 0, w, h).data
  const cells: Cell[] = []
  for (let x = 0, n = 0; x < w; x++) {
    while (n < ends.length - 1 && x >= ends[n]) n++
    for (let y = 0; y < h; y++)
      if (data[(y * w + x) * 4 + 3] > 105) cells.push({ x, y, n })
  }
  return { cells, w, h }
}

export function wrapText(font: LedFont, text: string, max: number): string[] {
  const words = text.split(' ')
  const wrap = (limit: number) => {
    const lines: string[] = []
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (line && font.measure(next) > limit) {
        lines.push(line)
        line = word
      } else line = next
    }
    return [...lines, line]
  }
  const count = wrap(max).length
  if (count === 1) return [text]
  let limit = Math.ceil(font.measure(text) / count)
  while (limit < max && wrap(limit).length > count) limit++
  return wrap(limit)
}
