import { z } from 'zod'
import { logLine } from '../../core/logger'
import { ensureSiteTab, type SkillDefinition } from './helpers'
import {
  computeSafeMarqueeBox,
  findResolvedShape,
  formatColorName,
  formatSceneSummary,
  isFullyOnScreen,
  nearestPresetHex,
  readLiveScene,
  type ExcalidrawAppState,
  type LiveSceneSnapshot,
  type ResolvedShape
} from './excalidraw-scene'

const EXCALIDRAW_URL = 'https://excalidraw.com/'

interface SceneShape {
  id: number
  shape: string
  label?: string
  x1: number
  y1: number
  x2: number
  y2: number
  cx: number
  cy: number
  createdAt: number
}

let textSlot = 0
let nextShapeId = 1
const shapes: SceneShape[] = []

function memoryToResolved(s: SceneShape): ResolvedShape {
  return {
    id: `local-${s.id}`,
    index: s.id,
    type: s.shape.toLowerCase(),
    ...(s.label ? { label: s.label } : {}),
    sceneX1: s.x1,
    sceneY1: s.y1,
    sceneX2: s.x2,
    sceneY2: s.y2,
    x1: s.x1,
    y1: s.y1,
    x2: s.x2,
    y2: s.y2,
    cx: s.cx,
    cy: s.cy,
    selected: false,
    onScreen: true,
    source: 'memory'
  }
}

async function resolveScene(
  browser: Parameters<SkillDefinition['run']>[1]['browser']
): Promise<{ shapes: ResolvedShape[]; state: ExcalidrawAppState | null; live: LiveSceneSnapshot | null }> {
  const live = await readLiveScene(browser)
  if (!live) {
    return {
      shapes: shapes.map(memoryToResolved),
      state: null,
      live: null
    }
  }
  // Bridge Excalidraw's ~300–500ms localStorage debounce by merging very recently drawn
  // in-memory shapes if they are not yet visible in the live snapshot.
  const now = Date.now()
  const merged = [...live.shapes]
  let nextIdx = merged.length + 1
  for (const m of shapes) {
    if (now - m.createdAt > 2500) continue
    const alreadyInLive = live.shapes.some((ls) => {
      const sameLabel = Boolean(m.label && ls.label && ls.label.toLowerCase() === m.label.toLowerCase())
      const closePos = Math.abs(ls.cx - m.cx) < 40 && Math.abs(ls.cy - m.cy) < 40
      return sameLabel || (ls.type === m.shape.toLowerCase() && closePos)
    })
    if (!alreadyInLive) {
      merged.push({ ...memoryToResolved(m), index: nextIdx++ })
    }
  }
  return { shapes: merged, state: live.state, live }
}

function overlapsAny(
  list: Array<{ x1: number; y1: number; x2: number; y2: number; onScreen?: boolean }>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pad = 20
): boolean {
  return list.some(
    (s) =>
      s.onScreen !== false &&
      x1 < s.x2 + pad &&
      x2 > s.x1 - pad &&
      y1 < s.y2 + pad &&
      y2 > s.y1 - pad
  )
}

async function hasVisibleStylePanel(
  browser: Parameters<SkillDefinition['run']>[1]['browser']
): Promise<boolean> {
  return await browser
    .evalInPage<boolean>(`(() => {
      const legends = Array.from(document.querySelectorAll('legend, h3, h4'))
        .map(el => (el.textContent || '').trim().toLowerCase());
      return legends.some(t => t === 'stroke' || t === 'stroke style' || t === 'font size' || t === 'background');
    })()`)
    .catch(() => false)
}

async function bringShapeOnScreen(
  ctx: Parameters<SkillDefinition['run']>[1],
  target: ResolvedShape,
  viewport: { width: number; height: number }
): Promise<ResolvedShape> {
  if (isFullyOnScreen(target, viewport, 24) || !ctx.browser.drag) return target
  const dx = Math.round(viewport.width / 2) - target.cx
  const dy = Math.round(viewport.height / 2) - target.cy
  const stepX = Math.max(-420, Math.min(420, dx))
  const stepY = Math.max(-320, Math.min(320, dy))
  const startX = Math.round(viewport.width / 2)
  const startY = Math.round(viewport.height / 2)
  await selectToolByKey(ctx, 'h')
  await ctx.browser.drag(startX, startY, startX + stepX, startY + stepY, 12)
  await new Promise((r) => setTimeout(r, 250))
  const refreshed = await readLiveScene(ctx.browser)
  if (!refreshed) return target
  return refreshed.shapes.find((s) => s.id === target.id) ?? findResolvedShape(refreshed.shapes, target.label ?? target.index) ?? target
}

const SHAPE_KEYS: Record<string, { label: string; key: string }> = {
  rectangle: { label: 'Rectangle', key: 'r' },
  rect: { label: 'Rectangle', key: 'r' },
  box: { label: 'Rectangle', key: 'r' },
  diamond: { label: 'Diamond', key: 'd' },
  ellipse: { label: 'Ellipse', key: 'o' },
  circle: { label: 'Ellipse', key: 'o' },
  arrow: { label: 'Arrow', key: 'a' },
  line: { label: 'Line', key: 'l' },
  draw: { label: 'Draw', key: 'p' },
  pen: { label: 'Draw', key: 'p' },
  note: { label: 'Note', key: 'n' },
  eraser: { label: 'Eraser', key: 'e' }
}

async function selectToolByKey(
  ctx: Parameters<SkillDefinition['run']>[1],
  key: string
): Promise<void> {
  // Exit any active Excalidraw text editor first so the shortcut doesn't get typed as text.
  await ctx.browser.pressKey('Escape')
  await new Promise((r) => setTimeout(r, 100))
  await ctx.browser.pressKey(key)
  await new Promise((r) => setTimeout(r, 150))
}

