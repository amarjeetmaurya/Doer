import type { BrowserDriver } from '../../browser/snapshot'

export interface RawExcalidrawBoundElement {
  id: string
  type: string
}

export interface RawExcalidrawBinding {
  elementId: string
  focus?: number
  gap?: number
}

export interface RawExcalidrawElement {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  strokeColor?: string
  backgroundColor?: string
  strokeStyle?: string
  strokeWidth?: number
  fillStyle?: string
  roundness?: { type: number } | null
  roughness?: number
  opacity?: number
  text?: string
  containerId?: string | null
  boundElements?: RawExcalidrawBoundElement[] | null
  startBinding?: RawExcalidrawBinding | null
  endBinding?: RawExcalidrawBinding | null
  isDeleted?: boolean
  groupIds?: string[]
}

export interface ExcalidrawAppState {
  scrollX: number
  scrollY: number
  zoom: number
  selectedIds: Set<string>
  viewportWidth: number
  viewportHeight: number
  canvasLeft: number
  canvasTop: number
}

export interface ResolvedShape {
  id: string
  index: number
  type: string
  label?: string
  sceneX1: number
  sceneY1: number
  sceneX2: number
  sceneY2: number
  x1: number
  y1: number
  x2: number
  y2: number
  cx: number
  cy: number
  strokeColor?: string
  backgroundColor?: string
  strokeStyle?: string
  strokeWidth?: number
  fromId?: string
  toId?: string
  selected: boolean
  onScreen: boolean
  source: 'live' | 'memory'
}

export interface LiveSceneSnapshot {
  shapes: ResolvedShape[]
  state: ExcalidrawAppState
  rawCount: number
}

const COLOR_NAMES: Record<string, string> = {
  '#1e1e1e': 'black',
  '#000000': 'black',
  '#e03131': 'red',
  '#2f9e44': 'green',
  '#1971c2': 'blue',
  '#f08c00': 'orange',
  '#ffc9c9': 'pink/red',
  '#b2f2bb': 'light-green',
  '#a5d8ff': 'sky-blue',
  '#ffec99': 'yellow',
  '#ffffff': 'white',
  transparent: 'transparent'
}

export function formatColorName(hex: string | undefined): string | undefined {
  if (!hex) return undefined
  const key = hex.trim().toLowerCase()
  return COLOR_NAMES[key] ?? key
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const s = hex.trim().toLowerCase().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/.test(s)) {
    return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16)]
  }
  if (/^[0-9a-f]{6}$/.test(s)) {
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
  }
  return null
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
  else if (max === gn) h = ((bn - rn) / d + 2) / 6
  else h = ((rn - gn) / d + 4) / 6
  return [h * 360, s, l]
}

export function nearestPresetHex(
  input: string,
  presets: Record<string, string>
): string {
  const lower = input.trim().toLowerCase()
  if (presets[lower]) return presets[lower]
  const rgb = parseHexRgb(lower)
  if (!rgb) return lower
  const [ih, is, il] = rgbToHsl(rgb)
  let bestHex = lower
  let bestDist = Infinity
  for (const hex of new Set(Object.values(presets))) {
    const pRgb = parseHexRgb(hex)
    if (!pRgb) continue
    const [ph, ps, pl] = rgbToHsl(pRgb)
    let dist: number
    if (is < 0.08 && ps < 0.08) {
      dist = Math.abs(il - pl) * 100
    } else if (is >= 0.08 && ps >= 0.08) {
      // Weight hue heavily so pale green (#E8F5E9) maps to green (#b2f2bb), not pink (#ffc9c9).
      const dh = Math.min(Math.abs(ih - ph), 360 - Math.abs(ih - ph))
      dist = dh * 2 + Math.abs(il - pl) * 40 + Math.abs(is - ps) * 15
    } else {
      dist = 500 + Math.abs(il - pl) * 100
    }
    if (dist < bestDist) {
      bestDist = dist
      bestHex = hex
    }
  }
  return bestHex
}

export function isFullyOnScreen(
  shape: Pick<ResolvedShape, 'x1' | 'y1' | 'x2' | 'y2'>,
  viewport: { width: number; height: number },
  margin = 24
): boolean {
  return (
    shape.x1 >= margin &&
    shape.y1 >= margin &&
    shape.x2 <= viewport.width - margin &&
    shape.y2 <= viewport.height - margin
  )
}

export function sceneToScreen(
  sceneX: number,
  sceneY: number,
  state: Pick<ExcalidrawAppState, 'scrollX' | 'scrollY' | 'zoom' | 'canvasLeft' | 'canvasTop'>
): { x: number; y: number } {
  const z = state.zoom > 0 ? state.zoom : 1
  return {
    x: Math.round(state.canvasLeft + (sceneX + state.scrollX) * z),
    y: Math.round(state.canvasTop + (sceneY + state.scrollY) * z)
  }
}

