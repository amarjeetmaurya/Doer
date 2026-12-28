import { z } from 'zod'
import type { BrowserDriver } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import { ensureSiteTab, type SkillDefinition, type SkillResult } from './helpers'

const DRIVE_HOME_URL = 'https://drive.google.com/drive/home'
const DRIVE_ROW_CLICK_ID = 999992

export interface DriveEntry {
  id: string
  name: string
  kind: 'folder' | 'video' | 'doc' | 'text' | 'file'
  modified: string
}

export function isValidDriveFileId(id: string): boolean {
  const clean = id.trim()
  if (!clean) return false
  // Real Google Drive IDs are opaque tokens (typically 25-44+ chars) without file extensions or spaces.
  if (clean.includes('.') || /\s/.test(clean)) return false
  return /^[A-Za-z0-9_-]{18,}$/.test(clean)
}

function buildReadDriveEntriesExpr(): string {
  return `(() => {
    if (/accounts\\.google\\.com/i.test(location.hostname)) {
      return { state: 'login', url: location.href, items: [] };
    }
    if (!/(^|\\.)drive\\.google\\.com$/i.test(location.hostname)) {
      return { state: 'not_drive', url: location.href, items: [] };
    }
    const items = [];
    const seen = new Set();
    const nodes = Array.from(
      document.querySelectorAll('[data-id][role="row"], [data-id][data-target="doc"], [role="row"][data-id]')
    );
    for (const el of nodes) {
      const id = (el.getAttribute('data-id') || '').trim();
      if (!id || id.length < 18 || id.includes('.') || seen.has(id)) continue;
      const aria = (el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      const rawText = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const titleEl =
        el.querySelector('[data-tooltip]') ||
        el.querySelector('[role="gridcell"] [dir="auto"]') ||
        el.querySelector('div[aria-label]');
      let name = (
        titleEl?.getAttribute('data-tooltip') ||
        titleEl?.textContent ||
        aria ||
        rawText
      ).replace(/\\s+/g, ' ').trim();
      name = name
        .replace(/\\s+(Shared|Starred|More info|More actions).*$/i, '')
        .replace(/\\s+(?:Google Drive Folder|Video|PDF|Image|Shared Folder|Document|Spreadsheet|Presentation)$/i, '')
        .trim()
        .slice(0, 120);
      if (!name || /^name\\b|^owner\\b|^last modified\\b/i.test(name)) continue;

      const meta = (name + ' ' + aria + ' ' + rawText).toLowerCase();
      const isFolder =
        /\\bfolder\\b/.test(meta) ||
        Boolean(el.querySelector('[aria-label*="folder" i], [data-tooltip*="folder" i]'));
      const isVideo =
        /\\.(mp4|mkv|webm|mov|avi|m4v)\\b/i.test(name) || /\\bvideo\\b/.test(meta);
      const isGoogleDoc = /\\bgoogle\\s+docs?\\b/i.test(meta);
      const isText = /\\.(txt|md|csv|json|log|ya?ml|xml|ini|ts|js|py|sh)\\b/i.test(name) || /\\btext\\b/i.test(meta);
      const kind = isFolder ? 'folder' : isVideo ? 'video' : isGoogleDoc ? 'doc' : isText ? 'text' : 'file';
      const modMatch = rawText.match(/(?:you\\s+(?:opened|modified|created)\\s*•\\s*[^|]{2,30}|\\b\\d{1,2}:\\d{2}\\s*(?:am|pm)\\b|\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\s+\\d{1,2}(?:,\\s*\\d{4})?\\b)/i);

      seen.add(id);
      items.push({
        id,
        name,
        kind,
        modified: modMatch ? modMatch[0].trim() : ''
      });
      if (items.length >= 40) break;
    }
    return { state: 'ready', url: location.href, items };
  })()`
}

export function scoreDriveEntry(entry: DriveEntry, rawQuery: string): number {
  const q = rawQuery.toLowerCase().trim()
  const name = entry.name.toLowerCase()
  if (!q || !name) return 0

  const wantsVideo = /\b(video|recording|clip|mp4|mkv|mov|webm)\b/i.test(q)
  const stopWords = new Set(['the', 'this', 'that', 'file', 'video', 'folder', 'open', 'play', 'wali', 'wala', 'vo', 'wo', 'drive', 'google', 'my', 'me', 'in', 'on', 'of'])
  const tokens = q
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !stopWords.has(t))

  let score = 0
  if (name === q) score = 120
  else if (name.includes(q)) score = 95
  else if (tokens.length > 0) {
    let hits = 0
    for (const t of tokens) {
      if (name.includes(t)) hits++
    }
    if (hits === 0) return 0
    score = Math.round((hits / tokens.length) * 75)
  } else {
    return 0
  }

  if (wantsVideo && entry.kind === 'video') score += 20
  return score
}