async function isAreaOccupied(ctx: Parameters<SkillDefinition['run']>[1]): Promise<boolean> {
  return await ctx.browser
    .evalInPage<boolean>(`(() => {
      const c = document.querySelector('canvas.excalidraw__canvas') || document.querySelector('canvas');
      if (!c) return false;
      const g = c.getContext('2d');
      if (!g) return false;
      const w = c.width, h = c.height;
      if (w < 100 || h < 100) return false;
      const bg = g.getImageData(Math.min(10, w - 1), Math.min(10, h - 1), 1, 1).data;
      const dpr = window.devicePixelRatio || 1;
      const x0 = Math.max(0, Math.floor(340 * dpr));
      const y0 = Math.max(0, Math.floor(180 * dpr));
      const sw = Math.max(10, Math.min(w - x0, Math.floor(620 * dpr)));
      const sh = Math.max(10, Math.min(h - y0, Math.floor(320 * dpr)));
      const data = g.getImageData(x0, y0, sw, sh).data;
      let hits = 0;
      const stride = 24 * 4;
      for (let i = 0; i < data.length; i += stride) {
        const diff =
          Math.abs(data[i] - bg[0]) +
          Math.abs(data[i + 1] - bg[1]) +
          Math.abs(data[i + 2] - bg[2]);
        if (diff > 36) {
          hits++;
          if (hits > 6) return true;
        }
      }
      return false;
    })()`)
    .catch(() => false)
}

async function panToEmptySpace(ctx: Parameters<SkillDefinition['run']>[1]): Promise<void> {
  if (!ctx.browser.drag) return
  for (let attempt = 0; attempt < 3; attempt++) {
    const busy = await isAreaOccupied(ctx)
    if (!busy) return
    await selectToolByKey(ctx, 'h')
    await ctx.browser.drag(760, 560, 760, 180, 12)
    await new Promise((r) => setTimeout(r, 150))
  }
}

interface StyleArgs {
  color?: string
  background?: string
  strokeStyle?: string
  strokeWidth?: string
  fillStyle?: string
  sloppiness?: string
  edges?: string
  fontSize?: string
  fontFamily?: string
  align?: string
  action?: 'duplicate' | 'delete'
}

