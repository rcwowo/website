import type { Activities, Activity } from '@/lib/lanyard'
import { ledFont, rasterText, wrapText, type TextBlock } from './font'
import large from './font-large'

export type SetLed = (x: number, y: number, v: number) => void
export type Region = { x: number; y: number; w: number; h: number }

type Line = {
  block: TextBlock
  x: number
  y: number
  clip: number
  v: number
  pop: number
  pulse?: boolean
}
type Page = {
  lines: Line[]
  seconds: number
  width: number
  bottom: number
  region: Region
}
type Scene = {
  kind: 'tagline' | 'activity'
  make: () => Page[]
  pages: Page[]
  index: number
  startedAt: number
}

const glyph = (...rows: string[]) => ({
  w: rows[0].length,
  rows: rows.map((r) =>
    [...r].reduce((bits, c, i) => (c === '#' ? bits | (0x80 >> i) : bits), 0),
  ),
})

const LARGE = ledFont(large, {
  '.': glyph('.', '.', '.', '.', '.', '.', '#', '.'),
  ',': glyph('.', '.', '.', '.', '.', '.', '#', '#'),
  '&': glyph(
    '.##..',
    '#..#.',
    '#..#.',
    '.##..',
    '#.#.#',
    '#..#.',
    '.##.#',
    '.....',
  ),
  '˶': glyph('....', '....', '....', '....', '.#.#', '#.#.', '....', '....'),
  '˃': glyph('...', '...', '#..', '.#.', '..#', '.#.', '#..', '...'),
  '˂': glyph('...', '...', '..#', '.#.', '#..', '.#.', '..#', '...'),
  ᵕ: glyph('....', '....', '....', '....', '#..#', '.##.', '....', '....'),
  '⤙': glyph(
    '.....',
    '.....',
    '.....',
    '#.#.#',
    '#.#.#',
    '.#.#.',
    '.....',
    '.....',
  ),
  ᐟ: glyph('..', '.#', '.#', '#.', '#.', '..', '..', '..'),
})

const ICONS = {
  music: [
    '...########',
    '...########',
    '...########',
    '...##....##',
    '...##....##',
    '...##....##',
    '...##....##',
    '.####..####',
    '#####.#####',
    '#####.#####',
    '.###...###.',
  ],
  game: [
    '...........',
    '..##...##..',
    '.#########.',
    '##.#####.##',
    '#...###.#.#',
    '##.#####.##',
    '###########',
    '####...####',
    '###.....###',
    '.#.......#.',
    '...........',
  ],
  code: [
    '...........',
    '...#...#...',
    '..##...##..',
    '.##.....##.',
    '##.......##',
    '#.........#',
    '##.......##',
    '.##.....##.',
    '..##...##..',
    '...#...#...',
    '...........',
  ],
  live: [
    '.#.......#.',
    '#..#...#..#',
    '#.#.....#.#',
    '#.#.###.#.#',
    '#.#.###.#.#',
    '#.#.###.#.#',
    '#.#..#..#.#',
    '#..#.#.#..#',
    '.#...#...#.',
    '.....#.....',
    '.....#.....',
  ],
  watch: [
    '...........',
    '###########',
    '#.........#',
    '#...##....#',
    '#...####..#',
    '#...####..#',
    '#...##....#',
    '#.........#',
    '###########',
    '...........',
    '..#######..',
  ],
}

const ICON_W = 11
const BIG = 2
const CARD_GAP = 8
const CARD_ROWS = 60
const CARD_COLS = 236
const STACK_BELOW = 180
const ROLL = 0.6
const SCROLL_HOLD = 1.6
const SCROLL_SPEED = 26
const SCROLL_GAP = 20
const LEAD = 0.35
const CLEARING = 0.4
const TAGLINE_SECONDS = 7
const TAGLINE_STAGGER = 0.04
const HEADLINE_SECONDS = 2.4
const DETAIL_SECONDS = 8

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const ease = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3

function enlarge({ cells, w, h }: TextBlock): TextBlock {
  const steps = Array.from({ length: BIG * BIG }, (_, i) => [
    i % BIG,
    Math.floor(i / BIG),
  ])
  return {
    w: w * BIG,
    h: h * BIG,
    cells: cells.flatMap(({ x, y, n }) =>
      steps.map(([dx, dy]) => ({ x: x * BIG + dx, y: y * BIG + dy, n })),
    ),
  }
}

function text(value: string, big = false): TextBlock {
  if (!LARGE.has(value)) return rasterText(value, big ? 22 : 13)
  const block = LARGE.layout(value)
  return big ? enlarge(block) : block
}

