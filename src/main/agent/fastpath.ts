import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { isSafeBrowserTarget } from '../browser/snapshot'
import { checkShellCommand } from '../core/safety'

export type FastPathAction =
  | { kind: 'browser_open'; target: string; reply: string; label: string }
  | { kind: 'browser_click_text'; query: string; reply: string; label: string }
  | { kind: 'browser_scroll'; direction: 'down' | 'up'; reply: string; label: string }
  | { kind: 'browser_autoscroll'; mode: 'start' | 'slower' | 'faster' | 'stop'; speed?: number; direction?: 'down' | 'up'; reply: string; label: string }
  | { kind: 'browser_history'; action: 'back' | 'forward' | 'reload'; reply: string; label: string }
  | { kind: 'browser_list_tabs'; label: string }
  | { kind: 'youtube_skip_ad'; allowBackgroundTab: boolean; label: string }
  | { kind: 'open_app'; command: string; reply: string; label: string }
  | { kind: 'atspi_list_windows'; label: string }

const CacheEntrySchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('browser_open'),
    target: z.string().trim().min(1).max(2048).refine(isSafeBrowserTarget),
    reply: z.string().trim().min(1).max(500)
  }),
  z.object({
    tool: z.literal('open_app'),
    command: z.string().trim().min(1).max(500),
    reply: z.string().trim().min(1).max(500)
  }),
  z.object({
    tool: z.literal('atspi_list_windows'),
    reply: z.string().trim().min(1).max(500)
  })
])

const CacheMapSchema = z.record(z.string(), CacheEntrySchema)

type CacheEntry = z.infer<typeof CacheEntrySchema>

const APP_MAP: Record<string, string> = {
  'vs code': 'code',
  vscode: 'code',
  code: 'code',
  'visual studio code': 'code',
  konsole: 'konsole',
  terminal: 'konsole',
  ghostty: 'ghostty',
  'ghostty terminal': 'ghostty',
  'ghosted terminal': 'ghostty',
  dolphin: 'dolphin',
  files: 'dolphin',
  'file manager': 'dolphin',
  'file system': 'dolphin'
}

const CACHE_FILE = resolve(process.cwd(), '.doer-cache.json')

