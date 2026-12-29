import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeSafeMarqueeBox,
  findResolvedShape,
  formatSceneSummary,
  isFullyOnScreen,
  nearestPresetHex,
  readLiveScene,
  resolveExcalidrawScene,
  sceneToScreen,
  type ExcalidrawAppState,
  type RawExcalidrawElement
} from '../src/main/agent/skills/excalidraw-scene'
import { parseMermaidFlowchart } from '../src/main/agent/skills/excalidraw'
import type { BrowserDriver, BrowserSnapshot } from '../src/main/browser/snapshot'

function baseState(overrides: Partial<ExcalidrawAppState> = {}): ExcalidrawAppState {
  return {
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    selectedIds: new Set<string>(),
    viewportWidth: 1280,
    viewportHeight: 720,
    canvasLeft: 0,
    canvasTop: 0,
    ...overrides
  }
}

describe('excalidraw sceneToScreen', () => {
  it('converts scene coords with scroll, zoom, and canvas offset', () => {
    const pt = sceneToScreen(100, 200, {
      scrollX: 50,
      scrollY: -40,
      zoom: 1.5,
      canvasLeft: 10,
      canvasTop: 20
    })
    assert.deepEqual(pt, { x: 235, y: 260 })
  })
})

describe('resolveExcalidrawScene', () => {
  it('attaches bound text, ignores deleted shapes, normalizes negative size, and tracks selection/visibility', () => {
    const raw: RawExcalidrawElement[] = [
      {
        id: 'rect-client',
        type: 'rectangle',
        x: 300,
        y: 200,
        width: -200, // drawn right-to-left
        height: 100,
        strokeColor: '#1e1e1e',
        backgroundColor: '#a5d8ff',
        strokeStyle: 'solid'
      },
      {
        id: 'txt-client',
        type: 'text',
        x: 150,
        y: 240,
        width: 80,
        height: 20,
        text: 'Client',
        containerId: 'rect-client'
      },
      {
        id: 'rect-server',
        type: 'rectangle',
        x: 380,
        y: 200,
        width: 200,
        height: 100,
        strokeColor: '#1e1e1e',
        backgroundColor: '#ffec99',
        strokeStyle: 'dashed'
      },
      {
        id: 'txt-server',
        type: 'text',
        x: 440,
        y: 240,
        width: 80,
        height: 20,
        text: 'Server',
        containerId: 'rect-server'
      },
      {
        id: 'arrow-1',
        type: 'arrow',
        x: 300,
        y: 250,
        width: 80,
        height: 0,
        startBinding: { elementId: 'rect-client' },
        endBinding: { elementId: 'rect-server' }
      },
      {
        id: 'arrow-1-lbl',
        type: 'text',
        x: 310,
        y: 235,
        width: 60,
        height: 20,
        text: 'HTTP',
        containerId: 'arrow-1'
      },
      {
        id: 'free-title',
        type: 'text',
        x: 100,
        y: 120,
        width: 240,
        height: 36,
        text: 'Architecture Title',
        strokeColor: '#f08c00'
      },
      {
        id: 'deleted-box',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        isDeleted: true
      },
      {
        id: 'offscreen-box',
        type: 'rectangle',
        x: 2000,
        y: 1200,
        width: 120,
        height: 80
      }
    ]

    const resolved = resolveExcalidrawScene(
      raw,
      baseState({ selectedIds: new Set(['rect-server']) })
    )

    assert.equal(resolved.length, 5)
    assert.equal(resolved[0].label, 'Client')
    assert.equal(resolved[0].x1, 100)
    assert.equal(resolved[0].x2, 300)
    assert.equal(resolved[1].selected, true)
    assert.equal(resolved[1].label, 'Server')
    assert.equal(resolved[2].type, 'arrow')
    assert.equal(resolved[2].label, 'HTTP')
    assert.equal(resolved[2].fromId, 'rect-client')
    assert.equal(resolved[2].toId, 'rect-server')
    assert.equal(resolved[3].type, 'text')
    assert.equal(resolved[3].label, 'Architecture Title')
    assert.equal(resolved[4].onScreen, false)
  })
})