function iconBlock(name: keyof typeof ICONS): TextBlock {
  const cells = ICONS[name].flatMap((row, y) =>
    [...row].flatMap((c, x) => (c === '#' ? [{ x, y, n: 0 }] : [])),
  )
  return enlarge({ cells, w: ICON_W, h: ICON_W })
}

const slotOf = ({ music }: Activity) => (music ? 'music' : 'other')

export function createDisplay() {
  let region: Region = { x: 0, y: 0, w: 1, h: 1 }
  let wall = { cols: 1, rows: 1 }
  let scene: Scene | null = null
  let leaving: {
    kind: Scene['kind']
    page: Page
    age: number
    at: number
  } | null = null
  let queue: Activity[] = []
  let showing: Activity | null = null
  const announced = { music: '', other: '' }
  let greeted = false

  function taglinePage(tagline: string): Page {
    const lines = wrapText(LARGE, tagline, region.w).map((line) => text(line))
    const pitch = 10
    const h = (lines.length - 1) * pitch + 8
    const tall = Math.max(region.h, h)
    const area = { ...region, y: region.y + region.h - tall, h: tall }
    const top = Math.round((tall - h) / 2)
    return {
      region: area,
      bottom: area.y + top + h,
      seconds: TAGLINE_SECONDS,
      width: Math.max(...lines.map((l) => l.w)),
      lines: lines.map((block, i) => ({
        block,
        x: Math.round((region.w - block.w) / 2),
        y: top + i * pitch,
        clip: region.w,
        v: 0.95,
        pop: TAGLINE_STAGGER,
      })),
    }
  }

  function cardPage(
    icon: keyof typeof ICONS,
    blocks: { block: TextBlock; v: number }[],
    seconds: number,
    pop: number,
  ): Page {
    const w = Math.min(wall.cols - 8, CARD_COLS)
    const stacked = wall.cols < STACK_BELOW
    const mark = iconBlock(icon)
    const gap = 4
    const beside = stacked ? 0 : mark.w + CARD_GAP
    const above = stacked ? mark.h + CARD_GAP : 0
    const textW = Math.min(
      w - beside,
      Math.max(...blocks.map((b) => b.block.w)),
    )
    const textH = blocks.reduce((sum, b) => sum + b.block.h + gap, -gap)
    const width = stacked ? Math.max(textW, mark.w) : beside + textW
    const h = Math.max(CARD_ROWS, textH + above)
    const card = {
      x: Math.round((wall.cols - w) / 2),
      y: Math.max(0, Math.round((wall.rows - h) / 2) - 5),
      w,
      h,
    }
    const x = Math.round((w - width) / 2)
    const top = Math.round((card.h - textH - above) / 2)
    const lines: Line[] = [
      {
        block: mark,
        x: stacked ? Math.round((w - mark.w) / 2) : x,
        y: stacked ? top : Math.round((card.h - mark.h) / 2),
        clip: mark.w,
        v: 1,
        pop: 0,
        pulse: icon === 'music',
      },
    ]
    let y = top + above
    for (const { block, v } of blocks) {
      const clip = Math.min(textW, block.w)
      lines.push({
        block,
        x: stacked ? Math.round((w - clip) / 2) : x + beside,
        y,
        clip,
        v,
        pop,
      })
      y += block.h + gap
      if (block.w > clip)
        seconds = Math.max(
          seconds,
          ROLL + SCROLL_HOLD + (block.w + SCROLL_GAP) / SCROLL_SPEED,
        )
    }
    return {
      region: card,
      seconds,
      width,
      bottom: card.y + Math.max(y - gap, lines[0].y + mark.h),
      lines,
    }
  }

  function activityPages({ icon, headline, title, detail }: Activity) {
    const big = text(headline, true)
    const fits = big.w <= wall.cols - 8
    return [
      cardPage(
        icon,
        [{ block: fits ? big : text(headline), v: 1 }],
        HEADLINE_SECONDS,
        0.022,
      ),
      cardPage(
        icon,
        [
          { block: text(title, true), v: 1 },
          { block: text(detail || headline), v: 0.7 },
        ],
        DETAIL_SECONDS,
        0,
      ),
    ]
  }

  function play(kind: Scene['kind'], make: () => Page[], now: number) {
    const blank = !scene && !leaving
    leave(now)
    scene = {
      kind,
      make,
      pages: make(),
      index: 0,
      startedAt: now + (blank ? LEAD * 1000 : 0),
    }
  }

  function leave(now: number) {
    if (!scene) return
    const age = (now - scene.startedAt) / 1000
    if (age > 0)
      leaving = {
        kind: scene.kind,
        page: scene.pages[scene.index],
        age,
        at: now,
      }
  }

  function stop(now: number) {
    leave(now)
    scene = null
    showing = null
  }

  function announce(now: number) {
    const current = queue.shift()
    if (!current) return
    showing = current
    announced[slotOf(current)] = current.id
    play('activity', () => activityPages(current), now)
  }

  function drawPage(page: Page, t: number, dy: number, set: SetLed) {
    const area = page.region
    const firstY = Math.min(
      ...page.lines.filter(({ pop }) => pop).map(({ y }) => y),
    )
    for (const line of page.lines) {
      const { block } = line
      const overflow = block.w > line.clip
      const scroll = overflow
        ? Math.floor(Math.max(0, t - ROLL - SCROLL_HOLD) * SCROLL_SPEED) %
          (block.w + SCROLL_GAP)
        : 0
      const beat = line.pulse ? 0.45 * Math.exp(-(t % 0.9) * 7) : 0
      for (const cell of block.cells) {
        let x = cell.x - scroll
        if (overflow && x < 0) x += block.w + SCROLL_GAP
        if (x < 0 || x >= line.clip) continue
        let y = line.y + cell.y + dy
        let v = line.v + beat
        if (line.pop) {
          const age = t - ((line.y - firstY) * 0.02 + cell.n * line.pop)
          if (age <= 0) continue
          const u = ease(age / 0.22)
          y += Math.round((1 - u) * 3)
          v = v * u + 0.6 * Math.exp(-age * 6)
        }
        if (overflow) {
          const edge = Math.min(line.clip - 1 - x, scroll ? x : 9)
          v *= clamp((edge + 1) / 4, 0, 1)
        }
        if (y < 0 || y >= area.h) continue
        if (dy) v *= clamp((Math.min(y, area.h - 1 - y) + 1) / 8, 0, 1)
        set(area.x + line.x + x, area.y + y, v)
      }
    }
  }

  return {
    setRegion(next: Region, cols: number, rows: number) {
      region = next
      wall = { cols, rows }
      leaving = null
      if (!scene) return
      scene.pages = scene.make()
    },
    say(tagline: string, now: number) {
      if (greeted) return
      greeted = true
      play('tagline', () => [taglinePage(tagline)], now)
    },
    setActivities(next: Activities, now: number) {
      const shown = showing && slotOf(showing)
      const fresh = [next.other, next.music].filter(
        (activity) => activity && activity.id !== announced[slotOf(activity)],
      ) as Activity[]
      const order = (activity: Activity) => {
        if (slotOf(activity) === shown) return -1
        const at = queue.findIndex((q) => slotOf(q) === slotOf(activity))
        return at < 0 ? queue.length : at
      }
      queue = fresh.sort((a, b) => order(a) - order(b))
      if (!shown || next[shown]?.id === showing?.id) return
      if (queue.length) announce(now)
      else stop(now)
    },
    dismiss(now: number) {
      greeted = true
      stop(now)
    },
    busy: () => !!scene || !!leaving,
    clearing: (now: number, hold: boolean) =>
      !scene &&
      !!leaving &&
      (hold || !queue.length) &&
      now - leaving.at > ROLL * CLEARING * 1000,
    scene: () => scene,
    kind: () => scene?.kind ?? leaving?.kind,
    bottom: () =>
      scene?.pages[scene.index].bottom ?? leaving?.page.bottom ?? wall.rows,
    width: () => scene?.pages[scene.index].width ?? leaving?.page.width ?? 0,
    update(now: number, hold: boolean, still: boolean) {
      if (still && scene) scene.index = scene.pages.length - 1
      if (leaving && (still || now - leaving.at > ROLL * 1000)) leaving = null
      if (!scene) {
        if (greeted && !hold && !leaving) announce(now)
        return
      }
      const t = (now - scene.startedAt) / 1000
      if (t <= scene.pages[scene.index].seconds) return
      if (scene.index + 1 < scene.pages.length) {
        leave(now)
        scene.index++
        scene.startedAt = now
      } else if (showing && queue.length && !hold) announce(now)
      else stop(now)
    },
    paint(now: number, reduced: boolean, set: SetLed) {
      if (reduced) {
        const page = scene?.pages.at(-1)
        if (page) drawPage(page, ROLL + SCROLL_HOLD, 0, set)
        return
      }
      const roll = leaving ? ease((now - leaving.at) / 1000 / ROLL) : 1
      if (leaving && roll < 1) {
        const age = leaving.age + (now - leaving.at) / 1000
        drawPage(
          leaving.page,
          age,
          -Math.round(roll * leaving.page.region.h),
          set,
        )
      }
      if (!scene) return
      const page = scene.pages[scene.index]
      const t = (now - scene.startedAt) / 1000
      if (t < 0) return
      const enter = scene.kind === 'activity' ? ease(t / ROLL) : 1
      drawPage(page, t, Math.round((1 - enter) * page.region.h), set)
    },
  }
}
