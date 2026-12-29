import { WebSocketServer, type WebSocket } from 'ws'
import { z } from 'zod'
import {
  READ_JS,
  READ_LIMIT,
  SNAPSHOT_JS,
  formatSnapshot,
  normalizeUrl,
  type BrowserDriver,
  type BrowserSnapshot
} from './snapshot'

const BridgeMessageSchema = z.union([
  z.object({ type: z.enum(['ping', 'hello']) }),
  z.object({
    id: z.number().int().positive(),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.unknown().optional()
  })
])

const BRIDGE_PORT = 47822
const BRIDGE_PATH = '/doer'

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

export class ChromeBridge implements BrowserDriver {
  private wss: WebSocketServer | null = null
  private client: WebSocket | null = null
  private nextId = 1
  private pending = new Map<number, PendingCall>()
  private onStatusChange?: (connected: boolean) => void

  constructor(onStatusChange?: (connected: boolean) => void) {
    this.onStatusChange = onStatusChange
  }

  start(): void {
    if (this.wss) return
    try {
      const wss = new WebSocketServer({
        host: '127.0.0.1',
        port: BRIDGE_PORT,
        path: BRIDGE_PATH
      })

      wss.on('connection', (ws, req) => {
        const origin = req.headers.origin ?? ''
        if (!origin.startsWith('chrome-extension://')) {
          console.warn(`[chrome-bridge] Rejected unauthorized WS origin: "${origin}"`)
          ws.close(1008, 'Forbidden origin')
          return
        }
        this.client = ws
        this.onStatusChange?.(true)
        console.log('[chrome-bridge] Brave/Chrome extension connected.')

        ws.on('message', (raw) => {
          let parsedJson: unknown
          try {
            parsedJson = JSON.parse(raw.toString())
          } catch {
            return
          }
          const parsed = BridgeMessageSchema.safeParse(parsedJson)
          if (!parsed.success) return
          const msg = parsed.data
          if ('type' in msg) {
            if (msg.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong' }))
            }
            return
          }

          const entry = this.pending.get(msg.id)
          if (!entry) return
          this.pending.delete(msg.id)
          clearTimeout(entry.timer)

          if (msg.ok) {
            entry.resolve(msg.result)
          } else {
            entry.reject(new Error(String(msg.error ?? 'Bridge error')))
          }
        })

        ws.on('close', () => {
          if (this.client === ws) {
            this.client = null
            this.rejectAll(new Error('Browser extension disconnected.'))
            this.onStatusChange?.(false)
            console.log('[chrome-bridge] Brave/Chrome extension disconnected.')
          }
        })
      })

      wss.on('error', (err) => {
        console.error('[chrome-bridge] Server error:', err.message)
      })

      this.wss = wss
    } catch (err) {
      console.error('[chrome-bridge] Failed to start:', err)
    }
  }

  isConnected(): boolean {
    return Boolean(this.client && this.client.readyState === 1)
  }

  private rejectAll(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    this.pending.clear()
  }

  private call<T = unknown>(op: string, params: Record<string, unknown> = {}, timeoutMs = 20000): Promise<T> {
    const ws = this.client
    if (!ws || ws.readyState !== 1) {
      return Promise.reject(new Error('Doer Bridge extension is not connected.'))
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Browser bridge "${op}" timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
        timer
      })