describe('findResolvedShape', () => {
  const sample = resolveExcalidrawScene(
    [
      { id: 'c1', type: 'rectangle', x: 100, y: 100, width: 150, height: 80 },
      { id: 'c1-t', type: 'text', x: 120, y: 130, width: 60, height: 20, text: 'Client', containerId: 'c1' },
      { id: 's1', type: 'rectangle', x: 400, y: 100, width: 150, height: 80 },
      { id: 's1-t', type: 'text', x: 420, y: 130, width: 60, height: 20, text: 'Server', containerId: 's1' },
      { id: 't1', type: 'text', x: 100, y: 40, width: 200, height: 30, text: 'My Hackathon Title' }
    ],
    baseState({ selectedIds: new Set(['s1']) })
  )

  it('matches by id, #index, label, fuzzy phrase, type alias, and selected default', () => {
    assert.equal(findResolvedShape(sample, 'c1')?.label, 'Client')
    assert.equal(findResolvedShape(sample, '#2')?.label, 'Server')
    assert.equal(findResolvedShape(sample, 'client')?.label, 'Client')
    assert.equal(findResolvedShape(sample, '1 for client')?.label, 'Client')
    assert.equal(findResolvedShape(sample, 'title')?.label, 'My Hackathon Title')
    assert.equal(findResolvedShape(sample, undefined)?.label, 'Server')
  })
})

describe('computeSafeMarqueeBox', () => {
  it('clamps padding so adjacent shapes are not accidentally swept into selection', () => {
    const shapes = resolveExcalidrawScene(
      [
        { id: 'a', type: 'rectangle', x: 100, y: 100, width: 100, height: 60 },
        { id: 'b', type: 'rectangle', x: 212, y: 100, width: 100, height: 60 } // only 12px gap
      ],
      baseState()
    )
    const box = computeSafeMarqueeBox(shapes[0], shapes, { width: 1280, height: 720 }, 18)
    assert.equal(box.x1, 82) // full 18px pad on open left side
    assert.equal(box.x2, 206) // clamped to half of 12px gap (6px) so it stays clear of shape b
  })

  it('never starts marquee drag inside an overlapping neighboring rectangle', () => {
    const shapes = resolveExcalidrawScene(
      [
        { id: 'client', type: 'rectangle', x: 100, y: 100, width: 200, height: 120 },
        { id: 'server', type: 'rectangle', x: 350, y: 100, width: 200, height: 120 },
        { id: 'arrow', type: 'arrow', x: 297, y: 160, width: 56, height: 0 }
      ],
      baseState()
    )
    const box = computeSafeMarqueeBox(shapes[2], shapes, { width: 1280, height: 720 }, 18)
    assert.ok(box.x1 > shapes[0].x2, `expected marquee x1 (${box.x1}) to be strictly outside client.x2 (${shapes[0].x2})`)
  })
})