export function resolveExcalidrawScene(
  rawElements: RawExcalidrawElement[],
  state: ExcalidrawAppState
): ResolvedShape[] {
  const active = rawElements.filter((el) => el && !el.isDeleted && typeof el.id === 'string' && typeof el.type === 'string')

  // Map containerId -> bound text strings so labels attach to their parent shape/arrow.
  const boundTextByContainer = new Map<string, string[]>()
  for (const el of active) {
    if (el.type === 'text' && el.containerId && typeof el.text === 'string' && el.text.trim()) {
      const list = boundTextByContainer.get(el.containerId) ?? []
      list.push(el.text.replace(/\s+/g, ' ').trim())
      boundTextByContainer.set(el.containerId, list)
    }
  }

  const shapes: ResolvedShape[] = []
  let index = 1

  for (const el of active) {
    // Skip bound text elements; they are surfaced as `label` on their parent container.
    if (el.type === 'text' && el.containerId) continue

    const w = Number.isFinite(el.width) ? el.width : 0
    const h = Number.isFinite(el.height) ? el.height : 0
    const sx1 = Math.min(el.x, el.x + w)
    const sy1 = Math.min(el.y, el.y + h)
    const sx2 = Math.max(el.x, el.x + w)
    const sy2 = Math.max(el.y, el.y + h)

    const p1 = sceneToScreen(sx1, sy1, state)
    const p2 = sceneToScreen(sx2, sy2, state)
    const cx = Math.round((p1.x + p2.x) / 2)
    const cy = Math.round((p1.y + p2.y) / 2)

    const boundTexts = boundTextByContainer.get(el.id)
    const label =
      el.type === 'text'
        ? el.text?.replace(/\s+/g, ' ').trim() || undefined
        : boundTexts && boundTexts.length > 0
          ? boundTexts.join(' ')
          : undefined

    const onScreen =
      p2.x >= 0 &&
      p1.x <= state.viewportWidth &&
      p2.y >= 0 &&
      p1.y <= state.viewportHeight

    shapes.push({
      id: el.id,
      index: index++,
      type: el.type.toLowerCase(),
      ...(label ? { label } : {}),
      sceneX1: sx1,
      sceneY1: sy1,
      sceneX2: sx2,
      sceneY2: sy2,
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      cx,
      cy,
      strokeColor: el.strokeColor,
      backgroundColor: el.backgroundColor,
      strokeStyle: el.strokeStyle,
      strokeWidth: el.strokeWidth,
      ...(el.startBinding?.elementId ? { fromId: el.startBinding.elementId } : {}),
      ...(el.endBinding?.elementId ? { toId: el.endBinding.elementId } : {}),
      selected: state.selectedIds.has(el.id),
      onScreen,
      source: 'live'
    })
  }

  return shapes
}

const STOP_WORDS = new Set([
  'for',
  'the',
  'this',
  'that',
  'box',
  'rect',
  'rectangle',
  'shape',
  'element',
  'circle',
  'ellipse',
  'diamond',
  'node',
  'label',
  'labeled',
  'with',
  'and'
])

const TYPE_ALIASES: Record<string, string[]> = {
  box: ['rectangle'],
  rect: ['rectangle'],
  rectangle: ['rectangle'],
  square: ['rectangle'],
  circle: ['ellipse'],
  oval: ['ellipse'],
  ellipse: ['ellipse'],
  diamond: ['diamond'],
  arrow: ['arrow'],
  line: ['line'],
  text: ['text'],
  title: ['text'],
  heading: ['text']
}