function buildReadPreviewTextExpr(): string {
  return `(() => {
    const clean = (s) => String(s || '')
      .replace(/\\r/g, '')
      .replace(/\\n\\s*\\n+/g, '\\n')
      .replace(/^\\s*(?:Page|Open with.*|Download|Print|Share|Skip to main content|Zoom in|Zoom out|\\d+\\s*\\/\\s*\\d+)\\s*$/gim, '')
      .replace(/\\n\\s*\\n+/g, '\\n')
      .trim();

    const pre = document.querySelector('pre');
    if (pre && (pre.innerText || '').trim()) {
      return clean(pre.innerText).slice(0, 2000);
    }
    const mobileBody = document.querySelector('.doc-content');
    if (mobileBody && (mobileBody.innerText || '').trim()) {
      return clean(mobileBody.innerText).slice(0, 2000);
    }
    const iframes = Array.from(document.querySelectorAll('iframe'));
    for (const f of iframes) {
      try {
        const doc = f.contentDocument;
        const txt = doc?.body?.innerText || '';
        if (txt.trim().length > 0) return clean(txt).slice(0, 2000);
      } catch {}
    }
    const viewerSelectors = [
      '.ndfHFb-c4YZDc-cYSp0e-DARUcf-PLDbbf',
      '.ndfHFb-c4YZDc-cYSp0e-s2gQvd',
      '[role="document"]',
      'main'
    ];
    for (const sel of viewerSelectors) {
      const el = document.querySelector(sel);
      const txt = el ? clean(el.innerText || '') : '';
      if (txt && !/^page$/i.test(txt)) return txt.slice(0, 2000);
    }
    const bodyTxt = clean(document.body?.innerText || '');
    return bodyTxt && !/^page$/i.test(bodyTxt) ? bodyTxt.slice(0, 2000) : '';
  })()`
}

const PREVIEW_LOADING_RE = /^(?:loading|opening|preparing|fetching|page\b|\.\.\.)/i

async function readPreviewTextWithWait(browser: BrowserDriver, timeoutMs = 6000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  let best = ''
  let last = ''
  let stableCount = 0
  while (Date.now() < deadline) {
    const txt = await browser.evalInPage<string>(buildReadPreviewTextExpr()).catch(() => '')
    const trimmed = String(txt ?? '').trim()
    const isLoading = !trimmed || /^page$/i.test(trimmed) || PREVIEW_LOADING_RE.test(trimmed)
    if (!isLoading) {
      if (trimmed.length >= best.length) best = trimmed
      if (trimmed === last) {
        stableCount += 1
        if (stableCount >= 1) return best
      } else {
        last = trimmed
        stableCount = 0
      }
    }
    await new Promise((r) => setTimeout(r, 450))
  }
  return best
}

async function readDriveEntries(
  browser: BrowserDriver,
  timeoutMs = 8000
): Promise<{ state: 'ready' | 'login' | 'not_drive'; url: string; items: DriveEntry[] }> {
  const deadline = Date.now() + timeoutMs
  let last: { state: 'ready' | 'login' | 'not_drive'; url: string; items: DriveEntry[] } = {
    state: 'not_drive',
    url: '',
    items: []
  }
  while (Date.now() < deadline) {
    const res = await browser
      .evalInPage<{ state: 'ready' | 'login' | 'not_drive'; url: string; items: DriveEntry[] }>(
        buildReadDriveEntriesExpr()
      )
      .catch(() => null)
    if (res) {
      last = res
      if (res.state === 'login') return res
      if (res.state === 'ready' && res.items.length > 0) return res
    }
    await new Promise((r) => setTimeout(r, 450))
  }
  return last
}