function normalizeCommand(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function loadCache(): Record<string, CacheEntry> {
  try {
    if (!existsSync(CACHE_FILE)) return {}
    const parsed = CacheMapSchema.safeParse(JSON.parse(readFileSync(CACHE_FILE, 'utf-8')))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

function saveCache(cache: Record<string, CacheEntry>): void {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf-8')
  } catch {
    // Non-fatal: cache is purely an optimization.
  }
}

export function matchFastPath(rawCommand: string): FastPathAction | null {
  const cmd = rawCommand.trim()
  const norm = normalizeCommand(cmd)

  // 1. Exact cache lookup (previous safe 1-step commands).
  const cache = loadCache()
  const cached = norm ? cache[norm] : undefined
  if (cached) {
    if (cached.tool === 'browser_open') {
      return { kind: 'browser_open', target: cached.target, reply: cached.reply, label: 'cache' }
    }
    if (cached.tool === 'open_app' && !checkShellCommand(cached.command).needsApproval) {
      return { kind: 'open_app', command: cached.command, reply: cached.reply, label: 'cache' }
    }
    if (cached.tool === 'atspi_list_windows') {
      return { kind: 'atspi_list_windows', label: 'cache' }
    }
  }

  // 2. YouTube search (Hinglish & English) — skip if multi-step ("play", "click", "first video", etc.).
  if (!/\b(play|click|first|second|top|summary|summarize|then|and then|baad)\b/i.test(cmd)) {
    const ytMatch =
      cmd.match(/youtube\s+(?:kholo|open|pe|par)\s+(?:aur|and)?\s*(.+?)\s+(?:search|khojo)(?:\s+karo)?[.!?]*$/i) ??
      cmd.match(/(?:open|kholo)\s+youtube\s+(?:and|aur)\s+(?:search|find)\s+(?:for\s+)?(.+?)[.!?]*$/i) ??
      cmd.match(/search\s+(?:for\s+)?(.+?)\s+on\s+youtube[.!?]*$/i)

    if (ytMatch?.[1]) {
      const query = ytMatch[1].replace(/\b(aur|and|pe|par)\b/gi, ' ').replace(/\s+/g, ' ').trim()
      if (query) {
        return {
          kind: 'browser_open',
          target: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
          reply: `YouTube pe ${query} search kar diya hai.`,
          label: 'fastpath:youtube'
        }
      }
    }

    // 3. Google search (Hinglish & English).
    const gMatch =
      cmd.match(/google\s+(?:kholo|open|pe|par)\s+(?:aur|and)?\s*(.+?)\s+(?:search|khojo)(?:\s+karo)?[.!?]*$/i) ??
      cmd.match(/search\s+(?:for\s+)?(.+?)\s+on\s+google[.!?]*$/i)

    if (gMatch?.[1]) {
      const query = gMatch[1].replace(/\s+/g, ' ').trim()
      if (query) {
        return {
          kind: 'browser_open',
          target: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
          reply: `Google pe ${query} search kar diya hai.`,
          label: 'fastpath:google'
        }
      }
    }
  }

  // 4. Instant 0-token browser controls (auto-scroll, scroll, back/forward/reload, list tabs).
  if (/^(?:stop|ruko|stop\s+scroll(?:ing)?|scroll\s+stop|band\s+karo)$/.test(norm)) {
    return { kind: 'browser_autoscroll', mode: 'stop', reply: 'Scrolling rok diya.', label: 'fastpath:scroll-stop' }
  }
  if (/^(?:slow\s+scroll|scroll\s+slow|slower\s+scroll|scroll\s+slower|slower|dheere\s+scroll(?:\s+karo)?)$/.test(norm)) {
    return { kind: 'browser_autoscroll', mode: 'slower', direction: 'down', reply: 'Scroll speed slow kar di.', label: 'fastpath:scroll-slow' }
  }
  if (/^(?:fast\s+scroll|scroll\s+fast|faster\s+scroll|scroll\s+faster|faster|tez\s+scroll(?:\s+karo)?)$/.test(norm)) {
    return { kind: 'browser_autoscroll', mode: 'faster', direction: 'down', reply: 'Scroll speed fast kar di.', label: 'fastpath:scroll-fast' }
  }
  if (/^(?:continues?d?\s+scroll(?:ing)?|keeps?\s+scroll(?:ing)?|auto\s+scroll|scroll\s+continues?|normal\s+scroll|scroll\s+normal|lagatar\s+scroll(?:\s+karo)?)$/.test(norm)) {
    return { kind: 'browser_autoscroll', mode: 'start', speed: 2.5, direction: 'down', reply: 'Continuous scroll shuru.', label: 'fastpath:scroll-auto' }
  }
  if (/^(?:scroll|scroll\s+karo|scroll\s+down|page\s+down|neeche\s+scroll(?:\s+karo)?|scroll\s+neeche(?:\s+karo)?)$/.test(norm)) {
    return { kind: 'browser_scroll', direction: 'down', reply: 'Neeche scroll kar diya.', label: 'fastpath:scroll' }
  }
  if (/^(?:scroll\s+up|page\s+up|upar\s+scroll(?:\s+karo)?|scroll\s+upar(?:\s+karo)?)$/.test(norm)) {
    return { kind: 'browser_scroll', direction: 'up', reply: 'Upar scroll kar diya.', label: 'fastpath:scroll' }
  }
  if (/^(?:back|go\s+back|move\s+back|previous\s+page|peeche\s+jao|wapas\s+jao|back\s+jao)$/.test(norm)) {
    return { kind: 'browser_history', action: 'back', reply: 'Pichle page pe chala gaya.', label: 'fastpath:back' }
  }
  if (/^(?:forward|go\s+forward|move\s+forward|next\s+page|aage\s+jao|forward\s+jao)$/.test(norm)) {
    return { kind: 'browser_history', action: 'forward', reply: 'Aage wale page pe chala gaya.', label: 'fastpath:forward' }
  }
  if (/^(?:reload|refresh|reload\s+page|refresh\s+page|reload\s+this\s+page|refresh\s+this\s+page|page\s+reload\s+karo)$/.test(norm)) {
    return { kind: 'browser_history', action: 'reload', reply: 'Page reload kar diya.', label: 'fastpath:reload' }
  }
  if (/^(?:list|show)\s+(?:my\s+)?(?:open\s+)?(?:browser\s+)?tabs$/.test(norm)) {
    return { kind: 'browser_list_tabs', label: 'fastpath:tabs' }
  }
  if (
    /^(?:can\s+you\s+|please\s+)?(?:skip(?:\s+(?:the|this))?\s+youtube\s+ad+s?|skip(?:\s+(?:the|this))?\s+ad+s?\s+on\s+youtube|youtube(?:\s+ka|\s+ke)?\s+ad+s?\s+(?:skip(?:\s+karo|\s+kar\s+do)?|hata(?:o|\s+do)))$/.test(
      norm
    )
  ) {
    return { kind: 'youtube_skip_ad', allowBackgroundTab: true, label: 'fastpath:youtube-skip-ad' }
  }
  if (
    /^(?:can\s+you\s+|please\s+)?(?:skip(?:\s+(?:the|this))?\s+ad+s?|ad+s?\s+skip(?:\s+karo|\s+kar\s+do)?|ad+s?\s+hata(?:o|\s+do))$/.test(
      norm
    )
  ) {
    return { kind: 'youtube_skip_ad', allowBackgroundTab: false, label: 'fastpath:skip-ad' }
  }

  // 4b. Hybrid 0-token text-match click (falls back to Sarvam 105B if ambiguous or not found).
  if (
    !/\b(first|second|third|last|best|top|popular|latest|newest|oldest|then|and then|baad|live|right now|rn)\b/i.test(cmd) &&
    !/^play\b.*\b(?:on|in|pe|par)\b/i.test(cmd)
  ) {
    const clickMatch =
      cmd.match(/^(?:click|press|tap)\s+(?:on\s+)?(?:the\s+)?(.+?)(?:\s+(?:button|link|video|tab|item|option|here|in\s+the\s+sidebar|from\s+the\s+sidebar))?[.!?]*$/i) ??
      cmd.match(/^go\s+to\s+(?:the\s+)?(.+?)(?:\s+(?:tab|page|section|button|link|option|here|in\s+the\s+sidebar|from\s+the\s+sidebar))?[.!?]*$/i) ??
      cmd.match(/^open\s+(?:the\s+)?(.+?)\s+(?:tab|option|section|here|in\s+the\s+sidebar|from\s+the\s+sidebar)(?:\s+(?:here|in\s+the\s+sidebar|from\s+the\s+sidebar))*[.!?]*$/i) ??
      cmd.match(/^(.+?)\s+(?:pe|par)\s+click(?:\s+karo)?[.!?]*$/i) ??
      cmd.match(/^play\s+(?:the\s+)?(.+?)(?:\s+video)?[.!?]*$/i) ??
      cmd.match(/^(.+?)\s+play\s+karo[.!?]*$/i)

    if (clickMatch?.[1]) {
      const query = clickMatch[1]
        .replace(/^["']|["']$/g, '')
        .replace(/\b(?:in\s+the\s+sidebar|from\s+the\s+sidebar|here|tab|page|section|option|button|link)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (query.length >= 2 && !/\.[a-z]{2,}/i.test(query)) {
        return {
          kind: 'browser_click_text',
          query,
          reply: `"${query}" par click kar diya.`,
          label: 'fastpath:click-text'
        }
      }
    }
  }

  // 5. List open desktop windows (AT-SPI2).
  if (
    /^(list|show)\s+(my\s+)?(open\s+)?windows$/i.test(norm) ||
    /^(open\s+windows|kaun\s+se\s+windows\s+khule\s+hain)$/i.test(norm)
  ) {
    return { kind: 'atspi_list_windows', label: 'fastpath:windows' }
  }

  // 5. Launch simple known non-browser desktop apps.
  const appMatch =
    norm.match(/^(?:open|launch|start)\s+(.+)$/) ??
    norm.match(/^(.+?)\s+(?:kholo|open\s+karo|chalu\s+karo)$/)
  if (appMatch?.[1]) {
    const bin = APP_MAP[appMatch[1].trim()]
    if (bin) {
      return {
        kind: 'open_app',
        command: bin,
        reply: `${appMatch[1].trim()} open kar diya hai.`,
        label: 'fastpath:app'
      }
    }
  }

  return null
}

export function rememberFastPath(rawCommand: string, entry: CacheEntry): void {
  const norm = normalizeCommand(rawCommand)
  if (!norm) return
  const cache = loadCache()
  cache[norm] = entry
  saveCache(cache)
}
