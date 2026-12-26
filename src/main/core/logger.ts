import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const LOG_DIR = resolve(process.cwd(), 'logs')
const LOG_FILE = resolve(LOG_DIR, 'doer.log')

export function logLine(tag: string, message: string): void {
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true })
    const ts = new Date().toISOString()
    appendFileSync(LOG_FILE, `[${ts}] [${tag}] ${message}\n`, 'utf-8')
  } catch {
    // Non-fatal: logging must never crash the agent.
  }
}
