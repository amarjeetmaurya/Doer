import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'
import { resolve } from 'node:path'
import { z } from 'zod'

const WorkerResponseSchema = z.object({
  id: z.number().int().positive().nullable(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional()
})

export interface AtspiAppInfo {
  app: string
  children: number
  windows: string[]
}

export interface AtspiTreeResult {
  window: string
  count: number
  elements: string[]
  note?: string
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

export class AtspiClient {
  private proc: ChildProcessWithoutNullStreams | null = null
  private rl: Interface | null = null
  private nextId = 1
  private pending = new Map<number, PendingRequest>()
  private lastLabels = new Map<number, string>()
  private readonly pythonPath: string
  private readonly workerScript: string

  constructor(projectRoot: string = process.cwd()) {
    this.pythonPath = resolve(projectRoot, 'worker/.venv/bin/python')
    this.workerScript = resolve(projectRoot, 'worker/atspi_worker.py')
  }

  start(): void {
    if (this.proc) return

    const proc = spawn(this.pythonPath, [this.workerScript], {
      stdio: ['pipe', 'pipe', 'pipe']
    })

    proc.on('error', (err) => {
      this.rejectAll(new Error(`AT-SPI2 worker failed to start: ${err.message}`))
      this.cleanup()
    })

    proc.on('exit', (code, signal) => {
      this.rejectAll(new Error(`AT-SPI2 worker exited (code=${code}, signal=${signal})`))
      this.cleanup()
    })

    const rl = createInterface({ input: proc.stdout })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(trimmed)
      } catch {
        return
      }
      const parsed = WorkerResponseSchema.safeParse(parsedJson)
      if (!parsed.success || parsed.data.id === null) return

      const entry = this.pending.get(parsed.data.id)
      if (!entry) return
      this.pending.delete(parsed.data.id)
      clearTimeout(entry.timer)

      if (parsed.data.ok) {
        entry.resolve(parsed.data.result)
      } else {
        entry.reject(new Error(parsed.data.error ?? 'Unknown AT-SPI2 worker error'))
      }
    })

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim()
      if (text) console.error('[atspi_worker stderr]', text)
    })

    this.proc = proc
    this.rl = rl
  }

  private rejectAll(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    this.pending.clear()
  }

  private cleanup(): void {
    this.rl?.close()
    this.rl = null
    this.proc = null
  }

  stop(): void {
    if (!this.proc) return
    const p = this.proc
    this.cleanup()
    p.kill()
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 8000): Promise<T> {
    if (!this.proc) this.start()
    const proc = this.proc
    if (!proc) return Promise.reject(new Error('AT-SPI2 worker is not running'))

    const id = this.nextId++
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectPromise(new Error(`AT-SPI2 call "${method}" timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: (v) => resolvePromise(v as T),
        reject: rejectPromise,
        timer
      })

      proc.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }

  ping(): Promise<{ pong: boolean }> {
    return this.call('ping')
  }

  listWindows(): Promise<{ apps: AtspiAppInfo[] }> {
    return this.call('list_windows')
  }

  async getTree(appName?: string, maxElements = 150): Promise<AtspiTreeResult> {
    const tree = await this.call<AtspiTreeResult>('get_tree', {
      ...(appName ? { app_name: appName } : {}),
      max_elements: maxElements
    })
    this.lastLabels.clear()
    for (const line of tree.elements) {
      const m = line.match(/^\[(\d+)\]\s+(.+)$/)
      if (m) this.lastLabels.set(Number(m[1]), m[2].trim())
    }
    return tree
  }

  getElementLabel(elementId: number): string {
    return this.lastLabels.get(elementId) ?? ''
  }

  invoke(elementId: number): Promise<{ invoked: boolean; element_id: number; action: string; name: string }> {
    return this.call('invoke', { element_id: elementId })
  }

  setText(elementId: number, text: string): Promise<{ updated: boolean; element_id: number; name: string }> {
    return this.call('set_text', { element_id: elementId, text })
  }

  getFocused(): Promise<{ window: string; focused: string | null }> {
    return this.call('get_focused')
  }
}