export async function runGdriveListFiles(
  browser: BrowserDriver,
  query?: string,
  view: 'current' | 'home' | 'my-drive' = 'current'
): Promise<SkillResult> {
  const rawQ = (query ?? '').trim()
  // Guard against LLM passing "in folder SarvamHackathon" as a literal Drive search query.
  const folderPrefixMatch = rawQ.match(/^(?:in|inside|from)\s+(?:the\s+)?(?:folder\s+)?(.+?)(?:\s+folder)?$/i)
  const cleanedQ = folderPrefixMatch?.[1]?.trim() ?? rawQ

  const curUrl = await browser.evalInPage<string>('location.href').catch(() => '')
  if (view === 'my-drive' || /^my\s+drive$/i.test(cleanedQ)) {
    await ensureSiteTab(browser, 'drive.google.com', 'https://drive.google.com/drive/my-drive')
    if (!/\/drive\/(?:u\/\d+\/)?my-drive/i.test(curUrl)) {
      await browser.open('https://drive.google.com/drive/my-drive')
    }
  } else if (view === 'home') {
    await ensureSiteTab(browser, 'drive.google.com', DRIVE_HOME_URL)
    if (!/\/drive\/(?:u\/\d+\/)?home/i.test(curUrl)) {
      await browser.open(DRIVE_HOME_URL)
    }
  } else if (folderPrefixMatch && /\/drive\/folders\//i.test(curUrl)) {
    // Already inside a folder — list its contents directly instead of navigating to /search.
    logLine('skill', `gdrive_list_files STAY_IN_FOLDER url="${curUrl}" rawQuery="${rawQ}"`)
  } else if (folderPrefixMatch && cleanedQ) {
    // Route "in folder <name>" to gdrive_open_file so it opens the real folder and lists its contents.
    return await runGdriveOpenFile(browser, cleanedQ, false)
  } else if (cleanedQ) {
    const searchUrl = `https://drive.google.com/drive/search?q=${encodeURIComponent(cleanedQ)}`
    await ensureSiteTab(browser, 'drive.google.com', searchUrl)
    await browser.open(searchUrl)
  } else {
    await ensureSiteTab(browser, 'drive.google.com', DRIVE_HOME_URL)
  }

  const res = await readDriveEntries(browser, 8000)
  if (res.state === 'login') {
    logLine('skill', 'gdrive_list_files LOGIN_REQUIRED')
    return {
      ok: false,
      message: 'Login required — please sign in to Google Drive in your browser first.'
    }
  }
  if (res.items.length === 0) {
    logLine('skill', `gdrive_list_files EMPTY query="${cleanedQ}" url="${res.url}"`)
    return {
      ok: false,
      message: cleanedQ
        ? `No matching files found in Google Drive for "${cleanedQ}".`
        : 'Could not find visible files on this Google Drive page.'
    }
  }

  const summary = res.items
    .slice(0, 15)
    .map((f, i) => `${i + 1}. ${f.name} [${f.kind}]${f.modified ? ` (${f.modified})` : ''}`)
    .join('\n')
  logLine('skill', `gdrive_list_files OK count=${res.items.length} query="${cleanedQ}" url="${res.url}"`)
  return {
    ok: true,
    message: `Google Drive files (${res.items.length}):\n${summary}`
  }
}

