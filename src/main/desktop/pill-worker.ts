import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type PillMode =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'running'
  | 'approval'
  | 'done'
  | 'error'

export interface PillAction {
  action:
    | 'toggle_voice'
    | 'cancel_voice'
    | 'submit_voice'
    | 'run_text'
    | 'approval_response'
    | 'toggle_main'
    | 'open_main'
    | 'stop'
    | 'position'
  text?: string
  id?: number
  approved?: boolean
  x?: number
  y?: number
}

export class PillWorker {
  private proc: ChildProcessWithoutNullStreams | null = null
  private buf = ''
  private onAction?: (ev: PillAction) => void

  constructor(onAction?: (ev: PillAction) => void) {
    this.onAction = onAction
  }

  private getPythonPath(): string {
    const venvPy = join(process.cwd(), 'worker', '.venv', 'bin', 'python')
    return existsSync(venvPy) ? venvPy : 'python3'
  }

  private getScriptPath(): string {
    return join(process.cwd(), 'worker', 'floating_pill.py')
  }

  isRunning(): boolean {
    return this.proc !== null && !this.proc.killed
  }

  start(): boolean {
    if (this.isRunning()) return true
    if (process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY) return false
    const script = this.getScriptPath()
    if (!existsSync(script)) return false

    try {
      const env = { ...process.env }
      const preloadLib = '/usr/lib/libgtk4-layer-shell.so'
      if (existsSync(preloadLib) && !(env.LD_PRELOAD ?? '').includes('libgtk4-layer-shell')) {
        env.LD_PRELOAD = env.LD_PRELOAD ? `${preloadLib}:${env.LD_PRELOAD}` : preloadLib
      }
      const proc = spawn(this.getPythonPath(), [script], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env
      })
      this.proc = proc
      proc.stdout.on('data', (chunk) => {
        this.buf += chunk.toString()
        let idx = this.buf.indexOf('\n')
        while (idx !== -1) {
          const line = this.buf.slice(0, idx).trim()
          this.buf = this.buf.slice(idx + 1)
          if (line) {
            try {
              const ev = JSON.parse(line) as PillAction
              if (ev && typeof ev.action === 'string') this.onAction?.(ev)
            } catch {
              // ignore malformed line
            }
          }
          idx = this.buf.indexOf('\n')
        }
      })
      proc.on('exit', () => {
        if (this.proc === proc) this.proc = null
      })
      proc.on('error', () => {
        if (this.proc === proc) this.proc = null
      })
      return true
    } catch {
      this.proc = null
      return false
    }
  }

  send(msg: Record<string, unknown>): void {
    if (!this.proc || this.proc.stdin.destroyed) return
    try {
      this.proc.stdin.write(JSON.stringify(msg) + '\n')
    } catch {
      // ignore closed pipe
    }
  }

  setMode(mode: PillMode): void {
    this.send({ type: 'state', mode })
  }

  setText(text: string, autoHideMs = 0): void {
    this.send({ type: 'text', text, autoHideMs })
  }

  showApproval(id: number, title: string, detail: string): void {
    this.send({ type: 'approval', id, title, detail })
  }

  clearApproval(id?: number): void {
    this.send({ type: 'approval_clear', ...(id !== undefined ? { id } : {}) })
  }

  stop(): void {
    if (!this.proc) return
    try {
      this.send({ type: 'quit' })
    } catch {
      // ignore
    }
    const p = this.proc
    this.proc = null
    if (!p.killed) p.kill('SIGTERM')
  }
}