async function applyStyleControls(
  ctx: Parameters<SkillDefinition['run']>[1],
  args: StyleArgs
): Promise<{ applied: string[]; missed: string[] }> {
  const COLOR_HEX: Record<string, string> = {
    black: '#1e1e1e',
    '#000': '#1e1e1e',
    '#000000': '#1e1e1e',
    red: '#e03131',
    green: '#2f9e44',
    blue: '#1971c2',
    orange: '#f08c00',
    yellow: '#f08c00'
  }
  const BG_HEX: Record<string, string> = {
    transparent: 'transparent',
    red: '#ffc9c9',
    pink: '#ffc9c9',
    green: '#b2f2bb',
    blue: '#a5d8ff',
    yellow: '#ffec99'
  }
  const FONT_SIZE_MAP: Record<string, string[]> = {
    s: ['small', 's'],
    small: ['small', 's'],
    m: ['medium', 'm'],
    medium: ['medium', 'm'],
    l: ['large', 'l'],
    large: ['large', 'l'],
    xl: ['extra large', 'xl'],
    'extra large': ['extra large', 'xl']
  }
  const FONT_FAMILY_MAP: Record<string, string[]> = {
    hand: ['hand-drawn', 'hand'],
    normal: ['normal'],
    code: ['code']
  }

  const applied: string[] = []
  const missed: string[] = []
  const clickMatching = async (expr: string, label: string): Promise<void> => {
    const ok = await ctx.browser.evalInPage<boolean>(expr).catch(() => false)
    if (ok) {
      applied.push(label)
      await new Promise((r) => setTimeout(r, 90))
    } else {
      missed.push(label)
    }
  }
  const clickInSection = async (
    sectionTitle: string,
    candidates: string[],
    fallbackIndex: number,
    label: string
  ): Promise<void> => {
    await clickMatching(
      `(() => {
        const target = ${JSON.stringify(sectionTitle.toLowerCase())};
        const cands = ${JSON.stringify(candidates.map((c) => c.toLowerCase()))};
        const fallbackIdx = ${fallbackIndex};
        const fieldsets = Array.from(document.querySelectorAll('fieldset'));
        let container = fieldsets.find(f => {
          const leg = f.querySelector('legend');
          const txt = (leg?.textContent || '').trim().toLowerCase();
          return txt === target || txt.startsWith(target);
        });
        if (!container) {
          const heads = Array.from(document.querySelectorAll('h3, h4, legend, div'));
          const h = heads.find(el => {
            if (el.children.length > 0) return false;
            const txt = (el.textContent || '').trim().toLowerCase();
            return txt === target;
          });
          if (h) container = h.parentElement;
        }
        if (!container) return false;
        const raw = Array.from(container.querySelectorAll('button, label, [role="radio"]'));
        const controls = raw.filter(el => !raw.some(other => other !== el && other.contains(el)));
        if (controls.length === 0) return false;
        const matchText = (el) => {
          const inner = el.querySelector('input, button');
          return [
            el.getAttribute('aria-label'),
            el.getAttribute('title'),
            el.getAttribute('data-testid'),
            el.textContent,
            inner?.getAttribute('aria-label'),
            inner?.getAttribute('title'),
            inner?.getAttribute('value')
          ].filter(Boolean).join(' ').toLowerCase();
        };
        const byLabel = controls.find(el => {
          const txt = matchText(el);
          return cands.some(c => txt.includes(c));
        });
        const chosen = byLabel || (fallbackIdx >= 0 && fallbackIdx < controls.length ? controls[fallbackIdx] : null);
        if (!chosen) return false;
        chosen.click();
        const innerInput = chosen.querySelector('input[type="radio"]');
        if (innerInput) innerInput.click();
        return true;
      })()`,
      label
    )
  }

  const clickSwatchInSection = async (
    sectionTitle: string,
    hex: string,
    label: string
  ): Promise<void> => {
    await clickMatching(
      `(() => {
        const target = ${JSON.stringify(sectionTitle.toLowerCase())};
        const hex = ${JSON.stringify(hex.toLowerCase())};
        const matchesHex = (b) => {
          const al = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
          return al === hex || al.includes(hex);
        };
        // 1. Prefer swatch inside the matching Stroke / Background section.
        const fieldsets = Array.from(document.querySelectorAll('fieldset'));
        let container = fieldsets.find(f => {
          const leg = f.querySelector('legend');
          const txt = (leg?.textContent || '').trim().toLowerCase();
          return txt === target;
        });
        if (!container) {
          const heads = Array.from(document.querySelectorAll('h3, h4, legend, div'));
          const h = heads.find(el => el.children.length === 0 && (el.textContent || '').trim().toLowerCase() === target);
          if (h) container = h.parentElement;
        }
        if (container) {
          const scoped = Array.from(container.querySelectorAll('button')).find(matchesHex);
          if (scoped) {
            scoped.click();
            return true;
          }
        }
        // 2. Fallback to any swatch button matching the hex.
        const fallback = Array.from(document.querySelectorAll('button')).find(matchesHex);
        if (!fallback) return false;
        fallback.click();
        return true;
      })()`,
      label
    )
  }

  if (args.color) {
    const c = String(args.color).toLowerCase()
    const hex = nearestPresetHex(c, COLOR_HEX)
    const display = formatColorName(hex) ?? hex
    await clickSwatchInSection('stroke', hex, hex === COLOR_HEX[c] || hex === c ? `color=${c}` : `color=${display}`)
  }

  if (args.background) {
    const bg = String(args.background).toLowerCase()
    const hex = nearestPresetHex(bg, BG_HEX)
    const display = formatColorName(hex) ?? hex
    await clickSwatchInSection('background', hex, hex === BG_HEX[bg] || hex === bg ? `background=${bg}` : `background=${display}`)
  }

  if (args.strokeStyle) {
    const ss = String(args.strokeStyle).toLowerCase()
    const idxMap: Record<string, number> = { solid: 0, dashed: 1, dotted: 2 }
    await clickInSection('stroke style', [ss], idxMap[ss] ?? -1, `strokeStyle=${ss}`)
  }

  if (args.strokeWidth) {
    const sw = String(args.strokeWidth).toLowerCase()
    const swMap: Record<string, { cands: string[]; idx: number }> = {
      thin: { cands: ['thin'], idx: 0 },
      bold: { cands: ['bold'], idx: 1 },
      'extra-bold': { cands: ['extra bold', 'extra-bold', 'extrabold'], idx: 2 }
    }
    const entry = swMap[sw] ?? { cands: [sw], idx: -1 }
    await clickInSection('stroke width', entry.cands, entry.idx, `strokeWidth=${sw}`)
  }

  if (args.fillStyle) {
    const fs = String(args.fillStyle).toLowerCase()
    const fsMap: Record<string, { cands: string[]; idx: number }> = {
      hachure: { cands: ['hachure'], idx: 0 },
      'cross-hatch': { cands: ['cross-hatch', 'cross hatch'], idx: 1 },
      solid: { cands: ['solid'], idx: 2 }
    }
    const entry = fsMap[fs] ?? { cands: [fs], idx: -1 }
    await clickInSection('fill', entry.cands, entry.idx, `fillStyle=${fs}`)
  }

  if (args.sloppiness) {
    const sl = String(args.sloppiness).toLowerCase()
    const idxMap: Record<string, number> = { architect: 0, artist: 1, cartoonist: 2 }
    await clickInSection('sloppiness', [sl], idxMap[sl] ?? -1, `sloppiness=${sl}`)
  }

  if (args.edges) {
    const ed = String(args.edges).toLowerCase()
    const idxMap: Record<string, number> = { sharp: 0, round: 1 }
    await clickInSection('edges', [ed], idxMap[ed] ?? -1, `edges=${ed}`)
  }

  if (args.fontSize) {
    const fs = String(args.fontSize).toLowerCase()
    const candidates = FONT_SIZE_MAP[fs] ?? [fs]
    await clickMatching(
      `(() => {
        const cands = ${JSON.stringify(candidates)};
        const btns = Array.from(document.querySelectorAll('button, label, [role="radio"]'));
        const btn = btns.find(b => {
          const al = (b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || '').trim().toLowerCase();
          return cands.includes(al);
        });
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
      `fontSize=${fs.toUpperCase()}`
    )
  }

  if (args.fontFamily) {
    const ff = String(args.fontFamily).toLowerCase()
    const candidates = FONT_FAMILY_MAP[ff] ?? [ff]
    await clickMatching(
      `(() => {
        const cands = ${JSON.stringify(candidates)};
        const btns = Array.from(document.querySelectorAll('button, label, [role="radio"]'));
        const btn = btns.find(b => {
          const al = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim().toLowerCase();
          return cands.some(c => al === c || al.includes(c));
        });
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
      `fontFamily=${ff}`
    )
  }

  if (args.align) {
    const aln = String(args.align).toLowerCase()
    await clickMatching(
      `(() => {
        const btns = Array.from(document.querySelectorAll('button, label, [role="radio"]'));
        const btn = btns.find(b => {
          const al = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
          return al.includes(${JSON.stringify(aln)}) && (al.includes('align') || al.includes('left') || al.includes('center') || al.includes('right'));
        });
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
      `align=${aln}`
    )
  }

  if (args.action === 'delete') {
    await ctx.browser.pressKey('Delete')
    applied.push('delete')
  } else if (args.action === 'duplicate') {
    await clickMatching(
      `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /duplicate/i.test(b.getAttribute('aria-label') || b.getAttribute('title') || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
      'duplicate'
    )
  }

  return { applied, missed }
}

export const excalidrawSkills: Record<string, SkillDefinition> = {
  excalidraw_clear: {
    name: 'excalidraw_clear',
    description:
      'Clear/empty the entire Excalidraw canvas in 1 step (Ctrl+A then Delete). Always use this when asked to remove everything or empty the canvas — never set color="transparent" to hide shapes.',
    argsSchema: z.object({}),
    run: async (_args, ctx) => {
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      await selectToolByKey(ctx, 'v')
      if (ctx.browser.clickAt) {
        const vp = await ctx.browser
          .evalInPage<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
          .catch(() => ({ w: 1280, h: 720 }))
        await ctx.browser.clickAt(Math.round(vp.w / 2), Math.round(vp.h / 2), undefined, 1)
        await new Promise((r) => setTimeout(r, 120))
      }
      await ctx.browser.pressKey('Control+a')
      await new Promise((r) => setTimeout(r, 150))
      await ctx.browser.pressKey('Delete')
      await new Promise((r) => setTimeout(r, 450))
      shapes.length = 0
      textSlot = 0
      const live = await readLiveScene(ctx.browser)
      const remaining = live?.shapes.length ?? 0
      logLine('skill', `excalidraw_clear remaining=${remaining}`)
      if (remaining > 0) {
        return {
          ok: false,
          message: `Tried clearing the canvas with Ctrl+A + Delete, but ${remaining} element(s) remain. Make sure the Doer Bridge extension is reloaded and try again.`
        }
      }
      return { ok: true, message: 'Cleared the Excalidraw canvas (0 elements remaining).' }
    }
  },

  excalidraw_list_shapes: {
    name: 'excalidraw_list_shapes',
    description:
      'Read the live Excalidraw canvas (including shapes drawn/moved/styled manually) and list every element with its #index, label, type, colors, stroke style, and selection state.',
    argsSchema: z.object({}),
    run: async (_args, ctx) => {
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      const scene = await resolveScene(ctx.browser)
      const summary = formatSceneSummary(scene.shapes, scene.state ?? undefined, 40)
      logLine('skill', `excalidraw_list_shapes count=${scene.shapes.length} source=${scene.live ? 'live' : 'memory'}`)
      return { ok: true, message: summary }
    }
  },

  excalidraw_draw: {
    name: 'excalidraw_draw',
    description:
      'Draw a shape on Excalidraw canvas, optionally labeled and positioned relative to the last shape (omit position when drawing multiple shapes so they auto-layout side by side). Args: { shape: "rectangle"|"diamond"|"ellipse"|"arrow"|"line"|"draw", label?, position?: "center"|"right"|"left"|"below"|"above", x1?, y1?, x2?, y2? }.',
    argsSchema: z.object({
      shape: z.string().trim().min(1).max(30),
      label: z.string().trim().max(200).optional(),
      position: z.enum(['center', 'right', 'left', 'below', 'above']).optional(),
      x1: z.coerce.number().optional(),
      y1: z.coerce.number().optional(),
      x2: z.coerce.number().optional(),
      y2: z.coerce.number().optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.drag) {
        return { ok: false, message: 'Canvas drag is not supported by the current browser driver.' }
      }
      const rawShape = String(args.shape ?? 'rectangle').toLowerCase()
      const info = SHAPE_KEYS[rawShape] ?? SHAPE_KEYS.rectangle
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)

      await selectToolByKey(ctx, info.key)

      const scene = await resolveScene(ctx.browser)
      const vp = await ctx.browser
        .evalInPage<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
        .catch(() => ({ w: 1280, h: 720 }))
      const cx = Math.round(vp.w / 2)
      const cy = Math.round(vp.h / 2)
      const visibleShapes = scene.shapes.filter((s) => s.onScreen)
      const prev = visibleShapes.length > 0 ? visibleShapes[visibleShapes.length - 1] : null
      const gap = 90
      const halfW = 110
      const halfH = 60

      let x1 = cx - halfW
      let y1 = cy - halfH
      let x2 = cx + halfW
      let y2 = cy + halfH

      const safeProvided =
        args.x1 !== undefined &&
        args.y1 !== undefined &&
        args.x2 !== undefined &&
        args.y2 !== undefined &&
        Number(args.x1) >= 320 &&
        Number(args.y1) >= 120

      if (safeProvided) {
        x1 = Number(args.x1)
        y1 = Number(args.y1)
        x2 = Number(args.x2)
        y2 = Number(args.y2)
      } else if (prev && args.position === 'right') {
        x1 = prev.x2 + gap
        x2 = x1 + halfW * 2
        y1 = prev.y1
        y2 = prev.y2
      } else if (prev && args.position === 'left') {
        x2 = Math.max(340, prev.x1 - gap)
        x1 = Math.max(320, x2 - halfW * 2)
        y1 = prev.y1
        y2 = prev.y2
      } else if (prev && args.position === 'below') {
        x1 = prev.x1
        x2 = prev.x2
        y1 = prev.y2 + gap
        y2 = y1 + halfH * 2
      } else if (prev && args.position === 'above') {
        y2 = Math.max(180, prev.y1 - gap)
        y1 = Math.max(120, y2 - halfH * 2)
        x1 = prev.x1
        x2 = prev.x2
      } else if (
        prev &&
        (!args.position || (args.position === 'center' && overlapsAny(visibleShapes, x1, y1, x2, y2)))
      ) {
        // Auto-step to the right (wrapping rows before going off-screen) and avoid overlapping any existing shape.
        let candidateX1 = Math.max(360, prev.x2 + gap)
        let candidateY1 = Math.max(120, prev.y1)
        for (let tries = 0; tries < 24; tries++) {
          if (candidateX1 + halfW * 2 > vp.w - 40) {
            candidateX1 = 360
            candidateY1 += halfH * 2 + gap
          }
          if (!overlapsAny(visibleShapes, candidateX1, candidateY1, candidateX1 + halfW * 2, candidateY1 + halfH * 2)) {
            break
          }
          candidateX1 += halfW * 2 + gap
        }
        x1 = candidateX1
        x2 = x1 + halfW * 2
        y1 = candidateY1
        y2 = y1 + halfH * 2
      }

      await ctx.browser.drag(x1, y1, x2, y2, rawShape === 'draw' || rawShape === 'pen' ? 20 : 12)
      const shapeCx = Math.round((x1 + x2) / 2)
      const shapeCy = Math.round((y1 + y2) / 2)
      const labelText = String(args.label ?? '').trim()

      const entry: SceneShape = {
        id: nextShapeId++,
        shape: info.label,
        ...(labelText ? { label: labelText } : {}),
        x1,
        y1,
        x2,
        y2,
        cx: shapeCx,
        cy: shapeCy,
        createdAt: Date.now()
      }
      shapes.push(entry)

      if (labelText && ctx.browser.clickAt) {
        // Always switch to Selection tool (v) before double-clicking the shape center so
        // Excalidraw opens the bound text editor inside the shape instead of floating text.
        await selectToolByKey(ctx, 'v')
        await ctx.browser.clickAt(shapeCx, shapeCy, labelText, 2)
        await new Promise((r) => setTimeout(r, 140))
        await ctx.browser.pressKey('Escape')
        await new Promise((r) => setTimeout(r, 80))
        await ctx.browser.pressKey('Escape')
      }

      logLine('skill', `excalidraw_draw #${entry.id} shape=${info.label} (${x1},${y1})->(${x2},${y2})${labelText ? ` label="${labelText}"` : ''}`)
      return {
        ok: true,
        message: labelText
          ? `Drew #${entry.id} ${info.label.toLowerCase()} labeled "${labelText}" on Excalidraw.`
          : `Drew #${entry.id} ${info.label.toLowerCase()} on Excalidraw.`
      }
    }
  },

  excalidraw_connect: {
    name: 'excalidraw_connect',
    description:
      'Connect two previously drawn shapes on Excalidraw with an arrow using their id or label, optionally labeled. Args: { from, to, label? }.',
    argsSchema: z.object({
      from: z.union([z.string().trim().min(1), z.coerce.number()]),
      to: z.union([z.string().trim().min(1), z.coerce.number()]),
      label: z.string().trim().max(80).optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.drag) {
        return { ok: false, message: 'Canvas drag is not supported by the current browser driver.' }
      }
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      const scene = await resolveScene(ctx.browser)
      const a = findResolvedShape(scene.shapes, args.from as string | number | undefined)
      const b = findResolvedShape(scene.shapes, args.to as string | number | undefined)
      if (!a || !b) {
        const list = scene.shapes.map((s) => `#${s.index} ${s.type}${s.label ? ` "${s.label}"` : ''}`).join(', ')
        return { ok: false, message: `Could not find both shapes to connect. Known shapes: ${list || '(none)'}.` }
      }
      await selectToolByKey(ctx, 'a')

      // Pick the closest facing edges for clean alignment.
      let x1 = a.x2
      let y1 = a.cy
      let x2 = b.x1
      let y2 = b.cy
      if (Math.abs(b.cy - a.cy) > Math.abs(b.cx - a.cx)) {
        if (b.cy > a.cy) {
          x1 = a.cx
          y1 = a.y2
          x2 = b.cx
          y2 = b.y1
        } else {
          x1 = a.cx
          y1 = a.y1
          x2 = b.cx
          y2 = b.y2
        }
      } else if (b.cx < a.cx) {
        x1 = a.x1
        y1 = a.cy
        x2 = b.x2
        y2 = b.cy
      }

      await ctx.browser.drag(x1, y1, x2, y2, 12)
      const arrowLabel = String(args.label ?? '').trim()
      if (arrowLabel && ctx.browser.clickAt) {
        const mx = Math.round((x1 + x2) / 2)
        const my = Math.round((y1 + y2) / 2)
        await selectToolByKey(ctx, 'v')
        await ctx.browser.clickAt(mx, my, arrowLabel, 2)
        await new Promise((r) => setTimeout(r, 120))
        await ctx.browser.pressKey('Escape')
        await new Promise((r) => setTimeout(r, 60))
        await ctx.browser.pressKey('Escape')
      }
      logLine('skill', `excalidraw_connect #${a.index}->#${b.index} (${x1},${y1})->(${x2},${y2})${arrowLabel ? ` label="${arrowLabel}"` : ''}`)
      return {
        ok: true,
        message: arrowLabel
          ? `Connected #${a.index} to #${b.index} with arrow labeled "${arrowLabel}".`
          : `Connected #${a.index} to #${b.index} with an arrow.`
      }
    }
  },

  excalidraw_write: {
    name: 'excalidraw_write',
    description:
      'Write text on the Excalidraw canvas in 1 step, with optional style (applied before typing so no selection is needed) and position relative to drawn shapes. Set inside=true to place text centered inside the last drawn shape. Args: { text, inside?, position?: "above"|"below"|"left"|"right"|"center", color?, fontSize?: "S"|"M"|"L"|"XL", fontFamily?: "hand"|"normal"|"code", align?: "left"|"center"|"right", x?, y? }.',
    argsSchema: z.object({
      text: z.string().trim().min(1).max(500),
      inside: z.boolean().optional(),
      position: z.enum(['above', 'below', 'left', 'right', 'center']).optional(),
      color: z.string().trim().max(30).optional(),
      fontSize: z.string().trim().max(15).optional(),
      fontFamily: z.string().trim().max(20).optional(),
      align: z.string().trim().max(15).optional(),
      x: z.coerce.number().optional(),
      y: z.coerce.number().optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.clickAt) {
        return { ok: false, message: 'Canvas clickAt is not supported by the current browser driver.' }
      }
      const text = String(args.text ?? '').trim()
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      const scene = await resolveScene(ctx.browser)
      const targetPool = scene.shapes.filter((s) => s.onScreen)
      const last = targetPool.length > 0 ? targetPool[targetPool.length - 1] : null
      const useInside = Boolean(args.inside) && last !== null
      const hasRelativePos = Boolean(args.position && targetPool.length > 0 && !useInside)
      if (!useInside && !hasRelativePos) {
        await panToEmptySpace(ctx)
      }
      // Use Selection tool (v) when editing bound text inside a shape; Text tool (t) for free text.
      await selectToolByKey(ctx, useInside ? 'v' : 't')

      // Apply requested styles before typing so Excalidraw creates the text already styled in 1 step.
      const hasStyle = Boolean(args.color || args.fontSize || args.fontFamily || args.align)
      let styleSummary = ''
      if (hasStyle && !useInside) {
        const res = await applyStyleControls(ctx, {
          color: args.color ? String(args.color) : undefined,
          fontSize: args.fontSize ? String(args.fontSize) : undefined,
          fontFamily: args.fontFamily ? String(args.fontFamily) : undefined,
          align: args.align ? String(args.align) : undefined
        })
        if (res.applied.length > 0) {
          styleSummary = ` (${res.applied.join(', ')})`
        }
      }

      const vp = await ctx.browser
        .evalInPage<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
        .catch(() => ({ w: 1280, h: 720 }))
      const safeX = args.x !== undefined && Number(args.x) >= 320 ? Number(args.x) : undefined
      const safeY = args.y !== undefined && Number(args.y) >= 120 ? Number(args.y) : undefined

      let x = useInside ? last!.cx : safeX ?? Math.round(vp.w / 2 - 120)
      let y = useInside ? last!.cy : safeY ?? Math.round(vp.h / 2 - 120 + (textSlot % 6) * 56)

      if (hasRelativePos && safeX === undefined && safeY === undefined) {
        const minX = Math.min(...targetPool.map((s) => s.x1))
        const maxX = Math.max(...targetPool.map((s) => s.x2))
        const minY = Math.min(...targetPool.map((s) => s.y1))
        const maxY = Math.max(...targetPool.map((s) => s.y2))
        const midX = Math.round((minX + maxX) / 2)
        const midY = Math.round((minY + maxY) / 2)
        if (args.position === 'above') {
          x = Math.max(340, minX)
          y = Math.max(120, minY - 76)
        } else if (args.position === 'below') {
          x = Math.max(340, minX)
          y = maxY + 40
        } else if (args.position === 'left') {
          x = Math.max(320, minX - 240)
          y = Math.max(120, midY - 16)
        } else if (args.position === 'right') {
          x = maxX + 40
          y = Math.max(120, midY - 16)
        } else if (args.position === 'center') {
          x = Math.max(340, midX - 120)
          y = Math.max(120, midY - 16)
        }
      } else if (!useInside && safeX === undefined && safeY === undefined) {
        textSlot += 1
      }

      await ctx.browser.clickAt(x, y, text, useInside ? 2 : 1)
      await new Promise((r) => setTimeout(r, 120))
      await ctx.browser.pressKey('Escape')
      await new Promise((r) => setTimeout(r, 80))
      await ctx.browser.pressKey('Escape')

      // Track free text in shapes[] with an estimated box so excalidraw_style can marquee-select it later.
      if (!useInside) {
        const fsKey = String(args.fontSize ?? 'm').toLowerCase()
        const charW = fsKey === 'xl' ? 18 : fsKey === 'l' || fsKey === 'large' ? 14 : fsKey === 's' || fsKey === 'small' ? 8 : 11
        const boxH = fsKey === 'xl' ? 48 : fsKey === 'l' || fsKey === 'large' ? 38 : 28
        const boxW = Math.min(680, Math.max(80, Math.round(text.length * charW)))
        shapes.push({
          id: nextShapeId++,
          shape: 'Text',
          label: text,
          x1: x,
          y1: y,
          x2: x + boxW,
          y2: y + boxH,
          cx: Math.round(x + boxW / 2),
          cy: Math.round(y + boxH / 2),
          createdAt: Date.now()
        })
      }

      logLine('skill', `excalidraw_write text="${text.slice(0, 40)}" (${x},${y})${styleSummary}`)
      return { ok: true, message: `Wrote "${text}"${styleSummary} on Excalidraw.` }
    }
  },

  excalidraw_mermaid: {
    name: 'excalidraw_mermaid',
    description: 'Parse a Mermaid flowchart locally (0 tokens) and draw all boxes, centered labels, and arrows on Excalidraw. Args: { mermaid }.',
    argsSchema: z.object({
      mermaid: z.string().trim().min(5).max(4000)
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.drag || !ctx.browser.clickAt) {
        return { ok: false, message: 'Canvas drag/clickAt not supported by the current browser driver.' }
      }
      const parsed = parseMermaidFlowchart(String(args.mermaid ?? ''))
      if (parsed.nodes.length === 0) {
        return { ok: false, message: 'Could not find any nodes/edges in the Mermaid diagram.' }
      }
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      await panToEmptySpace(ctx)

      // Clean layered layout (BFS depth columns, stacked rows) so branching edges never cross boxes.
      shapes.length = 0
      const startX = 340
      const startY = 180
      const boxW = 190
      const boxH = 96
      const gapX = 110
      const gapY = 80
      const byId = new Map<string, SceneShape>()

      const depth = new Map<string, number>()
      const indeg = new Map<string, number>()
      const adj = new Map<string, string[]>()
      for (const n of parsed.nodes) {
        indeg.set(n.id, 0)
        adj.set(n.id, [])
      }
      for (const e of parsed.edges) {
        if (adj.has(e.from) && indeg.has(e.to)) {
          adj.get(e.from)!.push(e.to)
          indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1)
        }
      }
      const queue: string[] = []
      for (const n of parsed.nodes) {
        if ((indeg.get(n.id) ?? 0) === 0) {
          depth.set(n.id, 0)
          queue.push(n.id)
        }
      }
      // Handle cyclic diagrams (e.g. tts --> user) by seeding with the first node.
      if (queue.length === 0 && parsed.nodes.length > 0) {
        depth.set(parsed.nodes[0].id, 0)
        queue.push(parsed.nodes[0].id)
      }
      while (queue.length > 0) {
        const cur = queue.shift()!
        const d = depth.get(cur) ?? 0
        for (const nxt of adj.get(cur) ?? []) {
          if (!depth.has(nxt)) {
            depth.set(nxt, d + 1)
            queue.push(nxt)
          }
        }
      }
      const layers = new Map<number, Array<{ id: string; label: string }>>()
      for (const n of parsed.nodes) {
        const col = depth.get(n.id) ?? 0
        if (!layers.has(col)) layers.set(col, [])
        layers.get(col)!.push(n)
      }
      const maxRows = Math.max(1, ...Array.from(layers.values()).map((l) => l.length))
      const totalH = maxRows * boxH + (maxRows - 1) * gapY

      const placed: Array<{ node: { id: string; label: string }; x1: number; y1: number; x2: number; y2: number; cx: number; cy: number }> = []
      for (const [col, list] of Array.from(layers.entries()).sort((a, b) => a[0] - b[0])) {
        const colH = list.length * boxH + (list.length - 1) * gapY
        const offsetY = Math.round((totalH - colH) / 2)
        for (let row = 0; row < list.length; row++) {
          const x1 = startX + col * (boxW + gapX)
          const y1 = startY + offsetY + row * (boxH + gapY)
          const x2 = x1 + boxW
          const y2 = y1 + boxH
          placed.push({
            node: list[row],
            x1,
            y1,
            x2,
            y2,
            cx: Math.round((x1 + x2) / 2),
            cy: Math.round((y1 + y2) / 2)
          })
        }
      }

      for (const p of placed) {
        const { node, x1, y1, x2, y2, cx, cy } = p

        await selectToolByKey(ctx, 'r')
        await ctx.browser.drag(x1, y1, x2, y2, 14)
        await new Promise((r) => setTimeout(r, 150))
        const entry: SceneShape = {
          id: nextShapeId++,
          shape: 'Rectangle',
          label: node.label,
          x1,
          y1,
          x2,
          y2,
          cx,
          cy,
          createdAt: Date.now()
        }
        shapes.push(entry)
        byId.set(node.id, entry)

        await selectToolByKey(ctx, 'v')
        await ctx.browser.clickAt(cx, cy, node.label, 2)
        await new Promise((r) => setTimeout(r, 140))
        await ctx.browser.pressKey('Escape')
        await new Promise((r) => setTimeout(r, 80))
        await ctx.browser.pressKey('Escape')
        await new Promise((r) => setTimeout(r, 80))
      }

      // Sync with Excalidraw's real live element positions before connecting arrows so
      // arrows always touch exact box edges even if a drag snapped or shifted slightly.
      await new Promise((r) => setTimeout(r, 450))
      const liveAfterBoxes = await readLiveScene(ctx.browser)
      if (liveAfterBoxes) {
        for (const [nodeId, entry] of byId.entries()) {
          const matched = findResolvedShape(liveAfterBoxes.shapes, entry.label)
          if (matched && matched.type === 'rectangle') {
            logLine(
              'skill',
              `excalidraw_mermaid sync ${nodeId} "${entry.label}" planned=(${entry.x1},${entry.y1})->(${entry.x2},${entry.y2}) live=(${matched.x1},${matched.y1})->(${matched.x2},${matched.y2})`
            )
            entry.x1 = matched.x1
            entry.y1 = matched.y1
            entry.x2 = matched.x2
            entry.y2 = matched.y2
            entry.cx = matched.cx
            entry.cy = matched.cy
          }
        }
      }

      // Group bidirectional edge pairs (e.g. A->B and B->A) so they sit cleanly parallel instead of overlapping.
      const pairCounts = new Map<string, number>()
      const pairSeen = new Map<string, number>()
      for (const edge of parsed.edges) {
        const key = [edge.from, edge.to].sort().join('::')
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1)
      }

      for (const edge of parsed.edges) {
        const a = byId.get(edge.from)
        const b = byId.get(edge.to)
        if (!a || !b) continue
        const pairKey = [edge.from, edge.to].sort().join('::')
        const totalInPair = pairCounts.get(pairKey) ?? 1
        const idxInPair = pairSeen.get(pairKey) ?? 0
        pairSeen.set(pairKey, idxInPair + 1)
        const offset = totalInPair > 1 ? (idxInPair - (totalInPair - 1) / 2) * 34 : 0

        await selectToolByKey(ctx, 'a')
        let x1 = a.x2 + 2
        let y1 = Math.round(a.cy + offset)
        let x2 = b.x1 - 2
        let y2 = Math.round(b.cy + offset)
        if (Math.abs(b.cy - a.cy) > Math.abs(b.cx - a.cx)) {
          if (b.cy > a.cy) {
            x1 = Math.round(a.cx + offset)
            y1 = a.y2 + 2
            x2 = Math.round(b.cx + offset)
            y2 = b.y1 - 2
          } else {
            x1 = Math.round(a.cx + offset)
            y1 = a.y1 - 2
            x2 = Math.round(b.cx + offset)
            y2 = b.y2 + 2
          }
        } else if (b.cx < a.cx) {
          x1 = a.x1 - 2
          y1 = Math.round(a.cy + offset)
          x2 = b.x2 + 2
          y2 = Math.round(b.cy + offset)
        }
        await ctx.browser.drag(x1, y1, x2, y2, 14)
        logLine('skill', `excalidraw_mermaid arrow ${edge.from}->${edge.to} (${x1},${y1})->(${x2},${y2})${edge.label ? ` label="${edge.label}"` : ''}`)
        const arrowLen = Math.hypot(x2 - x1, y2 - y1)
        if (edge.label && ctx.browser.clickAt && arrowLen >= 50) {
          const mx = Math.round((x1 + x2) / 2)
          const my = Math.round((y1 + y2) / 2)
          await selectToolByKey(ctx, 'v')
          await ctx.browser.clickAt(mx, my, edge.label, 2)
          await new Promise((r) => setTimeout(r, 120))
          await ctx.browser.pressKey('Escape')
          await new Promise((r) => setTimeout(r, 80))
          await ctx.browser.pressKey('Escape')
        }
      }

      logLine('skill', `excalidraw_mermaid nodes=${parsed.nodes.length} edges=${parsed.edges.length}`)
      return {
        ok: true,
        message: `Drew Mermaid diagram (${parsed.nodes.length} boxes, ${parsed.edges.length} arrows) on Excalidraw with 0 tokens.`
      }
    }
  },

  excalidraw_style: {
    name: 'excalidraw_style',
    description:
      'Change style of the selected Excalidraw element (or pass target id/label to auto-select it). Use preset names — color (stroke/text): "black"|"red"|"green"|"blue"|"orange"; background (fill): "transparent"|"red"|"green"|"blue"|"yellow" (custom hexes map to nearest preset). Args: { target?, color?, background?, strokeStyle?: "solid"|"dashed"|"dotted", strokeWidth?: "thin"|"bold"|"extra-bold", fillStyle?: "solid"|"hachure"|"cross-hatch", sloppiness?: "architect"|"artist"|"cartoonist", edges?: "sharp"|"round", fontSize?: "S"|"M"|"L"|"XL", fontFamily?: "hand"|"normal"|"code", align?: "left"|"center"|"right", action?: "duplicate"|"delete" }.',
    argsSchema: z.object({
      target: z.union([z.string().trim().min(1), z.coerce.number()]).optional(),
      color: z.string().trim().max(30).optional(),
      background: z.string().trim().max(30).optional(),
      strokeStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
      strokeWidth: z.enum(['thin', 'bold', 'extra-bold']).optional(),
      fillStyle: z.enum(['solid', 'hachure', 'cross-hatch']).optional(),
      sloppiness: z.enum(['architect', 'artist', 'cartoonist']).optional(),
      edges: z.enum(['sharp', 'round']).optional(),
      fontSize: z.string().trim().max(15).optional(),
      fontFamily: z.string().trim().max(20).optional(),
      align: z.string().trim().max(15).optional(),
      action: z.enum(['duplicate', 'delete']).optional()
    }),
    run: async (args, ctx) => {
      await ensureSiteTab(ctx.browser, 'excalidraw.com', EXCALIDRAW_URL)
      const hasAnyStyle = Boolean(
        args.color ||
          args.background ||
          args.strokeStyle ||
          args.strokeWidth ||
          args.fillStyle ||
          args.sloppiness ||
          args.edges ||
          args.fontSize ||
          args.fontFamily ||
          args.align ||
          args.action
      )
      if (!hasAnyStyle) {
        return {
          ok: false,
          message:
            'No style arguments were provided. Retry once with explicit args (e.g. target + background/color/strokeStyle/fontSize).'
        }
      }

      let selectedType: string | undefined
      if (args.target !== undefined) {
        const scene = await resolveScene(ctx.browser)
        const vp = await ctx.browser
          .evalInPage<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
          .catch(() => ({ w: 1280, h: 720 }))
        const viewport = { width: vp.w, height: vp.h }
        let hit = findResolvedShape(scene.shapes, args.target as string | number | undefined)
        if (!hit) {
          const list = scene.shapes.map((s) => `#${s.index} ${s.type}${s.label ? ` "${s.label}"` : ''}`).join(', ')
          return {
            ok: false,
            message: `Could not find "${String(args.target)}" on the Excalidraw canvas. Elements present: ${list || '(none)'}. STOP and tell the user.`
          }
        }
        if (!isFullyOnScreen(hit, viewport, 24)) {
          hit = await bringShapeOnScreen(ctx, hit, viewport)
        }
        selectedType = hit.type
        await selectToolByKey(ctx, 'v')

        // For arrows and lines, single-click the exact midpoint instead of marquee-dragging.
        // A marquee box around an arrow often starts inside a neighboring rectangle and drags that rectangle!
        if ((hit.type === 'arrow' || hit.type === 'line') && ctx.browser.clickAt) {
          await ctx.browser.clickAt(hit.cx, hit.cy, undefined, 1)
          await new Promise((r) => setTimeout(r, 180))
          const panelOpen = await hasVisibleStylePanel(ctx.browser)
          logLine(
            'skill',
            `excalidraw_style select target="${String(args.target)}" -> #${hit.index} ${hit.type} click(${hit.cx},${hit.cy}) source=${hit.source} panel=${panelOpen}`
          )
          if (!panelOpen) {
            return {
              ok: false,
              message:
                `Clicked midpoint of #${hit.index} ${hit.type}${hit.label ? ` "${hit.label}"` : ''} but the style panel did not open. STOP immediately and ask the user to click it once (do NOT scroll or click toolbar buttons).`
            }
          }
        } else if (ctx.browser.drag) {
          const box = computeSafeMarqueeBox(hit, scene.shapes, viewport, 18)
          await ctx.browser.drag(box.x1, box.y1, box.x2, box.y2, 8)
          await new Promise((r) => setTimeout(r, 180))
          const panelOpen = await hasVisibleStylePanel(ctx.browser)
          logLine(
            'skill',
            `excalidraw_style select target="${String(args.target)}" -> #${hit.index} ${hit.type} (${box.x1},${box.y1})->(${box.x2},${box.y2}) source=${hit.source} panel=${panelOpen}`
          )
          if (!panelOpen) {
            return {
              ok: false,
              message:
                `Tried marquee-selecting #${hit.index} ${hit.type}${hit.label ? ` "${hit.label}"` : ''} but the style panel did not open. STOP immediately and ask the user to click it once (do NOT scroll or click toolbar buttons).`
            }
          }
        }
      }
      const isLinearOrText = selectedType === 'arrow' || selectedType === 'line' || selectedType === 'text'
      const { applied, missed } = await applyStyleControls(ctx, {
        color: args.color ? String(args.color) : undefined,
        background: isLinearOrText ? undefined : args.background ? String(args.background) : undefined,
        strokeStyle: args.strokeStyle ? String(args.strokeStyle) : undefined,
        strokeWidth: args.strokeWidth ? String(args.strokeWidth) : undefined,
        fillStyle: isLinearOrText ? undefined : args.fillStyle ? String(args.fillStyle) : undefined,
        sloppiness: args.sloppiness ? String(args.sloppiness) : undefined,
        edges: args.edges ? String(args.edges) : undefined,
        fontSize: args.fontSize ? String(args.fontSize) : undefined,
        fontFamily: args.fontFamily ? String(args.fontFamily) : undefined,
        align: args.align ? String(args.align) : undefined,
        action: args.action as 'duplicate' | 'delete' | undefined
      })

      logLine('skill', `excalidraw_style applied=[${applied.join(',')}] missed=[${missed.join(',')}]`)

      if (applied.length === 0) {
        return {
          ok: false,
          message:
            'Could not find the style panel after selecting — the canvas may have been moved/zoomed so the saved position missed the shape. STOP immediately and ask the user to click the shape once (do NOT scroll or click toolbar buttons).'
        }
      }
      const missedNote = missed.length > 0 ? ` (not found: ${missed.join(', ')})` : ''
      return {
        ok: true,
        message: `Updated Excalidraw style: ${applied.join(', ')}.${missedNote}`
      }
    }
  }
}