export async function runGdriveOpenFile(
  browser: BrowserDriver,
  query: string,
  playVideo = true
): Promise<SkillResult> {
  const q = query.trim()
  if (!q) {
    return { ok: false, message: 'gdrive_open_file requires a "query" (file or folder name).' }
  }

  await ensureSiteTab(browser, 'drive.google.com', DRIVE_HOME_URL)

  let res = await readDriveEntries(browser, 5000)
  if (res.state === 'login') {
    logLine('skill', `gdrive_open_file LOGIN_REQUIRED query="${q}"`)
    return {
      ok: false,
      message: 'Login required — please sign in to Google Drive in your browser first.'
    }
  }

  const pickBest = (items: DriveEntry[]): DriveEntry | null => {
    const scored = items
      .map((entry) => ({ entry, score: scoreDriveEntry(entry, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
    return scored[0]?.entry ?? null
  }

  let match = pickBest(res.items)
  if (!match) {
    const searchUrl = `https://drive.google.com/drive/search?q=${encodeURIComponent(q)}`
    logLine('skill', `gdrive_open_file SEARCH query="${q}" url="${searchUrl}"`)
    await browser.open(searchUrl)
    res = await readDriveEntries(browser, 8000)
    if (res.state === 'login') {
      return {
        ok: false,
        message: 'Login required — please sign in to Google Drive in your browser first.'
      }
    }
    match = pickBest(res.items)
  }

  if (!match) {
    const names = res.items.slice(0, 6).map((f) => f.name).join(', ')
    logLine('skill', `gdrive_open_file NOT_FOUND query="${q}" visible="${names}"`)
    return {
      ok: false,
      message: names
        ? `Could not find "${q}" in Google Drive. Visible items: ${names}.`
        : `Could not find "${q}" in Google Drive.`
    }
  }

  if (isValidDriveFileId(match.id)) {
    const destUrl =
      match.kind === 'folder'
        ? `https://drive.google.com/drive/folders/${match.id}`
        : match.kind === 'doc'
          ? `https://docs.google.com/document/d/${match.id}/mobilebasic`
          : `https://drive.google.com/file/d/${match.id}/preview`
    logLine('skill', `gdrive_open_file OPEN kind=${match.kind} name="${match.name}" id=${match.id}`)
    await browser.open(destUrl)

    if (match.kind === 'video' && playVideo) {
      await new Promise((r) => setTimeout(r, 1200))
      const played = await browser
        .evalInPage<{ hasVideo: boolean; paused: boolean }>(`(async () => {
          const v = document.querySelector('video');
          if (!v) return { hasVideo: false, paused: true };
          if (v.paused) {
            try { await v.play(); } catch {}
          }
          return { hasVideo: true, paused: v.paused };
        })()`)
        .catch(() => ({ hasVideo: false, paused: true }))
      logLine(
        'skill',
        `gdrive_open_file VIDEO name="${match.name}" hasVideo=${played.hasVideo} paused=${played.paused}`
      )
      return {
        ok: true,
        message:
          played.hasVideo && !played.paused
            ? `Playing "${match.name}" from Google Drive.`
            : `Opened "${match.name}" on Google Drive (click Play if autoplay was blocked).`
      }
    }

    if (match.kind === 'folder') {
      const inside = await readDriveEntries(browser, 6000)
      if (inside.items.length > 0) {
        const listText = inside.items
          .slice(0, 15)
          .map((f, i) => `${i + 1}. ${f.name} [${f.kind}]`)
          .join('\n')
        logLine('skill', `gdrive_open_file FOLDER_LIST name="${match.name}" count=${inside.items.length}`)
        return {
          ok: true,
          message: `Opened folder "${match.name}" on Google Drive. Inside (${inside.items.length} items):\n${listText}`
        }
      }
      return {
        ok: true,
        message: `Opened folder "${match.name}" on Google Drive (appears empty or still loading).`
      }
    }

    if (match.kind === 'text' || match.kind === 'doc') {
      const content = await readPreviewTextWithWait(browser, 4500)
      logLine(
        'skill',
        `gdrive_open_file READ kind=${match.kind} name="${match.name}" chars=${content.length}`
      )
      if (content) {
        return {
          ok: true,
          message: `Opened "${match.name}" on Google Drive.\nContent:\n${content}`
        }
      }
      return {
        ok: true,
        message: `Opened "${match.name}" on Google Drive, but could not extract its preview text automatically.`
      }
    }

    return {
      ok: true,
      message: `Opened "${match.name}" on Google Drive.`
    }
  }

  // Fallback: select the matching row by data-id and press Enter.
  const marked = await browser
    .evalInPage<boolean>(`(() => {
      document.querySelectorAll('[data-doer-id="${DRIVE_ROW_CLICK_ID}"]').forEach((e) => e.removeAttribute('data-doer-id'));
      const el = document.querySelector('[data-id="${match.id.replace(/[^A-Za-z0-9_-]/g, '')}"]');
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.setAttribute('data-doer-id', '${DRIVE_ROW_CLICK_ID}');
      return true;
    })()`)
    .catch(() => false)
  if (!marked) {
    return { ok: false, message: `Found "${match.name}", but could not open it on Google Drive.` }
  }
  await browser.click(DRIVE_ROW_CLICK_ID)
  await browser.pressKey('Enter')
  return { ok: true, message: `Opened "${match.name}" on Google Drive.` }
}

export const gdriveSkills: Record<string, SkillDefinition> = {
  gdrive_list_files: {
    name: 'gdrive_list_files',
    description:
      'List or search real files/folders in Google Drive (drive.google.com). Never pass "in folder X" as query — call gdrive_open_file to open a folder and see its contents directly. Args: { query?, view?: "current"|"home"|"my-drive" }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200).optional(),
      view: z.enum(['current', 'home', 'my-drive']).optional()
    }),
    run: async (args, ctx) => {
      return await runGdriveListFiles(
        ctx.browser,
        typeof args.query === 'string' ? args.query : undefined,
        args.view as 'current' | 'home' | 'my-drive' | undefined
      )
    }
  },
  gdrive_open_file: {
    name: 'gdrive_open_file',
    description:
      'Find and open/play a real Google Drive file or folder using its actual Drive data-id (never guess /file/d/... URLs or click Download). Args: { query, play? }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200),
      play: z.boolean().optional()
    }),
    run: async (args, ctx) => {
      return await runGdriveOpenFile(
        ctx.browser,
        String(args.query ?? ''),
        typeof args.play === 'boolean' ? args.play : true
      )
    }
  }
}
