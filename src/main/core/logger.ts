import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const LOG_DIR = resolve(process.cwd(), 'logs')
const LOG_FILE = resolve(LOG_DIR, 'doer.log')
const LOG_BACKUP = resolve(LOG_DIR, 'doer.log.1')
const MAX_LOG_BYTES = 2 * 1024 * 1024

export function logLine(tag: string, message: string): void {
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true })
    if (existsSync(LOG_FILE) && statSync(LOG_FILE).size >= MAX_LOG_BYTES) {
      renameSync(LOG_FILE, LOG_BACKUP)
    }
    const ts = new Date().toISOString()
    appendFileSync(LOG_FILE, `[${ts}] [${tag}] ${message}\n`, 'utf-8')
  } catch {
    // Non-fatal: logging must never crash the agent.
  }
}
