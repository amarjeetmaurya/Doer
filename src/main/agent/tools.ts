import { exec as execCb, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { ToolDefinition } from '../ai/sarvam'
import { isSafeBrowserTarget, type BrowserDriver } from '../browser/snapshot'
import type { AtspiClient } from '../desktop/atspi'
import { checkClickAction, checkShellCommand } from '../core/safety'
import { SKILLS, listSkillSummaries, runSkill } from './skills'
import { isValidDriveFileId } from './skills/gdrive'

const AUTH_CLICK_RE = /\b(?:continue\s+with|sign\s+in|log\s+in|login|oauth|authorize)\b/i

async function waitForPageSettled(
  browser: BrowserDriver,
  initial: Awaited<ReturnType<BrowserDriver['snapshot']>>,
  timeoutMs: number
): Promise<Awaited<ReturnType<BrowserDriver['snapshot']>>> {
  let snap = initial
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await browser
      .evalInPage<{ ready: string; textLen: number }>(
        '({ ready: document.readyState || "", textLen: ((document.body && document.body.innerText) || "").trim().length })'
      )
      .catch(() => null)
    const hydrated = (snap.items.length >= 4 || (state?.textLen ?? 0) >= 80) && (!state || state.ready === 'complete')
    if (hydrated) return snap
    await new Promise((r) => setTimeout(r, 500))
    try {
      snap = await browser.snapshot()
    } catch {
      // Tab may be mid-navigation; keep waiting until deadline.
    }
  }
  return snap
}

const execAsync = promisify(execCb)

