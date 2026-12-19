export type Pt = { x: number; y: number }

const SIZE = { w: 1395, h: 609 }

const trace = (points: number[][]): Pt[] =>
  points.map(([x, y]) => ({
    x: (x - SIZE.w / 2) / SIZE.w,
    y: (y - SIZE.h / 2) / SIZE.w,
  }))

const [leftCenter, rightCenter] = trace([
  [246, 243],
  [1160, 248],
])

export const FACE = {
  aspect: SIZE.w / SIZE.h,
  eyeRadius: 210 / SIZE.w,
  eyeStroke: 56 / SIZE.w,
  mouthStroke: 64 / SIZE.w,
  pupilRadius: 89 / SIZE.w,
  leftCenter,
  rightCenter,
  leftEye: trace([
    [252, 50],
    [315, 72],
    [380, 120],
    [405, 185],
    [429, 262],
    [429, 330],
    [397, 385],
    [330, 422],
    [258, 434],
    [178, 420],
    [108, 382],
    [72, 328],
    [62, 270],
    [76, 200],
    [112, 140],
    [178, 88],
  ]),
  rightEye: trace([
    [1188, 72],
    [1255, 106],
    [1310, 166],
    [1335, 245],
    [1328, 315],
    [1287, 377],
    [1225, 412],
    [1150, 424],
    [1073, 412],
    [1023, 362],
    [990, 295],
    [987, 225],
    [1008, 158],
    [1058, 112],
    [1120, 90],
  ]),
  mouth: trace([
    [554, 374],
    [550, 440],
    [555, 500],
    [576, 538],
    [613, 553],
    [652, 533],
    [692, 480],
    [722, 437],
    [742, 480],
    [765, 530],
    [803, 553],
    [847, 528],
    [881, 465],
    [893, 380],
  ]),
  logoLook: { left: { x: -1.04, y: 0.12 }, right: { x: 0.83, y: -0.64 } },
}

export function smoothPath(points: Pt[], closed: boolean) {
  const n = points.length
  const at = (i: number) =>
    closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]
  const path = new Path2D()
  path.moveTo(points[0].x, points[0].y)
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    path.bezierCurveTo(
      b.x + (c.x - a.x) / 6,
      b.y + (c.y - a.y) / 6,
      c.x - (d.x - b.x) / 6,
      c.y - (d.y - b.y) / 6,
      c.x,
      c.y,
    )
  }
  if (closed) path.closePath()
  return path
}