describe('formatSceneSummary', () => {
  it('formats colors, arrow relations, selection, and empty canvas cleanly', () => {
    assert.equal(formatSceneSummary([]), '[Excalidraw canvas: empty]')
    const shapes = resolveExcalidrawScene(
      [
        { id: 'a', type: 'rectangle', x: 100, y: 100, width: 100, height: 60, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', strokeStyle: 'solid' },
        { id: 'a-t', type: 'text', x: 110, y: 120, width: 50, height: 20, text: 'Client', containerId: 'a' },
        { id: 'b', type: 'rectangle', x: 300, y: 100, width: 100, height: 60, strokeColor: '#e03131', backgroundColor: 'transparent', strokeStyle: 'dashed' },
        { id: 'b-t', type: 'text', x: 310, y: 120, width: 50, height: 20, text: 'Server', containerId: 'b' },
        { id: 'ar', type: 'arrow', x: 200, y: 130, width: 100, height: 0, startBinding: { elementId: 'a' }, endBinding: { elementId: 'b' } }
      ],
      baseState({ zoom: 0.77, selectedIds: new Set(['b']) })
    )
    const summary = formatSceneSummary(shapes, { zoom: 0.77 })
    assert.match(summary, /zoom 77%, 3 element\(s\)/)
    assert.match(summary, /#1 rectangle "Client" \(stroke=black, bg=sky-blue, solid\)/)
    assert.match(summary, /#2 rectangle "Server" \(stroke=red, bg=transparent, dashed\) \[SELECTED\]/)
    assert.match(summary, /#3 arrow #1\(Client\) -> #2\(Server\)/)
  })
})

describe('readLiveScene', () => {
  const makeBrowser = (evalResult: unknown): BrowserDriver => {
    const emptySnap: BrowserSnapshot = { title: '', url: 'https://excalidraw.com/', scrollY: 0, scrollMax: 0, items: [] }
    return {
      async open() { return emptySnap },
      async newTab() { return emptySnap },
      async listTabs() { return { active: 1, tabs: [] } },
      async switchTab() { return emptySnap },
      async closeTab(tabId = 1) { return { closedId: tabId } },
      async snapshot() { return emptySnap },
      async readText() { return '' },
      async evalInPage<T = unknown>() { return evalResult as T },
      async click() { return emptySnap },
      async type() { return emptySnap },
      async pressKey() { return emptySnap },
      async scroll() { return emptySnap },
      async autoScroll() { return { active: false } },
      async history() { return emptySnap },
      formatSnapshot() { return '' }
    }
  }

  it('parses live scene payloads including zoom object and selectedElementIds map', async () => {
    const live = await readLiveScene(
      makeBrowser({
        elements: [{ id: 'x1', type: 'rectangle', x: 10, y: 20, width: 100, height: 50 }],
        state: { scrollX: 100, scrollY: 50, zoom: { value: 2 }, selectedElementIds: { x1: true } },
        viewportWidth: 1280,
        viewportHeight: 720,
        canvasLeft: 0,
        canvasTop: 0
      })
    )
    assert.ok(live)
    assert.equal(live.shapes.length, 1)
    assert.equal(live.shapes[0].x1, 220) // (10 + 100) * 2
    assert.equal(live.shapes[0].y1, 140) // (20 + 50) * 2
    assert.equal(live.shapes[0].selected, true)
  })

  it('returns null gracefully when localStorage data is unavailable', async () => {
    const live = await readLiveScene(makeBrowser(null))
    assert.equal(live, null)
  })
})

describe('parseMermaidFlowchart', () => {
  it('strips cylinder [(...)] syntax cleanly without leaving parentheses in labels', () => {
    const parsed = parseMermaidFlowchart(`
      graph LR
        A[Client] -->|HTTP/REST| B[Server]
        B -->|Database| C[(Database)]
        B -->|Cache| D[("Cache")]
    `)
    assert.deepEqual(parsed.nodes, [
      { id: 'A', label: 'Client' },
      { id: 'B', label: 'Server' },
      { id: 'C', label: 'Database' },
      { id: 'D', label: 'Cache' }
    ])
    assert.equal(parsed.edges.length, 3)
    assert.equal(parsed.edges[0].label, 'HTTP/REST')
  })

  it('ignores Mermaid style, classDef, class, linkStyle, subgraph, end, and direction directives', () => {
    const parsed = parseMermaidFlowchart(`
      graph LR
        subgraph Backend
          direction LR
          A[User / Client] -->|HTTP Request| B[Web Server]
          B -->|Query| C[(Database)]
          C -->|Data| B
          B -->|HTML / JSON| A
        end
        style A fill:#ffcccc
        style B fill:#ccffcc
        style C fill:#ccccff
        classDef hot fill:#f96
        class A hot
        linkStyle 0 stroke:#333
        click A "https://example.com"
    `)
    assert.deepEqual(parsed.nodes, [
      { id: 'A', label: 'User / Client' },
      { id: 'B', label: 'Web Server' },
      { id: 'C', label: 'Database' }
    ])
    assert.equal(parsed.edges.length, 4)
  })
})

describe('isFullyOnScreen & nearestPresetHex', () => {
  it('flags shapes clipped close to viewport edges as needing auto-pan', () => {
    const vp = { width: 1280, height: 720 }
    assert.equal(isFullyOnScreen({ x1: 100, y1: 100, x2: 300, y2: 200 }, vp, 24), true)
    assert.equal(isFullyOnScreen({ x1: 2, y1: 200, x2: 250, y2: 300 }, vp, 24), false)
    assert.equal(isFullyOnScreen({ x1: 400, y1: 2, x2: 600, y2: 120 }, vp, 24), false)
    assert.equal(isFullyOnScreen({ x1: 1100, y1: 200, x2: 1270, y2: 300 }, vp, 24), false)
  })

  it('maps invented Material hex colors to the nearest Excalidraw swatch', () => {
    const stroke = {
      black: '#1e1e1e',
      red: '#e03131',
      green: '#2f9e44',
      blue: '#1971c2',
      orange: '#f08c00'
    }
    const bg = {
      red: '#ffc9c9',
      green: '#b2f2bb',
      blue: '#a5d8ff',
      yellow: '#ffec99'
    }
    assert.equal(nearestPresetHex('#4CAF50', stroke), '#2f9e44')
    assert.equal(nearestPresetHex('#2196F3', stroke), '#1971c2')
    assert.equal(nearestPresetHex('#FF9800', stroke), '#f08c00')
    assert.equal(nearestPresetHex('#E8F5E9', bg), '#b2f2bb')
    assert.equal(nearestPresetHex('#E3F2FD', bg), '#a5d8ff')
    assert.equal(nearestPresetHex('#FFFDE7', bg), '#ffec99')
    assert.equal(nearestPresetHex('#FCE4EC', bg), '#ffc9c9')
  })
})