      ws.send(JSON.stringify({ id, op, ...params }))
    })
  }

  private async waitForInitialHydration(initial: BrowserSnapshot, timeoutMs = 3500): Promise<BrowserSnapshot> {
    let snap = initial
    const deadline = Date.now() + timeoutMs
    while (snap.items.length <= 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500))
      try {
        snap = await this.snapshot()
      } catch {
        // Tab may still be navigating.
      }
    }
    return snap
  }

  async open(target: string): Promise<BrowserSnapshot> {
    const url = normalizeUrl(target)
    await this.call('open', { url })
    const snap = await this.snapshot()
    // SPAs (e.g. YouTube, Indus by Sarvam) can briefly return a skeleton with title set before hydrating.
    return this.waitForInitialHydration(snap, 3500)
  }

  async newTab(target: string): Promise<BrowserSnapshot> {
    const url = normalizeUrl(target)
    await this.call('newTab', { url })
    const snap = await this.snapshot()
    return this.waitForInitialHydration(snap, 3500)
  }

  async listTabs(): Promise<{ active: number; tabs: Array<{ id: number; title?: string; url?: string }> }> {
    return await this.call('tabs')
  }

  async switchTab(tabId: number): Promise<BrowserSnapshot> {
    await this.call('switchTab', { tabId })
    return this.snapshot()
  }

  async closeTab(tabId?: number): Promise<{ closedId: number }> {
    return await this.call('closeTab', tabId !== undefined ? { tabId } : {})
  }

  async focusWindow(tabId?: number): Promise<{ focused: boolean; windowId?: number }> {
    return await this.call('focusWindow', tabId !== undefined ? { tabId } : {})
  }

  async snapshot(): Promise<BrowserSnapshot> {
    const snap = await this.call<BrowserSnapshot>('eval', { expression: SNAPSHOT_JS })
    if (!snap || typeof snap.url !== 'string') {
      throw new Error('Bridge snapshot returned empty result.')
    }
    return snap
  }

  async readText(): Promise<string> {
    const text = await this.call<string>('eval', { expression: READ_JS })
    return String(text ?? '').slice(0, READ_LIMIT)
  }

  async evalInPage<T = unknown>(expression: string, tabId?: number): Promise<T> {
    return await this.call<T>('eval', tabId !== undefined ? { expression, tabId } : { expression })
  }

  async captureScreenshot(
    tabId?: number,
    quality = 55
  ): Promise<{ dataUrl: string; url: string; title: string }> {
    const params: Record<string, unknown> = { quality }
    if (tabId !== undefined) params.tabId = tabId
    const res = await this.call<{ data?: string; url?: string; title?: string }>(
      'screenshot',
      params,
      2500
    )
    const b64 = String(res?.data ?? '')
    return {
      dataUrl: b64 ? `data:image/jpeg;base64,${b64}` : '',
      url: String(res?.url ?? ''),
      title: String(res?.title ?? '')
    }
  }

  async click(elementId: number): Promise<BrowserSnapshot> {
    await this.call('click', { elementId })
    let snap = await this.snapshot()
    // If clicking started a redirect/SPA load (e.g. OAuth callback or dashboard hydration), wait briefly.
    const deadline = Date.now() + 3000
    while (snap.items.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500))
      snap = await this.snapshot()
    }
    return snap
  }

  async rightClick(elementId: number): Promise<void> {
    await this.call('rightClick', { elementId })
  }

  async drag(x1: number, y1: number, x2: number, y2: number, steps = 12): Promise<void> {
    await this.call('drag', { x1, y1, x2, y2, steps })
  }

  async clickAt(x: number, y: number, text?: string, clickCount = 1): Promise<void> {
    const params: Record<string, unknown> = { x, y, clickCount }
    if (text) params.text = text
    await this.call('clickAt', params)
  }

  async type(elementId: number, text: string, pressEnter = false): Promise<BrowserSnapshot> {
    await this.call('type', { elementId, text, pressEnter })
    return this.snapshot()
  }

  async pressKey(key: string): Promise<BrowserSnapshot> {
    await this.call('pressKey', { key })
    return this.snapshot()
  }

  async scroll(direction: 'down' | 'up' = 'down', amount = 600): Promise<BrowserSnapshot> {
    await this.call('scroll', { direction, amount })
    return this.snapshot()
  }

  async autoScroll(
    mode: 'start' | 'slower' | 'faster' | 'stop',
    speed = 2.5,
    direction: 'down' | 'up' = 'down'
  ): Promise<{ active: boolean; speed?: number }> {
    return await this.call('autoScroll', { mode, speed, direction })
  }

  async history(action: 'back' | 'forward' | 'reload'): Promise<BrowserSnapshot> {
    await this.call('history', { action })
    return this.snapshot()
  }

  formatSnapshot(snap: BrowserSnapshot): string {
    return formatSnapshot(snap)
  }

  close(): void {
    this.rejectAll(new Error('Bridge shut down.'))
    this.client?.close()
    this.client = null
    this.wss?.close()
    this.wss = null
  }
}