export function findResolvedShape(
  shapes: ResolvedShape[],
  ref: string | number | undefined
): ResolvedShape | null {
  if (shapes.length === 0) return null
  if (ref === undefined || ref === '') {
    // Prefer currently selected element, else the most recent shape.
    return [...shapes].reverse().find((s) => s.selected) ?? shapes[shapes.length - 1]
  }
  if (typeof ref === 'number') {
    return shapes.find((s) => s.index === ref) ?? null
  }

  const raw = String(ref).trim()
  const lower = raw.toLowerCase()

  // 1. Exact Excalidraw element id match.
  const byId = shapes.find((s) => s.id === raw)
  if (byId) return byId

  // 2. Numeric display index (supports "2" or "#2").
  const numStr = lower.startsWith('#') ? lower.slice(1) : lower
  const asNum = Number(numStr)
  if (numStr && Number.isInteger(asNum) && asNum > 0) {
    const byIdx = shapes.find((s) => s.index === asNum)
    if (byIdx) return byIdx
  }

  // 3. Exact label match (case-insensitive, prefer latest).
  const exactLabel = [...shapes].reverse().find((s) => s.label?.toLowerCase() === lower)
  if (exactLabel) return exactLabel

  // 4. Substring label match (prefer shortest exact-ish match, then latest).
  const subMatches = shapes.filter((s) => s.label?.toLowerCase().includes(lower))
  if (subMatches.length > 0) {
    return subMatches.sort((a, b) => (a.label?.length ?? 999) - (b.label?.length ?? 999) || b.index - a.index)[0]
  }

  // 5. Type alias match (e.g. "rectangle", "box", "arrow", "text").
  const typeTargets = TYPE_ALIASES[lower]
  if (typeTargets) {
    const byType = [...shapes].reverse().find((s) => typeTargets.includes(s.type))
    if (byType) return byType
  }

  // 6. Fuzzy word-token match (e.g. "1 for client" -> "Client", "client box" -> "Client").
  const words = lower.split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
  if (words.length > 0) {
    let best: { shape: ResolvedShape; score: number } | null = null
    for (const s of shapes) {
      const lbl = (s.label ?? '').toLowerCase()
      if (!lbl) continue
      const score = words.reduce((acc, w) => (lbl.includes(w) ? acc + (lbl === w ? 3 : 1) : acc), 0)
      if (score > 0 && (!best || score > best.score || (score === best.score && s.index > best.shape.index))) {
        best = { shape: s, score }
      }
    }
    if (best) return best.shape
  }

  return null
}

export function computeSafeMarqueeBox(
  target: ResolvedShape,
  allShapes: ResolvedShape[],
  viewport: { width: number; height: number },
  defaultPad = 18
): { x1: number; y1: number; x2: number; y2: number } {
  let padL = defaultPad
  let padT = defaultPad
  let padR = defaultPad
  let padB = defaultPad

  for (const other of allShapes) {
    if (other.id === target.id || !other.onScreen) continue
    // Only clamp padding on axes where the two shapes actually overlap in projection.
    const yOverlap = other.y1 < target.y2 + defaultPad && other.y2 > target.y1 - defaultPad
    const xOverlap = other.x1 < target.x2 + defaultPad && other.x2 > target.x1 - defaultPad
    if (yOverlap) {
      if (other.x2 <= target.x1) {
        padL = Math.min(padL, Math.max(4, Math.floor((target.x1 - other.x2) / 2)))
      }
      if (other.x1 >= target.x2) {
        padR = Math.min(padR, Math.max(4, Math.floor((other.x1 - target.x2) / 2)))
      }
    }
    if (xOverlap) {
      if (other.y2 <= target.y1) {
        padT = Math.min(padT, Math.max(4, Math.floor((target.y1 - other.y2) / 2)))
      }
      if (other.y1 >= target.y2) {
        padB = Math.min(padB, Math.max(4, Math.floor((other.y1 - target.y2) / 2)))
      }
    }
  }

  // Guarantee the marquee drag start point (x1, y1) never falls inside another shape,
  // otherwise Excalidraw grabs and drags that neighboring shape instead of drawing a selection box.
  const extraY = target.type === 'text' ? 4 : 0
  let x1 = Math.max(2, target.x1 - padL)
  let y1 = Math.max(2, target.y1 - padT - extraY)
  const x2 = Math.min(Math.max(viewport.width - 2, target.x2 + 2), target.x2 + padR)
  const y2 = Math.min(Math.max(viewport.height - 2, target.y2 + 2), target.y2 + padB + extraY)

  for (const other of allShapes) {
    if (other.id === target.id || !other.onScreen) continue
    if (other.type === 'arrow' || other.type === 'line') continue
    const startInside = x1 >= other.x1 - 2 && x1 <= other.x2 + 2 && y1 >= other.y1 - 2 && y1 <= other.y2 + 2
    if (startInside) {
      // Shift start just outside the right or bottom edge, preferring whichever stays smaller.
      const shiftX = other.x2 + 4
      const shiftY = other.y2 + 4
      if (shiftX < target.cx && shiftX <= other.x2 + 12) {
        x1 = shiftX
      } else if (shiftY < target.cy) {
        y1 = shiftY
      } else {
        x1 = Math.max(x1, target.x1 + 2)
      }
    }
  }

  return { x1, y1, x2, y2 }
}