export function parseMermaidFlowchart(input: string): {
  nodes: Array<{ id: string; label: string }>
  edges: Array<{ from: string; to: string; label?: string }>
} {
  const nodesMap = new Map<string, string>()
  const edges: Array<{ from: string; to: string; label?: string }> = []
  const parseNode = (raw: string): string => {
    const s = raw.replace(/^\|[^|]*\|\s*/, '').trim()
    // Match cylinder [("...")], stadium (["..."]), rect ["..."], rounded ("..."), diamond {"..."}.
    const m = s.match(
      /^([A-Za-z0-9_-]+)\s*(?:\[\("?([^")]+)"?\)\]|\(\["?([^"\]]+)"?\]\)|\["?([^"\]]+)"?\]|\("?([^")]+)"?\)|\{"?([^"}]+)"?\})?$/
    )
    const id = m ? m[1] : s.replace(/[^A-Za-z0-9_-]/g, '')
    const rawLabel = (m?.[2] ?? m?.[3] ?? m?.[4] ?? m?.[5] ?? m?.[6] ?? id)
      .replace(/<br\s*\/?>/gi, ' ')
      .trim()
    if (id && (!nodesMap.has(id) || (rawLabel && rawLabel !== id))) {
      nodesMap.set(id, rawLabel || id)
    }
    return id
  }
  const directiveRe =
    /^(?:flowchart|graph|style|classDef|class|linkStyle|click|direction|subgraph|end|accTitle|accDescr)\b/i
  const arrowRe = /(?:<--+>|--+>|==+>)(?:\|([^|]*)\|)?/g
  for (const line of input.split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('```') || t.startsWith('%%') || directiveRe.test(t)) continue
    const matches = Array.from(t.matchAll(arrowRe))
    if (matches.length === 0) {
      // Only treat standalone lines as node declarations if they match valid node syntax (no trailing directives/spaces).
      if (/^[A-Za-z0-9_-]+(?:\s*(?:\[\([^)]*\)\]|\(\[[^\]]*\]\)|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}))?$/.test(t)) {
        parseNode(t)
      }
      continue
    }
    let lastIdx = 0
    const segs: string[] = []
    const labels: Array<string | undefined> = []
    for (const m of matches) {
      segs.push(t.slice(lastIdx, m.index))
      labels.push(m[1]?.trim() || undefined)
      lastIdx = (m.index ?? 0) + m[0].length
    }
    segs.push(t.slice(lastIdx))
    for (let i = 0; i < labels.length; i++) {
      const from = parseNode(segs[i])
      const to = parseNode(segs[i + 1])
      if (from && to) edges.push(labels[i] ? { from, to, label: labels[i] } : { from, to })
    }
  }
  return {
    nodes: Array.from(nodesMap.entries()).map(([id, label]) => ({ id, label })),
    edges
  }
}
