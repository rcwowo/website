import { useEffect, useRef, useState } from 'react'
import { TAGLINES } from '@/consts'
import { FACE, smoothPath, type Pt } from '@/lib/face'
import { watchStatus, type Activities, type Presence } from '@/lib/lanyard'
import { createDisplay } from '@/lib/led/display'
import { createNotch } from '@/lib/notch'

type Dot = { x: number; y: number; r: number }
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function strokeOpen(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  pts: Pt[],
) {
  if (pts.length === 0) return
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.stroke()
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

function easeInOutCubic(t: number) {
  const x = clamp(t, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

function easeInCubic(t: number) {
  const x = clamp(t, 0, 1)
  return x * x * x
}

function easeOutQuart(t: number) {
  const x = 1 - clamp(t, 0, 1)
  return 1 - x * x * x * x
}

function wrapAngle(d: number) {
  if (d > Math.PI) return d - Math.PI * 2
  if (d < -Math.PI) return d + Math.PI * 2
  return d
}

function jitteredSpiral(turns: number, n: number, seed: number, amp: number) {
  const rand = mulberry32(seed)
  const pts: Pt[] = []
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1)
    const a = u * turns * Math.PI * 2
    const rr = 0.14 + u * 0.86
    const j = (rand() - 0.5) * 2 * amp
    pts.push({
      x: Math.cos(a) * (rr + j),
      y: Math.sin(a) * (rr + j),
    })
  }
  return pts
}

function hash2(x: number, y: number) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

const FACE_ASPECT = FACE.aspect
const FACE_STEPS = 16
const BLOOM_SCALE = 0.32
const MAX_RENDER_W = 1440
const MAX_RENDER_H = 900
const MAX_COLS = 144
const MAX_ROWS = 90
const WALL_COLS = 125
const WALL_MAX_CELL = 5
const WALL_MAX_W = 2560
const WALL_TEXT_ROWS = 22
const WALL_TEXT_COLS = 150
const WALL_FLOOR_ROWS = 6
const BAR_COLS = 5
const LED_STEPS = 24
const GRAIN_STEPS = 25
const SAY_AFTER = 1900
const SLEEP_Z = ['####', '..#.', '.#..', '####']
const BREATH_SECONDS = 4.6
const AWAKE_MS = 4000
const STAGE_CELL = 10
const STAGE_FACE_H = 460
const STAGE_FACE_W = STAGE_FACE_H * FACE_ASPECT

type OwoGridMode = 'hero' | 'stage'

export default function OwoGrid({ mode = 'hero' }: { mode?: OwoGridMode }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const sharpRef = useRef<HTMLCanvasElement>(null)
  const bloomRef = useRef<HTMLCanvasElement>(null)
  const [tagline, setTagline] = useState('')
  const [activities, setActivities] = useState<Activities | null>(null)

  useEffect(() => {
    const wrapEl = wrapRef.current
    const sharpEl = sharpRef.current
    const bloomEl = bloomRef.current
    if (!wrapEl || !sharpEl || !bloomEl) return
    const wrap = wrapEl
    const sharp = sharpEl
    const bloom = bloomEl

    const sharpContext = sharp.getContext('2d', { alpha: true })
    const bloomContext = bloom.getContext('2d', { alpha: true })
    if (!sharpContext || !bloomContext) return
    const sharpCtx = sharpContext
    const bloomCtx = bloomContext

    const faceOuter: string[] = []
    const faceInner: string[] = []
    for (let i = 0; i < FACE_STEPS; i++) {
      const inten = (i + 0.5) / FACE_STEPS
      faceOuter.push(
        `hsla(330, 72%, ${70 + inten * 18}%, ${0.38 + inten * 0.55})`,
      )
      faceInner.push(`hsla(330, 30%, 94%, ${0.28 + inten * 0.4})`)
    }

    const leftSpiral = jitteredSpiral(2.15, 48, 2718, 0.04)
    const rightSpiral = jitteredSpiral(2.05, 46, 1618, 0.045)

    let width = 0
    let height = 0
    let displayW = 1
    let displayH = 1
    let cell = 12
    let cols = 0
    let rows = 0
    let dpr = 1
    let rectLeft = 0
    let rectTop = 0
    let source: OffscreenCanvas | HTMLCanvasElement
    let sourceCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
    const srcScale = 2
    const grain = document.createElement('canvas')
    const grainContext = grain.getContext('2d', { alpha: true })
    if (!grainContext) return
    const grainCtx = grainContext
    const outerBuckets: Dot[][] = Array.from({ length: FACE_STEPS }, () => [])
    const innerBuckets: Dot[][] = Array.from({ length: FACE_STEPS }, () => [])
    const outerLen = new Uint16Array(FACE_STEPS)
    const innerLen = new Uint16Array(FACE_STEPS)

    try {
      source = new OffscreenCanvas(1, 1)
      sourceCtx = source.getContext('2d', {
        alpha: false,
        willReadFrequently: true,
      }) as OffscreenCanvasRenderingContext2D
    } catch {
      source = document.createElement('canvas')
      sourceCtx = source.getContext('2d', {
        alpha: false,
        willReadFrequently: true,
      }) as CanvasRenderingContext2D
    }

    if (!sourceCtx) return

    const stage = mode === 'stage'
    const display = stage ? null : createDisplay()
    const pick = TAGLINES[Math.floor(Math.random() * TAGLINES.length)]
    const textRegion = { x: 0, y: 0, w: 1, h: WALL_TEXT_ROWS }
    const ledBuckets: Dot[][] = Array.from({ length: LED_STEPS }, () => [])
    const ledLen = new Uint16Array(LED_STEPS)
    const ledOuter: string[] = []
    const ledInner: string[] = []
    for (let i = 0; i < LED_STEPS; i++) {
      const b = i / (LED_STEPS - 1)
      ledOuter.push(
        `hsla(330, ${80 - 18 * b}%, ${52 + 26 * b}%, ${0.35 + 0.6 * b})`,
      )
      ledInner.push(b > 0.6 ? `hsla(330, 20%, 97%, ${0.15 + 0.6 * b})` : '')
    }
    const barStrip = document.createElement('canvas')
    const barContext = barStrip.getContext('2d')
    if (!barContext) return
    const barCtx = barContext
    let barKey = ''
    let presence: Presence = 'online'
    let lids = 1
    let music = false
    let musicLevel = 0
    let sleep = 0
    let asleep = false
    let awakeUntil = 0
    let faceShown = 1
    let barClear = 0
    let barBelow = 0
    const sway = { x: 0, y: 0 }
    let shownScene: unknown = null
    let compact = 0
    let openRole: HTMLButtonElement | null = null
    const hero = stage ? null : wrap.closest('section')
    const notchEl = hero?.querySelector<HTMLElement>('[data-notch]')
    const notch = notchEl ? createNotch(notchEl) : null
    let notchW = 0
    let notchH = 0
    const faceGrid = document.createElement('canvas')
    const faceGridContext = faceGrid.getContext('2d')
    if (!faceGridContext) return
    const faceGridCtx = faceGridContext

    const face = {
      cx: 0,
      cy: 0,
      w: 0,
      h: 0,
    }

    let lookLX = 0
    let lookLY = 0.48
    let lookRX = 0
    let lookRY = 0.48
    let headX = 0
    let headY = 0.48
    let targetLX = 0
    let targetLY = 0.48
    let targetRX = 0
    let targetRY = 0.48
    let blink = 0
    let blinkClosing = false
    let nextBlink = Number.POSITIVE_INFINITY
    let nextSaccade = 0
    let lastPointer = 0
    let pointerActive = false
    let pointerArmed = false
    let pointerOriginX = NaN
    let pointerOriginY = NaN
    let pointerX = 0
    let pointerY = 0
    let introUntil = 0
    let wakeOpen = 0
    let wakeOpenR = 0
    let wakeStage = 0
    let wakeHold = 0
    let wakeFrom = 0
    let wakeGoal = 0
    let wakeDur = 1
    let wakeT0 = 0
    let startedAt = 0
    let dizzyAmt = 0
    let dizzyUntil = 0
    let dizzyCoolUntil = 0
    let dizzyRecover = 0
    let recoverHold = 0
    let pendingRX = 0
    let pendingRY = 0
    let pendingRAt = 0
    let lastSpinAngle = NaN
    let lastSpinAt = 0
    let spinTurns = 0
    let spinSign = 0
    let visible = document.visibilityState === 'visible'
    let inView = true
    let reduced = false
    let raf = 0
    let lastT = 0

    const reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)')

    function syncReduced() {
      reduced = reduceMq.matches
    }
    syncReduced()

    function syncRect() {
      const r = wrap.getBoundingClientRect()
      rectLeft = r.left
      rectTop = r.top
    }

    function stageScale() {
      return Math.min(
        (width * 0.7) / STAGE_FACE_W,
        (height * 0.7) / STAGE_FACE_H,
      )
    }

    function screenToSimX(sx: number) {
      return (sx - rectLeft) * (width / displayW)
    }

    function screenToSimY(sy: number) {
      return (sy - rectTop) * (height / displayH)
    }

    function measureFace() {
      if (stage) {
        const scale = stageScale()
        face.w = STAGE_FACE_W * scale
        face.h = STAGE_FACE_H * scale
        face.cx = width * 0.5
        face.cy = height * 0.5
        return
      }

      textRegion.w = Math.min(cols - 8, WALL_TEXT_COLS)
      textRegion.x = Math.round((cols - textRegion.w) / 2)
      textRegion.y = rows - WALL_TEXT_ROWS - WALL_FLOOR_ROWS
      display?.setRegion({ ...textRegion }, cols, rows)
      poseFace()
    }

    function poseFace() {
      const room = textRegion.y * cell
      const fit = (width * 0.86) / FACE_ASPECT
      const restRoom = height - notchH * (width / displayW)
      const restH = Math.min(restRoom * 0.74, fit)
      const saysH = Math.min(room * 0.78, fit)
      face.h = lerp(restH, saysH, compact)
      face.w = face.h * FACE_ASPECT
      face.cx = width * 0.5
      face.cy = lerp(restRoom * 0.5, room * 0.52, compact)
    }

    function resize() {
      const rect = wrap.getBoundingClientRect()
      displayW = Math.max(1, rect.width)
      displayH = Math.max(1, rect.height)
      notchW = notchEl?.offsetWidth ?? 0
      notchH = notchEl?.offsetHeight ?? 0
      const cap = stage
        ? Math.min(1, MAX_RENDER_W / displayW, MAX_RENDER_H / displayH)
        : Math.min(1, WALL_MAX_W / displayW)
      width = displayW * cap
      height = displayH * cap
      dpr = Math.min(stage ? 1.5 : 2, window.devicePixelRatio || 1)
      if (stage) {
        cell = Math.max(0.5, STAGE_CELL * stageScale())
        cols = Math.max(8, Math.ceil(width / cell))
        rows = Math.max(8, Math.ceil(height / cell))
      } else {
        cell = Math.min(WALL_MAX_CELL * cap, width / WALL_COLS)
        cols = Math.ceil(width / cell)
        rows = Math.max(1, Math.floor(height / cell))
      }
      if (stage && cols > MAX_COLS) {
        cols = MAX_COLS
        cell = width / cols
        rows = Math.max(8, Math.ceil(height / cell))
      }
      if (stage && rows > MAX_ROWS) {
        rows = MAX_ROWS
        cell = height / rows
        cols = Math.max(8, Math.ceil(width / cell))
      }

      sharp.width = Math.max(1, Math.floor(width * dpr))
      sharp.height = Math.max(1, Math.floor(height * dpr))
      sharp.style.width = `${displayW}px`
      sharp.style.height = `${displayH}px`
      sharpCtx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const bloomScale = BLOOM_SCALE / (stage ? 1 : dpr)
      bloom.width = Math.max(1, Math.ceil(sharp.width * bloomScale))
      bloom.height = Math.max(1, Math.ceil(sharp.height * bloomScale))
      bloom.style.width = `${displayW}px`
      bloom.style.height = `${displayH}px`
      bloomCtx.setTransform(1, 0, 0, 1, 0, 0)

      source.width = cols * srcScale
      source.height = rows * srcScale

      grain.width = Math.max(1, Math.floor(width * dpr))
      grain.height = Math.max(1, Math.floor(height * dpr))
      grainCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const shades = Array.from({ length: GRAIN_STEPS }, () => new Path2D())
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const n = hash2(gx + 3, gy + 11)
          const x = (gx + 0.5) * cell
          const y = (gy + 0.5) * cell
          const r = cell * (0.12 + n * 0.09)
          const shade = shades[Math.floor(n * GRAIN_STEPS)]
          shade.moveTo(x + r, y)
          shade.arc(x, y, r, 0, Math.PI * 2)
        }
      }
      shades.forEach((shade, i) => {
        const n = (i + 0.5) / GRAIN_STEPS
        const alpha = 0.045 + n * 0.04 + (n > 0.88 ? 0.058 : 0)
        grainCtx.fillStyle = `hsla(265, 28%, ${42 + n * 24}%, ${alpha})`
        grainCtx.fill(shade)
      })

      measureFace()
      if (!stage) prepareFaceGrid()
      syncRect()
    }

    function prepareFaceGrid() {
      faceGrid.width = sharp.width
      faceGrid.height = sharp.height
      faceGridCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const dots = (color: string, radius: number) => {
        faceGridCtx.fillStyle = color
        faceGridCtx.beginPath()
        for (let gy = 0; gy < rows; gy++)
          for (let gx = 0; gx < cols; gx++) {
            const x = (gx + 0.5) * cell
            const y = (gy + 0.5) * cell
            faceGridCtx.moveTo(x + radius, y)
            faceGridCtx.arc(x, y, radius, 0, Math.PI * 2)
          }
        faceGridCtx.fill()
      }
      dots(faceOuter[FACE_STEPS - 1], cell * 0.42)
      dots(faceInner[FACE_STEPS - 1], cell * 0.19)
    }

    function copyRun(gx: number, gy: number, n: number) {
      const x = gx * cell
      const y = gy * cell
      const w = n * cell
      sharpCtx.drawImage(
        faceGrid,
        x * dpr,
        y * dpr,
        w * dpr,
        cell * dpr,
        x,
        y,
        w,
        cell,
      )
    }

    function aimFromLocal(x: number, y: number) {
      const sharedX = clamp((x - face.cx) / (face.w * 0.42), -1.15, 1.15)
      const sharedY = clamp((y - face.cy) / (face.h * 0.7), -1.15, 1.15)
      const dist = Math.hypot(x - face.cx, y - face.cy)
      const near = clamp(1 - dist / (face.w * 1.15), 0, 1)
      const conv = 0.07 + near * 0.18
      return {
        lx: clamp(sharedX + conv, -1.15, 1.15),
        ly: sharedY,
        rx: clamp(sharedX - conv, -1.15, 1.15),
        ry: sharedY,
      }
    }

    function lookAtLocal(x: number, y: number) {
      const aim = aimFromLocal(x, y)
      targetLX = aim.lx
      targetLY = aim.ly
      if (pointerActive || dizzyRecover === 4) {
        targetRX = aim.rx
        targetRY = aim.ry
        pendingRAt = 0
      } else {
        pendingRX = aim.rx
        pendingRY = aim.ry
        pendingRAt = performance.now() + 28 + Math.random() * 42
      }
    }

    function lookAtScreen(sx: number, sy: number) {
      lookAtLocal(screenToSimX(sx), screenToSimY(sy))
    }

    function setLogoLook() {
      targetLX = FACE.logoLook.left.x
      targetLY = FACE.logoLook.left.y
      targetRX = FACE.logoLook.right.x
      targetRY = FACE.logoLook.right.y
      pendingRAt = 0
    }

    function snapLook() {
      lookLX = targetLX
      lookLY = targetLY
      lookRX = targetRX
      lookRY = targetRY
    }

    function beginWake(
      now: number,
      stage: number,
      from: number,
      to: number,
      dur: number,
    ) {
      wakeStage = stage
      wakeFrom = from
      wakeGoal = to
      wakeDur = dur
      wakeT0 = now
      wakeOpen = from
    }

    function pickIdleTarget() {
      if (stage) {
        if (Math.random() < 0.45) {
          lookAtScreen(
            window.innerWidth * (0.14 + Math.random() * 0.72),
            window.innerHeight * (0.16 + Math.random() * 0.66),
          )
          return
        }
        const spots: Pt[] = [
          { x: face.cx, y: face.cy + face.h * 0.22 },
          { x: face.cx - face.w * 0.28, y: face.cy - face.h * 0.12 },
          { x: face.cx + face.w * 0.28, y: face.cy - face.h * 0.12 },
        ]
        const pick = spots[Math.floor(Math.random() * spots.length)]
        lookAtLocal(pick.x, pick.y)
        return
      }

      const spots: Pt[] = [
        { x: window.innerWidth * 0.5, y: window.innerHeight * 0.22 },
        { x: window.innerWidth * 0.18, y: window.innerHeight * 0.3 },
        { x: window.innerWidth * 0.82, y: window.innerHeight * 0.28 },
        { x: window.innerWidth * 0.5, y: window.innerHeight * 0.55 },
        { x: window.innerWidth * 0.7, y: window.innerHeight * 0.72 },
        { x: window.innerWidth * 0.3, y: window.innerHeight * 0.68 },
      ]

      const projects = document.getElementById('projects')
      if (projects) {
        const r = projects.getBoundingClientRect()
        spots.push({ x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 })
      }

      const title = wrap.closest('section')?.querySelector('h1')
      if (title) {
        const r = title.getBoundingClientRect()
        spots.push({ x: r.left + r.width * 0.5, y: r.top + r.height * 0.45 })
      }

      const pick = spots[Math.floor(Math.random() * spots.length)]
      lookAtScreen(pick.x, pick.y)
    }

    function scheduleBlink(now: number) {
      nextBlink = now + 2200 + Math.random() * 3800
      if (Math.random() < 0.18) nextBlink = now + 180
    }

    function placeSpiral(
      unit: Pt[],
      cx: number,
      cy: number,
      r: number,
      rot: number,
    ) {
      const c = Math.cos(rot)
      const s = Math.sin(rot)
      const out: Pt[] = []
      for (const p of unit) {
        out.push({
          x: cx + (p.x * c - p.y * s) * r,
          y: cy + (p.x * s + p.y * c) * r,
        })
      }
      return out
    }

    function startDizzy(now: number) {
      dizzyUntil = now + 3600
      dizzyCoolUntil = now + 11000
      dizzyRecover = 0
      spinTurns = 0
      spinSign = 0
      lastSpinAngle = NaN
      pointerActive = false
    }

    function noteSpin(now: number) {
      if (
        reduced ||
        wakeStage < 5 ||
        now < dizzyCoolUntil ||
        dizzyAmt > 0.2 ||
        dizzyRecover > 0
      )
        return

      const localX = screenToSimX(pointerX)
      const localY = screenToSimY(pointerY)
      const dx = localX - face.cx
      const dy = localY - face.cy
      const dist = Math.hypot(dx, dy)
      const maxDist = Math.max(face.w * 1.4, 260 * (width / displayW))
      if (dist < face.w * 0.1 || dist > maxDist) {
        lastSpinAngle = NaN
        return
      }

      const angle = Math.atan2(dy, dx)
      if (Number.isNaN(lastSpinAngle)) {
        lastSpinAngle = angle
        lastSpinAt = now
        return
      }

      const d = wrapAngle(angle - lastSpinAngle)
      lastSpinAngle = angle
      const gap = now - lastSpinAt
      lastSpinAt = now
      if (gap > 420) {
        spinTurns = 0
        spinSign = 0
        return
      }

      spinTurns *= Math.exp(-gap * 0.00065)
      const sign = d < 0 ? -1 : 1
      if (spinSign !== 0 && sign !== spinSign && Math.abs(d) > 0.14) {
        spinTurns *= 0.2
      }
      if (Math.abs(d) > 0.08) spinSign = sign
      spinTurns += d / (Math.PI * 2)

      if (Math.abs(spinTurns) >= 2.7) startDizzy(now)
    }

    function drawFaceSource() {
      const ctx = sourceCtx
      const sw = source.width
      const sh = source.height
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, sw, sh)

      const sx = sw / width
      const sy = sh / height
      ctx.setTransform(sx, 0, 0, sy, 0, 0)
      ctx.strokeStyle = '#fff'
      ctx.fillStyle = '#fff'
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      const fw = face.w
      const fh = face.h
      const stroke = fw * FACE.eyeStroke
      const eyeR = fw * FACE.eyeRadius
      const pupilR = fw * FACE.pupilRadius
      const now = performance.now()
      const dizz = reduced ? 0 : dizzyAmt
      const avgLookX = (lookLX + lookRX) * 0.5
      const shiftX = reduced
        ? 0
        : headX * fw * 0.022 + dizz * Math.sin(now * 0.01) * fw * 0.012
      const shiftY = reduced ? 0 : headY * fh * 0.03
      const turn = reduced
        ? 0
        : avgLookX * 0.05 + dizz * Math.sin(now * 0.013) * 0.07
      const breath = reduced
        ? 0
        : sleep * Math.sin((now / 1000 / BREATH_SECONDS) * Math.PI * 2)
      sway.x = shiftX * (1 - sleep)
      sway.y = shiftY * (1 - sleep) + breath * fh * 0.025

      ctx.translate(face.cx + sway.x, face.cy + sway.y)
      ctx.rotate(turn * (1 - sleep))
      ctx.scale(1 + breath * 0.012, 1 + breath * 0.012)

      const drawEye = (
        outline: Pt[],
        center: Pt,
        amount: number,
        look: Pt,
        spiral: Pt[],
        spinSign: number,
      ) => {
        const open = 0.05 + amount * (0.95 - dizz * 0.14)
        const cx = center.x * fw
        const cy = center.y * fw + sleep * eyeR * 0.3
        const ring = smoothPath(
          outline.map((p) => ({
            x: p.x * fw,
            y: cy + (p.y - center.y) * fw * open * (1 - sleep * 0.8),
          })),
          true,
        )
        ctx.lineWidth = stroke
        ctx.stroke(ring)
        if (amount < 0.3) return

        let x = cx + look.x * eyeR * 0.62
        let y = cy + look.y * eyeR * 0.5 * open
        if (dizz > 0.08) {
          const spin = now * 0.0088 * (0.5 + dizz) * spinSign
          const rad = eyeR * (0.16 + dizz * 0.2)
          x = cx + Math.cos(spin) * rad
          y = cy + Math.sin(spin) * rad * open
        }

        ctx.save()
        ctx.clip(ring)
        if (dizz > 0.28) {
          ctx.lineWidth = stroke * 0.4
          strokeOpen(
            ctx,
            placeSpiral(
              spiral,
              x,
              y,
              pupilR * (0.9 + dizz * 0.2),
              now * 0.013 * spinSign,
            ),
          )
        } else {
          ctx.beginPath()
          ctx.arc(x, y, pupilR, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      drawEye(
        FACE.leftEye,
        FACE.leftCenter,
        wakeOpen * (1 - blink) * lids,
        { x: lookLX, y: lookLY },
        leftSpiral,
        1,
      )
      drawEye(
        FACE.rightEye,
        FACE.rightCenter,
        wakeOpenR * (1 - blink) * lids,
        { x: lookRX, y: lookRY },
        rightSpiral,
        -1,
      )

      ctx.lineWidth = fw * FACE.mouthStroke
      ctx.stroke(
        smoothPath(
          FACE.mouth.map((p, i, { length }) => ({
            x: lerp(p.x, lerp(-0.052, 0.088, i / (length - 1)), sleep) * fw,
            y: lerp(p.y, 0.15, sleep) * fw,
          })),
          false,
        ),
      )
    }

    function addDot(
      buckets: Dot[][],
      counts: Uint16Array,
      idx: number,
      x: number,
      y: number,
      r: number,
    ) {
      const bucket = buckets[idx]
      const i = counts[idx]
      if (i < bucket.length) {
        const d = bucket[i]
        d.x = x
        d.y = y
        d.r = r
      } else {
        bucket.push({ x, y, r })
      }
      counts[idx] = i + 1
    }

    function fillDots(
      ctx: CanvasRenderingContext2D,
      buckets: Dot[][],
      counts: Uint16Array,
      colors: string[],
      scale = 1,
    ) {
      for (let i = 0; i < colors.length; i++) {
        const n = counts[i]
        if (!n || !colors[i]) continue
        const bucket = buckets[i]
        ctx.fillStyle = colors[i]
        ctx.beginPath()
        for (let j = 0; j < n; j++) {
          const d = bucket[j]
          const r = d.r * scale
          ctx.moveTo(d.x + r, d.y)
          ctx.arc(d.x, d.y, r, 0, Math.PI * 2)
        }
        ctx.fill()
      }
    }

    function led(x: number, y: number, v: number) {
      if (v < 0.04 || x < 0 || x >= cols || y < 0 || y >= rows) return
      const b = clamp(v / 1.6, 0, 1) ** 0.7
      addDot(
        ledBuckets,
        ledLen,
        Math.round(b * (LED_STEPS - 1)),
        (x + 0.5) * cell,
        (y + 0.5) * cell,
        cell * (0.24 + 0.18 * b),
      )
    }

    function fillLeds(ctx = sharpCtx) {
      fillDots(ctx, ledBuckets, ledLen, ledOuter)
      fillDots(ctx, ledBuckets, ledLen, ledInner, 0.5)
      ledLen.fill(0)
    }

    function prepareBar(room: number) {
      const key = `${room}:${cell}:${dpr}`
      if (key === barKey) return
      barKey = key
      barStrip.width = Math.ceil((BAR_COLS - 1) * cell * dpr)
      barStrip.height = Math.ceil(room * cell * dpr)
      barCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ledLen.fill(0)
      for (let y = 0; y < room; y++) {
        const v = 0.12 + 0.5 * ((y + 1) / room)
        for (let x = 0; x < BAR_COLS - 1; x++) led(x, y, v)
      }
      fillLeds(barCtx)
    }

    function barGoal(tabUp: boolean) {
      const tab = tabUp ? notchW : notchW * (notch?.open() ?? 0)
      return {
        clear: Math.max(
          (display?.width() ?? 0) / 2 + 5,
          (tab * (width / displayW)) / cell / 2,
        ),
        below: (rows - (display?.bottom() ?? rows)) * 0.72,
      }
    }

    function paintSpectrum(time: number) {
      if (musicLevel < 0.02) return
      const room = Math.round(rows * 0.42)
      if (room < 1) return
      const mid = Math.floor(cols / 2)
      const clear = barClear
      const belowText = Math.min(room, barBelow)
      const eyeBottom = (face.cy + face.h * 0.28) / cell
      const under = Math.max(WALL_FLOOR_ROWS, rows - eyeBottom - 2)
      const faceHalf = (face.w * 0.49) / cell
      const barW = (BAR_COLS - 1) * cell
      prepareBar(room)
      sharpCtx.globalAlpha = musicLevel
      for (let bar = 0; bar * BAR_COLS < mid + 1; bar++) {
        const seed = hash2(bar, 7) * Math.PI * 2
        const wave = reduced
          ? 0.5 + 0.3 * Math.sin(seed)
          : 0.5 +
            0.28 * Math.sin(time * 2.3 + seed) +
            0.22 * Math.sin(time * 5.1 + seed * 2.7 + bar * 0.6)
        const side = clamp((bar * BAR_COLS - clear) / 24, 0, 1)
        const outside = clamp((bar * BAR_COLS - faceHalf) / 10, 0, 1)
        const top = lerp(Math.min(under, room), room, outside)
        const limit = lerp(
          lerp(Math.max(WALL_FLOOR_ROWS - 2, belowText), room, side),
          lerp(Math.min(WALL_FLOOR_ROWS - 2, top), top, side),
          faceShown,
        )
        const h = Math.round(limit * (0.15 + 0.85 * wave) * musicLevel)
        if (h < 1) continue
        const barH = h * cell
        for (const gx of [
          mid + bar * BAR_COLS,
          mid - bar * BAR_COLS - BAR_COLS,
        ]) {
          sharpCtx.drawImage(
            barStrip,
            0,
            (room - h) * cell * dpr,
            barW * dpr,
            barH * dpr,
            gx * cell,
            (rows - h) * cell,
            barW,
            barH,
          )
        }
      }
      sharpCtx.globalAlpha = 1
    }

    function paintSleep(time: number) {
      if (sleep < 0.5 || reduced || faceShown < 1) return
      const x = (face.cx + sway.x + face.w * 0.4) / cell
      const y = (face.cy + sway.y - face.h * 0.16) / cell
      const strength = (sleep - 0.5) * 2
      for (let i = 0; i < 3; i++) {
        const u = (time / (BREATH_SECONDS * 3) + i / 3) % 1
        const zx = Math.min(cols - 5, Math.round(x + u * 18))
        const zy = Math.round(y - u * 20)
        const v = 0.9 * strength * Math.sin(u * Math.PI)
        SLEEP_Z.forEach((row, gy) =>
          [...row].forEach((c, gx) => {
            if (c === '#') led(zx + gx, zy + gy, v)
          }),
        )
      }
    }

    function paintWall(time: number) {
      paintSpectrum(time)
      display?.paint(performance.now(), reduced, led)
      paintSleep(time)
      fillLeds()
    }

    function paintDots() {
      const gx0 = Math.max(0, Math.floor((face.cx - face.w * 0.58) / cell))
      const gx1 = Math.min(cols, Math.ceil((face.cx + face.w * 0.58) / cell))
      const gy0 = Math.max(0, Math.floor((face.cy - face.h * 0.64) / cell))
      const gy1 = Math.min(rows, Math.ceil((face.cy + face.h * 0.64) / cell))
      const spanW = (gx1 - gx0) * srcScale
      const drawFace = faceShown > 0 && gx1 > gx0 && gy1 > gy0
      if (drawFace) drawFaceSource()
      const data = drawFace
        ? sourceCtx.getImageData(
            gx0 * srcScale,
            gy0 * srcScale,
            spanW,
            (gy1 - gy0) * srcScale,
          ).data
        : []
      const time = performance.now() * 0.001

      sharpCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      sharpCtx.clearRect(0, 0, width, height)
      sharpCtx.drawImage(grain, 0, 0, width, height)

      outerLen.fill(0)
      innerLen.fill(0)

      for (let gy = gy0; gy < gy1 && drawFace; gy++) {
        let run = 0
        for (let gx = gx0; gx < gx1; gx++) {
          let sum = 0
          const x0 = (gx - gx0) * srcScale
          const y0 = (gy - gy0) * srcScale
          for (let oy = 0; oy < srcScale; oy++) {
            for (let ox = 0; ox < srcScale; ox++) {
              const i = ((y0 + oy) * spanW + (x0 + ox)) * 4
              sum += data[i]
            }
          }
          const cover = sum / (255 * srcScale * srcScale)
          if (faceShown < 1 && hash2(gx, gy) >= faceShown) continue
          if (!stage && faceShown >= 1) {
            if (cover > 0.97) {
              run++
              if (gx === gx1 - 1) copyRun(gx - run + 1, gy, run)
              continue
            }
            if (run) copyRun(gx - run, gy, run)
            run = 0
          }
          if (cover < 0.04) continue

          const flicker = reduced
            ? 1
            : 0.95 + 0.05 * Math.sin(time * 2.4 + gx * 0.63 + gy * 1.07)
          const intensity = cover * flicker
          if (intensity < 0.05) continue

          const x = (gx + 0.5) * cell
          const y = (gy + 0.5) * cell
          const radius = cell * (0.22 + intensity * 0.2)
          const idx =
            intensity >= 1 ? FACE_STEPS - 1 : Math.floor(intensity * FACE_STEPS)

          addDot(outerBuckets, outerLen, idx, x, y, radius)
          if (intensity > 0.35) {
            addDot(innerBuckets, innerLen, idx, x, y, radius * 0.45)
          }
        }
      }

      fillDots(sharpCtx, outerBuckets, outerLen, faceOuter)
      fillDots(sharpCtx, innerBuckets, innerLen, faceInner)
      if (!stage) paintWall(time)

      bloomCtx.setTransform(1, 0, 0, 1, 0, 0)
      bloomCtx.clearRect(0, 0, bloom.width, bloom.height)
      bloomCtx.filter = stage ? 'blur(8px)' : 'blur(5px)'
      bloomCtx.drawImage(
        sharp,
        0,
        0,
        sharp.width,
        sharp.height,
        0,
        0,
        bloom.width,
        bloom.height,
      )
      bloomCtx.filter = 'none'
    }

    function wrapOnScreen() {
      const r = wrap.getBoundingClientRect()
      return (
        r.width > 1 &&
        r.height > 1 &&
        r.bottom > 8 &&
        r.top < window.innerHeight - 8
      )
    }

    function stopLoop() {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    }

    function schedule() {
      raf = requestAnimationFrame(step)
    }

    function startLoop() {
      if (reduced || !visible || !inView || raf) return
      lastT = 0
      schedule()
    }

    function step(now: number) {
      raf = 0
      const dt = lastT ? clamp((now - lastT) / 1000, 0.001, 0.034) : 0.016
      lastT = now

      if (!reduced && wakeStage < 5) {
        if (wakeStage === 0) {
          if (now - startedAt > 580) beginWake(now, 1, 0, 0.52, 720)
        } else if (wakeStage === 1) {
          const u = easeInOutCubic((now - wakeT0) / wakeDur)
          wakeOpen = lerp(wakeFrom, wakeGoal, u)
          if (now - wakeT0 >= wakeDur) {
            wakeOpen = wakeGoal
            wakeStage = 2
            wakeHold = now
          }
        } else if (wakeStage === 2) {
          if (now - wakeHold > 170) beginWake(now, 3, wakeOpen, 0.12, 280)
        } else if (wakeStage === 3) {
          const u = easeInCubic((now - wakeT0) / wakeDur)
          wakeOpen = lerp(wakeFrom, wakeGoal, u)
          if (now - wakeT0 >= wakeDur) {
            wakeOpen = wakeGoal
            beginWake(now, 4, wakeOpen, 1, 700)
          }
        } else if (wakeStage === 4) {
          const u = easeOutQuart((now - wakeT0) / wakeDur)
          wakeOpen = lerp(wakeFrom, wakeGoal, u)
          if (now - wakeT0 >= wakeDur) {
            wakeOpen = 1
            wakeStage = 5
            wakeOpenR = 1
            scheduleBlink(now + 400 + Math.random() * 800)
            nextSaccade = now + 720
            introUntil = now + 180
          }
        }
      }

      if (wakeStage < 5) {
        wakeOpenR += (wakeOpen - wakeOpenR) * (1 - Math.exp(-dt * 7.2))
      } else if (dizzyRecover === 0) {
        wakeOpenR += (wakeOpen - wakeOpenR) * (1 - Math.exp(-dt * 18))
      }

      if (now - startedAt > SAY_AFTER) display?.say(pick, now)
      display?.update(now, !!openRole, reduced)
      const busy = display?.busy() ?? false
      const kind = display?.kind()
      const tabUp = !busy || !!display?.clearing(now, !!openRole)
      notch?.step(tabUp ? 1 : 0, dt)
      faceShown = clamp(
        faceShown + (kind === 'activity' ? -dt / 0.45 : dt / 0.6),
        0,
        1,
      )
      const goal = barGoal(tabUp)
      barClear += (goal.clear - barClear) * (1 - Math.exp(-dt * 8))
      barBelow += (goal.below - barBelow) * (1 - Math.exp(-dt * 6))
      if (!stage) {
        compact +=
          ((kind === 'tagline' ? 1 : 0) - compact) * (1 - Math.exp(-dt * 6.5))
        poseFace()
      }

      asleep =
        presence === 'offline' && now > awakeUntil && !busy && wakeStage >= 5
      sleep += ((asleep ? 1 : 0) - sleep) * (1 - Math.exp(-dt * 3))
      const lidGoal = asleep
        ? 0
        : presence === 'idle' && !pointerActive && !busy
          ? 0.62
          : 1
      lids += (lidGoal - lids) * (1 - Math.exp(-dt * (pointerActive ? 12 : 4)))
      musicLevel += ((music ? 1 : 0) - musicLevel) * (1 - Math.exp(-dt * 2.4))

      const scene = display?.scene() ?? null
      if (scene !== shownScene) {
        shownScene = scene
        if (scene && !pointerActive && wakeStage >= 5 && dizzyRecover === 0) {
          lookAtLocal(face.cx, (textRegion.y + WALL_TEXT_ROWS / 2) * cell)
          nextSaccade = now + 1800
        }
      }

      if (pointerActive && now - lastPointer > 2200) {
        pointerActive = false
        nextSaccade = now + 400
      }

      if (now >= dizzyUntil && dizzyAmt > 0.45 && dizzyRecover === 0) {
        dizzyRecover = 1
        blinkClosing = false
        nextBlink = Number.POSITIVE_INFINITY
      }

      if (dizzyRecover === 0 && now < dizzyUntil) {
        dizzyAmt += (1 - dizzyAmt) * (1 - Math.exp(-dt * 5))
      }

      if (dizzyRecover === 1) {
        blink = clamp(blink + dt * 7.2, 0, 1)
        if (blink >= 1) {
          blink = 1
          dizzyAmt = 0
          dizzyRecover = 2
          recoverHold = now
          lookLX = -0.35 + Math.random() * 0.3
          lookLY = 0.15 + Math.random() * 0.25
          lookRX = 0.2 + Math.random() * 0.45
          lookRY = -0.1 + Math.random() * 0.35
          targetLX = lookLX
          targetLY = lookLY
          targetRX = lookRX
          targetRY = lookRY
        }
      } else if (dizzyRecover === 2) {
        if (now - recoverHold > 100) dizzyRecover = 3
      } else if (dizzyRecover === 3) {
        blink = clamp(blink - dt * 5.2, 0, 1)
        if (blink <= 0) {
          blink = 0
          dizzyRecover = 4
          recoverHold = now
          if (pointerArmed && now - lastPointer < 2800)
            lookAtScreen(pointerX, pointerY)
          else lookAtLocal(face.cx, face.cy + face.h * 0.18)
          scheduleBlink(now + 700)
        }
      } else if (dizzyRecover === 4) {
        if (now - recoverHold > 680) {
          dizzyRecover = 0
          nextSaccade = now + 900
        }
      }

      if (pendingRAt && now >= pendingRAt) {
        targetRX = pendingRX
        targetRY = pendingRY
        pendingRAt = 0
      }

      if (dizzyRecover === 0 && pointerActive && dizzyAmt < 0.2) {
        lookAtScreen(pointerX, pointerY)
      } else if (
        dizzyRecover === 0 &&
        !reduced &&
        dizzyAmt < 0.15 &&
        now > introUntil &&
        now > nextSaccade
      ) {
        if (!stage && Math.random() < 0.62) {
          setLogoLook()
          nextSaccade = now + 2400 + Math.random() * 2800
        } else {
          pickIdleTarget()
          nextSaccade = now + 900 + Math.random() * 2600
        }
      }

      if (asleep) {
        pointerActive = false
        pendingRAt = 0
        targetLX = targetLY = targetRX = targetRY = 0
        blinkClosing = false
        blink = 0
        nextBlink = now + 2500
        nextSaccade = now + 700
      }

      const lDist = Math.hypot(targetLX - lookLX, targetLY - lookLY)
      const rDist = Math.hypot(targetRX - lookRX, targetRY - lookRY)
      const orientSlow = dizzyRecover === 4 ? 0.55 : 1
      const lK = 1 - Math.exp(-dt * (lDist > 0.4 ? 15 : 6.4) * orientSlow)
      const rK = 1 - Math.exp(-dt * (rDist > 0.4 ? 12.5 : 5.4) * orientSlow)
      lookLX += (targetLX - lookLX) * lK
      lookLY += (targetLY - lookLY) * lK
      lookRX += (targetRX - lookRX) * rK
      lookRY += (targetRY - lookRY) * rK

      const avgTX = (targetLX + targetRX) * 0.5
      const avgTY = (targetLY + targetRY) * 0.5
      const headDist = Math.hypot(avgTX - headX, avgTY - headY)
      const headK = 1 - Math.exp(-dt * (headDist > 0.4 ? 7 : 3.4))
      headX += (avgTX - headX) * headK
      headY += (avgTY - headY) * headK

      if (!reduced && wakeStage >= 5 && dizzyRecover === 0) {
        if (now > nextBlink && blink === 0 && !blinkClosing) {
          blinkClosing = true
        }
        if (blinkClosing) {
          blink = clamp(blink + dt * 13, 0, 1)
          if (blink >= 1) {
            blinkClosing = false
            scheduleBlink(now)
          }
        } else if (blink > 0) {
          blink = clamp(blink - dt * 9, 0, 1)
        }
      }

      paintDots()

      if (!reduced && visible && inView) {
        schedule()
      } else {
        stopLoop()
      }
    }

    function onPointer(e: PointerEvent) {
      if (e.pointerType === 'touch') return
      pointerX = e.clientX
      pointerY = e.clientY
      if (!pointerArmed) {
        if (Number.isNaN(pointerOriginX)) {
          pointerOriginX = pointerX
          pointerOriginY = pointerY
          return
        }
        if (
          Math.hypot(pointerX - pointerOriginX, pointerY - pointerOriginY) < 8
        )
          return
        pointerArmed = true
      }
      const now = performance.now()
      lastPointer = now
      if (presence === 'offline' && wakeStage >= 5) {
        const y = pointerY - rectTop
        if (y > 0 && y < displayH) awakeUntil = now + AWAKE_MS
        if (now > awakeUntil) return
      }
      if (wakeStage < 4) beginWake(now, 4, wakeOpen, 1, 500)
      if (dizzyRecover === 0 && dizzyAmt < 0.35) {
        pointerActive = true
        introUntil = 0
      }
      noteSpin(now)
    }

    function onVisibility() {
      visible = document.visibilityState === 'visible'
      if (visible && wakeStage === 0) startedAt = performance.now()
      if (visible) startLoop()
      else stopLoop()
    }

    function onReduceChange() {
      syncReduced()
      if (reduced) {
        stopLoop()
        blink = 0
        wakeOpen = 1
        wakeOpenR = 1
        wakeStage = 5
        setLogoLook()
        snapLook()
        headX = 0
        headY = 0
        dizzyAmt = 0
        dizzyRecover = 0
        paintStill()
      } else {
        if (!Number.isFinite(nextBlink)) scheduleBlink(performance.now())
        startLoop()
      }
    }

    function onScroll() {
      syncRect()
    }

    function onIntersect(entries: IntersectionObserverEntry[]) {
      inView = entries[0].isIntersecting || wrapOnScreen()
      if (inView) {
        syncRect()
        if (!reduced) paintDots()
        startLoop()
      } else {
        stopLoop()
      }
    }

    const ro = new ResizeObserver(() => {
      resize()
      if (reduced) {
        paintStill()
        return
      }
      if (visible && wrapOnScreen()) {
        inView = true
        startLoop()
      }
    })
    ro.observe(wrap)

    const io = new IntersectionObserver(onIntersect, { threshold: 0 })
    io.observe(wrap)

    resize()
    startedAt = performance.now()
    nextSaccade = performance.now() + 2800
    introUntil = reduced ? 0 : performance.now() + 2400

    let introTimer = 0
    if (!reduced) {
      const startAim = aimFromLocal(face.cx, face.cy + face.h * 0.28)
      targetLX = startAim.lx
      targetLY = startAim.ly
      targetRX = startAim.rx
      targetRY = startAim.ry
      snapLook()
      introTimer = window.setTimeout(() => {
        if (!pointerActive && wakeStage >= 4) {
          lookAtLocal(face.cx, face.cy - face.h * 0.18)
        }
      }, 1480)
    } else {
      wakeOpen = 1
      wakeOpenR = 1
      wakeStage = 5
      setLogoLook()
      snapLook()
      headX = 0
      headY = 0
    }

    paintDots()
    inView = wrapOnScreen()

    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onPointer, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    reduceMq.addEventListener('change', onReduceChange)

    startLoop()

    function paintStill() {
      if (display) refreshStill()
      else paintDots()
    }

    function refreshStill() {
      if (!reduced || !display) return
      display.update(performance.now(), !!openRole, reduced)
      const kind = display.scene()?.kind
      notch?.set(kind ? 0 : 1)
      compact = kind === 'tagline' ? 1 : 0
      faceShown = kind === 'activity' ? 0 : 1
      sleep = presence === 'offline' && !kind ? 1 : 0
      lids = sleep ? 0 : presence === 'idle' && !kind ? 0.62 : 1
      const goal = barGoal(!kind)
      barClear = goal.clear
      barBelow = goal.below
      musicLevel = music ? 1 : 0
      poseFace()
      paintDots()
    }

    const roleButtons = [
      ...(hero?.querySelectorAll<HTMLButtonElement>('[data-role]') ?? []),
    ]
    let roleTimer = 0
    let touched = false

    function showRole(button: HTMLButtonElement) {
      window.clearTimeout(roleTimer)
      if (openRole === button) return
      openRole?.setAttribute('aria-pressed', 'false')
      button.setAttribute('aria-pressed', 'true')
      openRole = button
      display?.dismiss(performance.now())
      notch?.show(`role-${button.dataset.role}`)
      refreshStill()
    }

    function hideRole(delay = 220) {
      window.clearTimeout(roleTimer)
      roleTimer = window.setTimeout(() => {
        openRole?.setAttribute('aria-pressed', 'false')
        openRole = null
        notch?.show('name')
        refreshStill()
      }, delay)
    }

    function onRole(e: Event) {
      const button = e.currentTarget as HTMLButtonElement
      const touch = e instanceof PointerEvent && e.pointerType === 'touch'
      if (e.type === 'pointerdown') touched = touch
      else if (e.type === 'click') {
        const keyboard = (e as MouseEvent).detail === 0
        if (openRole === button && (touched || keyboard)) hideRole(0)
        else {
          showRole(button)
          if (touched) hideRole(6000)
        }
      } else if (touch) return
      else if (e.type === 'pointerenter') showRole(button)
      else if (e.type === 'focus') {
        if (button.matches(':focus-visible')) showRole(button)
      } else if (e.type === 'blur' || !button.matches(':focus-visible'))
        hideRole()
    }

    const ROLE_EVENTS = [
      'pointerenter',
      'pointerleave',
      'pointerdown',
      'focus',
      'blur',
      'click',
    ]
    for (const button of roleButtons)
      for (const type of ROLE_EVENTS) button.addEventListener(type, onRole)

    let unwatch = () => {}
    let stillTimer = 0
    if (display) {
      setTagline(pick)
      stillTimer = window.setInterval(() => {
        const before = display.scene()
        if (!reduced) return
        display.say(pick, performance.now())
        display.update(performance.now(), !!openRole, reduced)
        if (display.scene() !== before || before !== shownScene) {
          shownScene = display.scene()
          refreshStill()
        }
      }, 250)
      unwatch = watchStatus((status) => {
        presence = status.presence
        music = !!status.music
        setActivities(status)
        display.setActivities(status, performance.now())
        refreshStill()
      })
    }

    return () => {
      unwatch()
      window.clearTimeout(roleTimer)
      window.clearInterval(stillTimer)
      for (const button of roleButtons)
        for (const type of ROLE_EVENTS) button.removeEventListener(type, onRole)
      stopLoop()
      if (introTimer) window.clearTimeout(introTimer)
      ro.disconnect()
      io.disconnect()
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onVisibility)
      reduceMq.removeEventListener('change', onReduceChange)
    }
  }, [mode])

  return (
    <>
      <div
        ref={wrapRef}
        className="owo-grid pointer-events-none absolute inset-0 z-0 overflow-hidden"
        aria-hidden="true"
      >
        <canvas
          ref={sharpRef}
          className="owo-grid-sharp absolute inset-0 size-full"
        />
        <canvas
          ref={bloomRef}
          className="owo-grid-bloom absolute inset-0 size-full"
        />
      </div>
      {mode === 'hero' && (
        <div className="sr-only">
          <p>{tagline}</p>
          {[activities?.other, activities?.music].map(
            (activity) =>
              activity && (
                <p key={activity.music ? 'music' : 'other'}>
                  {[
                    activity.headline.toLowerCase(),
                    activity.title,
                    activity.detail,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              ),
          )}
        </div>
      )}
    </>
  )
}