export function formatSceneSummary(
  shapes: ResolvedShape[],
  state?: Pick<ExcalidrawAppState, 'zoom'>,
  maxItems = 25
): string {
  if (shapes.length === 0) {
    return '[Excalidraw canvas: empty]'
  }
  const zoomPct = state ? Math.round((state.zoom > 0 ? state.zoom : 1) * 100) : 100
  const byId = new Map(shapes.map((s) => [s.id, s]))
  const shown = shapes.slice(0, maxItems)
  const lines = shown.map((s) => {
    const labelPart = s.label ? ` "${s.label.slice(0, 60)}"` : ''
    if (s.type === 'arrow' && (s.fromId || s.toId)) {
      const a = s.fromId ? byId.get(s.fromId) : undefined
      const b = s.toId ? byId.get(s.toId) : undefined
      const fromTxt = a ? `#${a.index}${a.label ? `(${a.label.slice(0, 20)})` : ''}` : '?'
      const toTxt = b ? `#${b.index}${b.label ? `(${b.label.slice(0, 20)})` : ''}` : '?'
      const sel = s.selected ? ' [SELECTED]' : ''
      return `- #${s.index} arrow${labelPart} ${fromTxt} -> ${toTxt}${sel}`
    }
    const styles: string[] = []
    const stroke = formatColorName(s.strokeColor)
    if (stroke) styles.push(`stroke=${stroke}`)
    const bg = formatColorName(s.backgroundColor)
    if (bg && s.type !== 'text' && s.type !== 'arrow' && s.type !== 'line') styles.push(`bg=${bg}`)
    if (s.strokeStyle && s.type !== 'text') styles.push(s.strokeStyle)
    const stylePart = styles.length > 0 ? ` (${styles.join(', ')})` : ''
    const flags: string[] = []
    if (s.selected) flags.push('[SELECTED]')
    if (!s.onScreen) flags.push('[off-screen]')
    const flagPart = flags.length > 0 ? ` ${flags.join(' ')}` : ''
    return `- #${s.index} ${s.type}${labelPart}${stylePart}${flagPart}`
  })
  const overflow = shapes.length > maxItems ? `\n...and ${shapes.length - maxItems} more element(s)` : ''
  return `[Excalidraw canvas — zoom ${zoomPct}%, ${shapes.length} element(s)]:\n${lines.join('\n')}${overflow}`
}

interface RawBridgeScene {
  elements: RawExcalidrawElement[]
  state: {
    scrollX?: number
    scrollY?: number
    zoom?: number | { value?: number }
    selectedElementIds?: Record<string, boolean>
  }
  viewportWidth: number
  viewportHeight: number
  canvasLeft: number
  canvasTop: number
}

export async function readLiveScene(browser: BrowserDriver): Promise<LiveSceneSnapshot | null> {
  try {
    const raw = await browser.evalInPage<RawBridgeScene | null>(`(() => {
      try {
        const elStr = localStorage.getItem('excalidraw');
        const stStr = localStorage.getItem('excalidraw-state');
        if (!elStr && !stStr) return null;
        const elements = elStr ? JSON.parse(elStr) : [];
        if (!Array.isArray(elements)) return null;
        const state = stStr ? JSON.parse(stStr) : {};
        const c = document.querySelector('canvas.excalidraw__canvas') || document.querySelector('canvas');
        const rect = c ? c.getBoundingClientRect() : { left: 0, top: 0 };
        return {
          elements,
          state: state && typeof state === 'object' ? state : {},
          viewportWidth: window.innerWidth || 1280,
          viewportHeight: window.innerHeight || 720,
          canvasLeft: Math.round(rect.left || 0),
          canvasTop: Math.round(rect.top || 0)
        };
      } catch {
        return null;
      }
    })()`)
    if (!raw || !Array.isArray(raw.elements)) return null

    const zoomVal =
      typeof raw.state.zoom === 'number'
        ? raw.state.zoom
        : typeof raw.state.zoom?.value === 'number'
          ? raw.state.zoom.value
          : 1
    const selectedIds = new Set<string>()
    if (raw.state.selectedElementIds && typeof raw.state.selectedElementIds === 'object') {
      for (const [id, isSel] of Object.entries(raw.state.selectedElementIds)) {
        if (isSel) selectedIds.add(id)
      }
    }
    const appState: ExcalidrawAppState = {
      scrollX: Number.isFinite(raw.state.scrollX) ? Number(raw.state.scrollX) : 0,
      scrollY: Number.isFinite(raw.state.scrollY) ? Number(raw.state.scrollY) : 0,
      zoom: zoomVal > 0 ? zoomVal : 1,
      selectedIds,
      viewportWidth: raw.viewportWidth || 1280,
      viewportHeight: raw.viewportHeight || 720,
      canvasLeft: raw.canvasLeft || 0,
      canvasTop: raw.canvasTop || 0
    }
    return {
      shapes: resolveExcalidrawScene(raw.elements, appState),
      state: appState,
      rawCount: raw.elements.length
    }
  } catch {
    return null
  }
}

export async function getExcalidrawContext(browser: BrowserDriver): Promise<string> {
  const live = await readLiveScene(browser)
  if (!live) return '[Excalidraw canvas: scene not readable yet — you can still draw with excalidraw_draw / excalidraw_mermaid / excalidraw_write.]'
  return formatSceneSummary(live.shapes, live.state)
}