export function spawnDetached(command: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    let settled = false
    const done = (res: { ok: boolean; error?: string }): void => {
      if (settled) return
      settled = true
      resolve(res)
    }
    try {
      const child = spawn(command, [], { detached: true, stdio: 'ignore', shell: false })
      child.once('error', (err) => {
        const code = (err as NodeJS.ErrnoException).code
        done({ ok: false, error: code === 'ENOENT' ? 'ENOENT' : err.message })
      })
      child.once('spawn', () => {
        child.unref()
        done({ ok: true })
      })
    } catch (err) {
      done({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

export type ApprovalHandler = (tiokeytle: string, detail: string) => Promise<boolean>

export const ElementIdSchema = z.object({ element_id: z.number().int().positive() })
export const TabIdSchema = z.object({ tab_id: z.number().int().positive() })
export const KeySchema = z.object({ key: z.string().trim().min(1).max(32) })
export const BrowserOpenSchema = z.object({
  target: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .refine(isSafeBrowserTarget, 'Only http/https URLs, domains, or search queries are allowed.')
})
export const BrowserTypeSchema = z.object({
  element_id: z.number().int().positive(),
  text: z.string().max(4000),
  press_enter: z.boolean().optional()
})
export const HistorySchema = z.object({ action: z.enum(['back', 'forward', 'reload']) })
export const BrowserScrollSchema = z.object({ direction: z.enum(['down', 'up']).optional() })
export const AtspiTreeSchema = z.object({ app_name: z.string().trim().min(1).max(120).optional() })
export const AtspiSetTextSchema = z.object({
  element_id: z.number().int().positive(),
  text: z.string().max(4000)
})
export const CommandSchema = z.object({ command: z.string().trim().min(1).max(1000) })
export const FinishSchema = z.object({ message: z.string().trim().min(1).max(500) })
export const RunSkillSchema = z.object({
  name: z.string().trim().min(1).max(80),
  args: z.record(z.string(), z.unknown()).optional()
})

export const APP_ALIASES: Record<string, string> = {
  vscode: 'code',
  'vs code': 'code',
  'visual studio code': 'code',
  terminal: 'konsole',
  files: 'dolphin',
  'file manager': 'dolphin'
}

export const BLOCKED_BROWSER_APPS = new Set([
  'firefox',
  'chrome',
  'google-chrome',
  'chromium',
  'brave',
  'edge',
  'opera'
])

export const TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'browser_open',
      description: 'Open URL/query in current tab; returns elements.',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' } },
        required: ['target']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_new_tab',
      description: 'Open URL/query in a new tab; returns elements.',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' } },
        required: ['target']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_list_tabs',
      description: 'List open browser tabs with tab_id, title, url.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_switch_tab',
      description: 'Switch to open tab by tab_id.',
      parameters: {
        type: 'object',
        properties: { tab_id: { type: 'number' } },
        required: ['tab_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_close_tab',
      description: 'Close a browser tab by tab_id (from browser_list_tabs), or the active tab if omitted.',
      parameters: {
        type: 'object',
        properties: { tab_id: { type: 'number' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_press_key',
      description: 'Press key (Enter, Escape, Tab, ArrowDown).',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_snapshot',
      description: 'Get numbered interactive elements of current page.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_read_text',
      description: 'Read visible text of current page.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: 'Click browser element [id].',
      parameters: {
        type: 'object',
        properties: { element_id: { type: 'number' } },
        required: ['element_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: 'Type into browser input [id].',
      parameters: {
        type: 'object',
        properties: {
          element_id: { type: 'number' },
          text: { type: 'string' },
          press_enter: { type: 'boolean' }
        },
        required: ['element_id', 'text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_history',
      description: 'Go back, forward, or reload current tab.',
      parameters: {
        type: 'object',
        properties: { action: { type: 'string', enum: ['back', 'forward', 'reload'] } },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description: 'Scroll page down or up.',
      parameters: {
        type: 'object',
        properties: { direction: { type: 'string', enum: ['down', 'up'] } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'atspi_list_windows',
      description: 'List Linux desktop apps/windows via AT-SPI2.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'atspi_get_tree',
      description: 'Get numbered UI elements of a Linux app.',
      parameters: {
        type: 'object',
        properties: { app_name: { type: 'string' } }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'atspi_invoke',
      description: 'Activate desktop element [id].',
      parameters: {
        type: 'object',
        properties: { element_id: { type: 'number' } },
        required: ['element_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'atspi_set_text',
      description: 'Set text in desktop input [id].',
      parameters: {
        type: 'object',
        properties: { element_id: { type: 'number' }, text: { type: 'string' } },
        required: ['element_id', 'text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'open_app',
      description: 'Launch non-browser Linux app (e.g. code, konsole, dolphin).',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'shell_run',
      description: 'Run shell command (risky ones ask approval).',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_skill',
      description: `Run a fast built-in workflow skill. Available: ${listSkillSummaries()}`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          args: { type: 'object' }
        },
        required: ['name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Finish and give a short plain spoken reply.',
      parameters: {
        type: 'object',
        properties: { message: { type: 'string' } },
        required: ['message']
      }
    }
  }
]

export interface ToolContext {
  activeBrowser: BrowserDriver
  atspi: AtspiClient
  onApproval?: ApprovalHandler
  userCommand?: string
  getLastUrl: () => string
  setLastUrl: (url: string) => void
  bridgeConnected?: boolean
}

function checkFakeYoutubeUrl(target: string): string | null {
  try {
    const u = new URL(target.startsWith('http') ? target : `https://${target}`)
    if (!/(^|\.)youtube\.com$/i.test(u.hostname) || u.pathname !== '/watch') return null
    const v = u.searchParams.get('v') ?? ''
    if (/^[A-Za-z0-9_-]{11}$/.test(v)) return null
    return `ERROR: Invalid YouTube video ID "${v}" in "${target}". Never guess YouTube /watch?v=... URLs — call run_skill("media_play", { query: "${v || '...'}", platform: "youtube" }) instead.`
  } catch {
    return null
  }
}

function checkFakeDriveUrl(target: string): string | null {
  try {
    const u = new URL(target.startsWith('http') ? target : `https://${target}`)
    const isDrive = /(^|\.)drive\.google\.com$/i.test(u.hostname)
    const isDocs = /(^|\.)docs\.google\.com$/i.test(u.hostname)
    if (!isDrive && !isDocs) return null
    const m = u.pathname.match(/^\/(?:file|document|spreadsheets|presentation)\/d\/([^/]+)/i)
    if (!m?.[1]) return null
    const id = decodeURIComponent(m[1])
    const looksLikeSlug = (id.match(/-/g) ?? []).length >= 3 && /^[a-z0-9-]+$/.test(id)
    if (isValidDriveFileId(id) && !looksLikeSlug) return null
    return `ERROR: Invalid Google Drive/Docs ID "${id}" in "${target}". Never guess /d/<name> URLs — call run_skill("gdrive_open_file", { query: "${id}" }) instead.`
  } catch {
    return null
  }
}

function checkFakeDiscordUrl(target: string): string | null {
  try {
    const u = new URL(target.startsWith('http') ? target : `https://${target}`)
    if (!/(^|\.)discord\.com$/i.test(u.hostname)) return null
    if (/^\/(?:app\/)?settings(\/|$)/i.test(u.pathname)) {
      return `ERROR: Discord has no "${u.pathname}" URL (settings opens as a popup modal). Call run_skill("discord_open_settings", {}) instead.`
    }
    return null
  } catch {
    return null
  }
}

function checkFakeProxyOrAuthUrl(target: string): string | null {
  try {
    const u = new URL(target.startsWith('http') ? target : `https://${target}`)
    if (/^r\.jina\.ai$/i.test(u.hostname)) {
      return `ERROR: Do NOT navigate to r.jina.ai proxy URLs. Open the real website directly and interact with the visible input/buttons via browser_snapshot and browser_type.`
    }
    if (/(^|\.)(?:chatgpt\.com|chat\.openai\.com)$/i.test(u.hostname)) {
      if (/^\/api\/auth\//i.test(u.pathname) || /^\/chat\/(?:create|new)/i.test(u.pathname)) {
        return `ERROR: Do NOT open "${u.pathname}" on ChatGPT. Open https://chatgpt.com/ and type directly into the visible "Chat with ChatGPT" textbox using browser_type (press_enter: true).`
      }
      if (/^\/c\/a?\d{6,}$/i.test(u.pathname)) {
        return `ERROR: Do NOT invent fake ChatGPT conversation URLs ("${u.pathname}"). Open https://chatgpt.com/ and type into the visible textbox.`
      }
    }
    return null
  } catch {
    return null
  }
}

export async function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<string> {
  const b = ctx.activeBrowser
  switch (name) {
    case 'browser_open': {
      const { target } = BrowserOpenSchema.parse(rawArgs)
      const fakeErr =
        checkFakeYoutubeUrl(target) ??
        checkFakeDriveUrl(target) ??
        checkFakeDiscordUrl(target) ??
        checkFakeProxyOrAuthUrl(target)
      if (fakeErr) return fakeErr
      const snap = await b.open(target)
      const prev = ctx.getLastUrl()
      if (prev && prev === snap.url) {
        return `ALREADY_OPEN: You already opened ${snap.url}. Do NOT call browser_open again — call finish now with a short reply.`
      }
      ctx.setLastUrl(snap.url)
      return `OPENED SUCCESSFULLY: ${snap.url}\n(If this URL satisfies the user request, call finish immediately.)\n${b.formatSnapshot(snap)}`
    }
    case 'browser_new_tab': {
      const { target } = BrowserOpenSchema.parse(rawArgs)
      const fakeErr =
        checkFakeYoutubeUrl(target) ??
        checkFakeDriveUrl(target) ??
        checkFakeDiscordUrl(target) ??
        checkFakeProxyOrAuthUrl(target)
      if (fakeErr) return fakeErr
      const snap = await b.newTab(target)
      ctx.setLastUrl(snap.url)
      return `OPENED IN NEW TAB: ${snap.url}\n(If this URL satisfies the user request, call finish immediately.)\n${b.formatSnapshot(snap)}`
    }
    case 'browser_list_tabs': {
      const res = await b.listTabs()
      const lines = res.tabs.map(
        (t) => `${t.id === res.active ? '* ' : '  '}[${t.id}] ${t.title || '(untitled)'} — ${t.url || ''}`
      )
      return lines.length ? lines.join('\n') : '(no open tabs)'
    }
    case 'browser_switch_tab': {
      const { tab_id } = TabIdSchema.parse(rawArgs)
      const snap = await b.switchTab(tab_id)
      ctx.setLastUrl(snap.url)
      return `SWITCHED TO TAB [${tab_id}]: ${snap.url}\n${b.formatSnapshot(snap)}`
    }
    case 'browser_close_tab': {
      const parsed = TabIdSchema.partial().parse(rawArgs)
      const res = await b.closeTab(parsed.tab_id)
      return `CLOSED TAB [${res.closedId}].`
    }
    case 'browser_press_key': {
      const { key } = KeySchema.parse(rawArgs)
      const snap = await b.pressKey(key)
      ctx.setLastUrl(snap.url)
      return b.formatSnapshot(snap)
    }
    case 'browser_snapshot': {
      const snap = await b.snapshot()
      ctx.setLastUrl(snap.url)
      return b.formatSnapshot(snap)
    }
    case 'browser_read_text': {
      return await b.readText()
    }
    case 'browser_click': {
      const { element_id } = ElementIdSchema.parse(rawArgs)
      const meta = await b
        .evalInPage<{ label: string; url: string }>(`(() => {
          const el = document.querySelector('[data-doer-id="${Number(element_id)}"]');
          if (!el) return { label: '', url: location.href };
          const raw = el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '';
          return { label: String(raw).replace(/\\s+/g, ' ').trim().slice(0, 120), url: location.href };
        })()`)
        .catch(() => null)
      if (meta?.label) {
        const check = checkClickAction(meta.label, meta.url)
        if (check.needsApproval) {
          let host = ''
          try {
            host = meta.url ? `Site: ${new URL(meta.url).hostname}\n` : ''
          } catch {
            // Ignore URL parse errors
          }
          const ok = ctx.onApproval
            ? await ctx.onApproval(
                check.title ?? 'Approve clicking element?',
                `${host}"${meta.label}"\n(${check.reason})`
              )
            : false
          if (!ok) {
            return `CANCELLED: User denied clicking "${meta.label}".`
          }
        }
      }
      const prevUrl = meta?.url || ctx.getLastUrl()
      const isAuthClick = AUTH_CLICK_RE.test(meta?.label ?? '')
      let snap = await b.click(element_id)
      const navigatedNow = Boolean(prevUrl && prevUrl !== snap.url)
      if (isAuthClick) {
        // Give OAuth / SSO redirects a moment to start and then wait for the landing SPA to hydrate.
        if (!navigatedNow) {
          await new Promise((r) => setTimeout(r, 1200))
          snap = await b.snapshot().catch(() => snap)
        }
        snap = await waitForPageSettled(b, snap, 7000)
      } else if (navigatedNow) {
        snap = await waitForPageSettled(b, snap, 3500)
      }
      ctx.setLastUrl(snap.url)
      const clickedLabel = meta?.label ? ` "${meta.label.slice(0, 80)}"` : ''
      const navigated = Boolean(prevUrl && prevUrl !== snap.url)
      const navNote = navigated ? ` (navigated to ${snap.url})` : ''
      let stateNote = ''
      if (!navigated) {
        const selected = await b
          .evalInPage<boolean>(`(() => {
            const el = document.querySelector('[data-doer-id="${Number(element_id)}"]');
            if (!el) return false;
            return (
              el.getAttribute('aria-checked') === 'true' ||
              el.getAttribute('aria-pressed') === 'true' ||
              el.getAttribute('aria-selected') === 'true'
            );
          })()`)
          .catch(() => false)
        if (selected) stateNote = ' (now selected)'
      }
      let preview = ''
      if (navigated) {
        const snippet = await b
          .evalInPage<string>(`(() => {
            const root = document.querySelector('main, [role="main"]') || document.body;
            if (!root) return '';
            return String(root.innerText || '').replace(/\\r/g, '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 400);
          })()`)
          .catch(() => '')
        if (snippet) preview = `\nVisible text preview:\n${snippet}`
      }
      return `CLICKED [${element_id}]${clickedLabel}${navNote}${stateNote}${preview}\n${b.formatSnapshot(snap)}`
    }
    case 'browser_type': {
      const { element_id, text, press_enter } = BrowserTypeSchema.parse(rawArgs)
      const curUrl = ctx.getLastUrl().toLowerCase()
      if (press_enter && (curUrl.includes('discord.com') || curUrl.includes('web.whatsapp.com'))) {
        const ok = ctx.onApproval
          ? await ctx.onApproval('Send chat message?', `Site: ${curUrl}\nMessage: "${text}"`)
          : false
        if (!ok) {
          return `CANCELLED: User denied sending "${text}".`
        }
      }
      const snap = await b.type(element_id, text, press_enter ?? false)
      ctx.setLastUrl(snap.url)
      const prefix = press_enter
        ? `TYPED AND PRESSED ENTER: "${text}" into [${element_id}]. Do NOT repeat this send — call finish if the task is done.\n`
        : ''
      return `${prefix}${b.formatSnapshot(snap)}`
    }
    case 'browser_history': {
      const { action } = HistorySchema.parse(rawArgs)
      const snap = await b.history(action)
      ctx.setLastUrl(snap.url)
      if (snap.url.toLowerCase().includes('drive.google.com/drive/')) {
        return `HISTORY ${action.toUpperCase()}: ${snap.url}\n(On Google Drive, use run_skill: gdrive_open_file or gdrive_list_files — do NOT click raw "me" cells or Download.)`
      }
      return `HISTORY ${action.toUpperCase()}: ${snap.url}\n${b.formatSnapshot(snap)}`
    }
    case 'browser_scroll': {
      const { direction } = BrowserScrollSchema.parse(rawArgs)
      const dir = direction ?? 'down'
      const snap = await b.scroll(dir)
      ctx.setLastUrl(snap.url)
      if (dir === 'up' && snap.scrollY <= 0) {
        return `AT_TOP: Already at the top of the page (Scroll: 0/${snap.scrollMax}). Do NOT scroll up again — call finish now.\n${b.formatSnapshot(snap)}`
      }
      if (dir === 'down' && snap.scrollMax > 0 && snap.scrollY >= snap.scrollMax - 2) {
        return `AT_BOTTOM: Already at the bottom of the page (Scroll: ${snap.scrollY}/${snap.scrollMax}). Do NOT scroll down again — call finish now.\n${b.formatSnapshot(snap)}`
      }
      return b.formatSnapshot(snap)
    }
    case 'atspi_list_windows': {
      const res = await ctx.atspi.listWindows()
      return JSON.stringify(res.apps, null, 2)
    }
    case 'atspi_get_tree': {
      const { app_name } = AtspiTreeSchema.parse(rawArgs)
      const tree = await ctx.atspi.getTree(app_name)
      return `Window: ${tree.window || '(none)'}\n${tree.elements.join('\n') || tree.note || '(empty)'}`
    }
    case 'atspi_invoke': {
      const { element_id } = ElementIdSchema.parse(rawArgs)
      const label = ctx.atspi.getElementLabel(element_id)
      if (label) {
        const check = checkClickAction(label)
        if (check.needsApproval) {
          const ok = ctx.onApproval
            ? await ctx.onApproval(
                check.title ?? 'Approve desktop action?',
                `"${label}"\n(${check.reason})`
              )
            : false
          if (!ok) {
            return `CANCELLED: User denied invoking "${label}".`
          }
        }
      }
      const res = await ctx.atspi.invoke(element_id)
      return JSON.stringify(res)
    }
    case 'atspi_set_text': {
      const { element_id, text } = AtspiSetTextSchema.parse(rawArgs)
      const res = await ctx.atspi.setText(element_id, text)
      return JSON.stringify(res)
    }
    case 'run_skill': {
      const { name: skillName, args } = RunSkillSchema.parse(rawArgs)
      const res = await runSkill(skillName, args ?? {}, {
        browser: b,
        onApproval: ctx.onApproval,
        userCommand: ctx.userCommand
      })
      return res.ok
        ? `SKILL OK: ${res.message}\n(Answer the user's question concisely using the result above via finish.)`
        : res.message.startsWith('Wrong tool —')
          ? `SKILL FAILED: ${res.message}`
          : `SKILL FAILED: ${res.message}\n(If a visible server/channel list above clearly matches what the user meant, retry the skill ONCE with that exact name; otherwise call finish honestly — do NOT click randomly.)`
    }
    case 'open_app': {
      const { command } = CommandSchema.parse(rawArgs)
      const normalized = command.toLowerCase().trim()
      if (BLOCKED_BROWSER_APPS.has(normalized) && ctx.bridgeConnected !== false) {
        return 'BLOCKED: Do not launch a separate browser app for web tasks. Use browser_open / browser_* tools instead.'
      }
      const resolved = APP_ALIASES[normalized] ?? command.trim()
      if (!/^[a-zA-Z0-9._-]+$/.test(resolved)) {
        return `BLOCKED: "${resolved}" is not a plain app executable name. Use shell_run if you need arguments.`
      }
      const check = checkShellCommand(resolved)
      if (check.needsApproval) {
        const ok = ctx.onApproval
          ? await ctx.onApproval('Approve launching app?', `${resolved}\n(${check.reason})`)
          : false
        if (!ok) return 'CANCELLED: User did not approve launching that command.'
      }
      const launch = await spawnDetached(resolved)
      if (!launch.ok) {
        return launch.error === 'ENOENT'
          ? `ERROR: App "${resolved}" was not found on this system. If it is a web app (like Excalidraw, YouTube, Discord, or ChatGPT), use browser_open or the matching run_skill instead of open_app.`
          : `ERROR: Failed to launch "${resolved}": ${launch.error}`
      }
      return `Launched "${resolved}".`
    }
    case 'shell_run': {
      const { command } = CommandSchema.parse(rawArgs)
      const check = checkShellCommand(command)
      if (check.needsApproval) {
        const ok = ctx.onApproval
          ? await ctx.onApproval('Approve shell command?', `${command}\n(${check.reason})`)
          : false
        if (!ok) return 'CANCELLED: User denied this risky command.'
      }
      const { stdout, stderr } = await execAsync(command, { timeout: 15000, maxBuffer: 1024 * 1024 })
      return (
        [stdout.trim(), stderr.trim() ? `stderr: ${stderr.trim()}` : '']
          .filter(Boolean)
          .join('\n') || '(command completed with no output)'
      )
    }
    default: {
      if (Object.prototype.hasOwnProperty.call(SKILLS, name)) {
        const skillArgs = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {}
        const res = await runSkill(name, skillArgs, {
          browser: b,
          onApproval: ctx.onApproval,
          userCommand: ctx.userCommand
        })
        return res.ok
          ? `SKILL OK: ${res.message}\n(Answer the user's question concisely using the result above via finish.)`
          : res.message.startsWith('Wrong tool —')
            ? `SKILL FAILED: ${res.message}`
            : `SKILL FAILED: ${res.message}\n(If a visible server/channel list above clearly matches what the user meant, retry the skill ONCE with that exact name; otherwise call finish honestly — do NOT click randomly.)`
      }
      return `ERROR: Unknown tool "${name}".`
    }
  }
}
