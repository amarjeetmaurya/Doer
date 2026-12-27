import type { ChromeBridge } from '../../browser/chrome-bridge'
import type { BrowserController } from '../../browser/playwright'
import type { BrowserSnapshot } from '../../browser/snapshot'
import type { ApprovalHandler } from '../tools'

export interface SkillContext {
  browser: BrowserController | ChromeBridge
  onApproval?: ApprovalHandler
}

export interface SkillResult {
  ok: boolean
  message: string
}

export interface SkillDefinition {
  name: string
  description: string
  run: (args: Record<string, unknown>, ctx: SkillContext) => Promise<SkillResult>
}

function normalizeLoose(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Lightweight bigram similarity (0..1) so phonetic STT spellings like "V-Right Code"
// match "We write code", and "procoder" matches "ProCodrr".
function bigramSimilarity(a: string, b: string): number {
  const s1 = a.replace(/\s+/g, '')
  const s2 = b.replace(/\s+/g, '')
  if (!s1 || !s2) return 0
  if (s1 === s2) return 1
  if (s1.length < 2 || s2.length < 2) return 0
  const counts = new Map<string, number>()
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2)
    counts.set(bg, (counts.get(bg) ?? 0) + 1)
  }
  let overlap = 0
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2)
    const c = counts.get(bg) ?? 0
    if (c > 0) {
      overlap++
      counts.set(bg, c - 1)
    }
  }
  return (2 * overlap) / (s1.length - 1 + (s2.length - 1))
}

export function cleanDiscordServerLabel(raw: string): string {
  return raw
    .replace(/^(?:unread messages,\s*|\d+\s+mentions?,\s*)/i, '')
    .replace(/,\s*(?:voice call active|video call active|screenshare active).*$/i, '')
    .trim()
}

export function listDiscordTreeLabels(items: string[]): string[] {
  const labels: string[] = []
  for (const line of items) {
    const m = line.match(/^\[\d+\]\s+treeitem\s+"([^"]+)"/i)
    if (!m) continue
    const clean = cleanDiscordServerLabel(m[1])
    if (!clean || /^(direct messages|add a server|explore discoverable|download apps)/i.test(clean)) {
      continue
    }
    labels.push(clean)
  }
  return labels
}

export interface ElementMatch {
  id: number
  role: string
  label: string
  score: number
  exact: boolean
}

export function findElementIdByText(
  items: string[],
  needle: string,
  roleHint?: string,
  requireRole?: boolean
): ElementMatch | null {
  const lowNeedle = needle.toLowerCase().trim()
  const normNeedle = normalizeLoose(needle)
  if (!lowNeedle || !normNeedle) return null

  const candidates: ElementMatch[] = []
  for (const line of items) {
    const m = line.match(/^\[(\d+)\]\s+(\S+)\s+"([^"]*)"/)
    if (!m) continue
    const id = Number(m[1])
    const role = m[2].toLowerCase()
    const label = m[3].trim()
    const low = label.toLowerCase()
    if (!low) continue
    if (requireRole && roleHint && !role.includes(roleHint)) continue

    const normLabel = normalizeLoose(role === 'treeitem' ? cleanDiscordServerLabel(label) : label)
    let score: number
    let exact: boolean
    const escaped = normNeedle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const wordBoundaryHit = normNeedle.length >= 3 && new RegExp(`\\b${escaped}\\b`).test(normLabel)
    if (low === lowNeedle || normLabel === normNeedle) {
      score = 100
      exact = true
    } else if (wordBoundaryHit) {
      score = 75
      exact = true
    } else if (normNeedle.length >= 4 && (low.includes(lowNeedle) || normLabel.includes(normNeedle))) {
      score = 60
      exact = false
    } else {
      const sim = bigramSimilarity(normNeedle, normLabel)
      if (sim >= 0.45) {
        score = Math.round(sim * 70)
        exact = false
      } else {
        continue
      }
    }

    if (roleHint && role.includes(roleHint)) score += 15
    candidates.push({ id, role, label, score, exact })
  }

  candidates.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || a.label.length - b.label.length)
  return candidates[0] ?? null
}

export function findChatTextboxId(items: string[]): { id: number; label: string } | null {
  for (const line of items) {
    const m = line.match(/^\[(\d+)\]\s+(\S+)\s+"([^"]*)"/)
    if (!m) continue
    const role = m[2].toLowerCase()
    const label = m[3].trim()
    if (role === 'textbox' && /message\s+/i.test(label)) {
      return { id: Number(m[1]), label }
    }
  }
  for (const line of items) {
    const m = line.match(/^\[(\d+)\]\s+textbox\s+"([^"]*)"/i)
    if (m) return { id: Number(m[1]), label: m[2].trim() }
  }
  return null
}

export async function waitForMatch<T>(
  browser: BrowserController | ChromeBridge,
  matcher: (items: string[], url: string) => T | null,
  timeoutMs = 8000,
  intervalMs = 600
): Promise<{ snap: BrowserSnapshot; match: T | null }> {
  const deadline = Date.now() + timeoutMs
  let snap = await browser.snapshot()
  while (true) {
    const match = matcher(snap.items, snap.url)
    if (match !== null || Date.now() >= deadline) {
      return { snap, match }
    }
    await new Promise((r) => setTimeout(r, intervalMs))
    snap = await browser.snapshot()
  }
}

export async function ensureSiteTab(
  browser: BrowserController | ChromeBridge,
  domainMatch: string,
  fallbackUrl: string
): Promise<void> {
  const list = await browser.listTabs()
  const existing = list.tabs.find((t) => (t.url ?? '').toLowerCase().includes(domainMatch))
  if (existing) {
    if (existing.id !== list.active) {
      await browser.switchTab(existing.id)
    }
    return
  }
  await browser.newTab(fallbackUrl)
}
