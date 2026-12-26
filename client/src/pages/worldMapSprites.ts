// Small pictures the World Map draws again and again: name labels and player
// tokens. Canvas shadows (shadowBlur) and text are the slowest things to draw,
// and a full server has hundreds of each on screen in every frame, so each one
// is painted once and copied from then on.

const MAX_SPRITES = 1500

interface Sprite {
  image: HTMLCanvasElement
  // Size in CSS pixels.
  width: number
  height: number
}

const sprites = new Map<string, Sprite>()

export function clearSprites(): void {
  sprites.clear()
}

function sprite(
  key: string,
  dpr: number,
  size: (ctx: CanvasRenderingContext2D) => { width: number; height: number },
  paint: (ctx: CanvasRenderingContext2D) => void,
): Sprite | null {
  const known = sprites.get(key)
  if (known) return known
  const image = document.createElement('canvas')
  const ctx = image.getContext('2d')
  if (!ctx) return null
  const { width, height } = size(ctx)
  // Setting the size clears the context, so paint() sets its own font.
  image.width = Math.max(1, Math.ceil(width * dpr))
  image.height = Math.max(1, Math.ceil(height * dpr))
  ctx.scale(dpr, dpr)
  paint(ctx)
  if (sprites.size >= MAX_SPRITES) sprites.clear()
  const made = { image, width: image.width / dpr, height: image.height / dpr }
  sprites.set(key, made)
  return made
}

const LABEL_PAD = 4

export interface LabelStyle {
  size: number
  weight: number
  color: string
  shadow?: string
}

/** The label's picture; its text is centred, on a baseline at `baseline`. */
export function labelSprite(text: string, style: LabelStyle, dpr: number): (Sprite & { baseline: number }) | null {
  // Zooming changes the size a little every step: half a pixel is close enough.
  const size = Math.round(style.size * 2) / 2
  const font = `${style.weight} ${size}px ui-sans-serif, system-ui, sans-serif`
  const baseline = LABEL_PAD + size
  const made = sprite(
    `label|${text}|${font}|${style.color}|${style.shadow ?? ''}|${dpr}`,
    dpr,
    (ctx) => {
      ctx.font = font
      return { width: ctx.measureText(text).width + LABEL_PAD * 2, height: size * 1.3 + LABEL_PAD * 2 }
    },
    (ctx) => {
      ctx.font = font
      ctx.fillStyle = style.color
      if (style.shadow) {
        ctx.shadowColor = style.shadow
        ctx.shadowBlur = 3 * dpr
        ctx.shadowOffsetY = dpr
      }
      ctx.fillText(text, LABEL_PAD, baseline)
    },
  )
  return made && { ...made, baseline }
}

/** Draws `text` centred on x with its baseline on y, on whole device pixels. */
export function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: LabelStyle, dpr: number): void {
  const label = labelSprite(text, style, dpr)
  if (!label) return
  const left = Math.round((x - label.width / 2) * dpr) / dpr
  const top = Math.round((y - label.baseline) * dpr) / dpr
  ctx.drawImage(label.image, left, top, label.width, label.height)
}

/** The top-down survivor token: soft shadow, dark rim, colour and glyph. */
export function drawPlayerToken(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  colors: { fill: string; rim: string; glyph: string },
  dpr: number,
): void {
  const r = Math.round(radius * 2) / 2
  const half = Math.ceil(r * 1.2) + 6
  const token = sprite(
    `token|${r}|${colors.fill}|${colors.rim}|${colors.glyph}|${dpr}`,
    dpr,
    () => ({ width: half * 2, height: half * 2 }),
    (c) => {
      c.translate(half, half)
      // Ground shadow
      c.fillStyle = 'rgba(0,0,0,0.35)'
      c.beginPath()
      c.ellipse(0, r * 0.8, r * 0.8, r * 0.3, 0, 0, Math.PI * 2)
      c.fill()
      // A dark rim keeps the marker legible over any terrain
      c.save()
      c.shadowColor = 'rgba(0,0,0,0.5)'
      c.shadowBlur = 4 * dpr
      c.shadowOffsetY = dpr
      c.beginPath()
      c.arc(0, 0, r, 0, Math.PI * 2)
      c.fillStyle = colors.rim
      c.fill()
      c.restore()
      c.beginPath()
      c.arc(0, 0, r * 0.84, 0, Math.PI * 2)
      c.fillStyle = colors.fill
      c.fill()
      // Head over shoulders, dropped when it would blur. The shoulders are a
      // dome so the pair never reads as a face.
      if (r >= 6.5) {
        c.fillStyle = colors.glyph
        c.beginPath()
        c.arc(0, -r * 0.28, r * 0.3, 0, Math.PI * 2)
        c.fill()
        c.beginPath()
        c.arc(0, r * 0.58, r * 0.56, Math.PI, 0)
        c.closePath()
        c.fill()
      }
    },
  )
  if (!token) return
  ctx.drawImage(token.image, x - token.width / 2, y - token.height / 2, token.width, token.height)
}

const BUCKET = 96

/**
 * Keeps labels from piling up on each other: take() answers false for a box
 * that touches one already taken. The answer depends only on the boxes'
 * positions relative to each other, so labels don't flicker while panning.
 */
export function createLabelSlots() {
  const buckets = new Map<string, Array<[number, number, number, number]>>()
  return {
    take(left: number, top: number, right: number, bottom: number): boolean {
      const keys: string[] = []
      for (let bx = Math.floor(left / BUCKET); bx <= Math.floor(right / BUCKET); bx++) {
        for (let by = Math.floor(top / BUCKET); by <= Math.floor(bottom / BUCKET); by++) {
          const key = `${bx}|${by}`
          keys.push(key)
          for (const [l, t, r, b] of buckets.get(key) ?? []) {
            if (left < r && right > l && top < b && bottom > t) return false
          }
        }
      }
      for (const key of keys) {
        const bucket = buckets.get(key)
        if (bucket) bucket.push([left, top, right, bottom])
        else buckets.set(key, [[left, top, right, bottom]])
      }
      return true
    },
  }
}
