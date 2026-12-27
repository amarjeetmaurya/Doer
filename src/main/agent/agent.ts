import { spawn } from 'node:child_process'
import { SarvamClient, type ChatMessage } from '../ai/sarvam'
import { ChromeBridge } from '../browser/chrome-bridge'
import { BrowserController } from '../browser/playwright'
import { logLine } from '../core/logger'
import { checkClickAction, checkShellCommand } from '../core/safety'
import { AtspiClient } from '../desktop/atspi'
import { matchFastPath, rememberFastPath } from './fastpath'
import { buildSystemPrompt } from './prompt'
import {
  detectScriptLanguage,
  type LanguagePreference
} from '../../shared/languages'
import type { DoerEvent } from '../../shared/ipc'
import {
  APP_ALIASES,
  BLOCKED_BROWSER_APPS,
  BrowserOpenSchema,
  BrowserTypeSchema,
  CommandSchema,
  ElementIdSchema,
  FinishSchema,
  TOOLS,
  executeTool,
  type ApprovalHandler
} from './tools'

const MAX_STEPS = 10
const MAX_OUTPUT_CHARS = 2500

export type AgentEvent = DoerEvent

export type { ApprovalHandler }

const SNAPSHOT_TOOLS = new Set([
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'atspi_get_tree'
])

function pruneOldSnapshots(messages: ChatMessage[]): ChatMessage[] {
  let latestSnapshotIdx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'tool' && m.name && SNAPSHOT_TOOLS.has(m.name)) {
      latestSnapshotIdx = i
      break
    }
  }
  if (latestSnapshotIdx === -1) return messages
  return messages.map((m, idx) => {
    if (idx === 1 && m.role === 'user' && m.content?.startsWith('[Current active browser tab]\n')) {
      const cmdPart = m.content.split('\n\nUser command: ')[1]
      if (cmdPart !== undefined) {
        return { ...m, content: `[initial tab snapshot omitted to save tokens]\n\nUser command: ${cmdPart}` }
      }
    }
    if (idx < latestSnapshotIdx && m.role === 'tool' && m.name && SNAPSHOT_TOOLS.has(m.name)) {
      return { ...m, content: '[previous snapshot omitted to save tokens]' }
    }
    return m
  })
}

function findBestClickMatch(
  items: string[],
  rawQuery: string
): { id: number; label: string; score: number } | null {
  const query = rawQuery.toLowerCase().trim()
  const tokens = query.split(/\s+/).filter((t) => t.length >= 2)
  if (!query || tokens.length === 0) return null

  const scored: Array<{ id: number; label: string; score: number }> = []
  for (const line of items) {
    const m = line.match(/^\[(\d+)\]\s+\S+\s+"([^"]*)"/)
    if (!m) continue
    const id = Number(m[1])
    const label = m[2].trim()
    const low = label.toLowerCase()
    if (!low) continue

    let score: number
    if (low === query) score = 100
    else if (low.startsWith(query)) score = 85
    else if (low.includes(query)) score = 70
    else if (tokens.every((t) => low.includes(t))) score = 55
    else continue

    scored.push({ id, label, score })
  }

  if (scored.length === 0) return null
  scored.sort((a, b) => b.score - a.score || a.label.length - b.label.length)

  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].score < 100) {
    return null
  }
  return scored[0]
}

export class DoerAgent {
  public readonly sarvam = new SarvamClient()
  public readonly browser = new BrowserController()
  public readonly bridge = new ChromeBridge()
  public readonly atspi = new AtspiClient()
  private abortController: AbortController | null = null
  private recentHistory: Array<{ user: string; assistant: string }> = []

  private rememberTurn(user: string, assistant: string): void {
    const cleanAssistant = assistant.replace(/\s+/g, ' ').trim().slice(0, 140)
    if (!cleanAssistant || cleanAssistant === 'Stopped.') return
    this.recentHistory.push({ user: user.slice(0, 140), assistant: cleanAssistant })
    if (this.recentHistory.length > 4) {
      this.recentHistory = this.recentHistory.slice(-4)
    }
  }

  private formatRecentHistory(): string {
    if (this.recentHistory.length === 0) return ''
    const lines = this.recentHistory.map((t) => `- User: ${t.user} -> Doer: ${t.assistant}`)
    return `[Recent conversation context]\n${lines.join('\n')}\n\n`
  }

  private get activeBrowser(): BrowserController | ChromeBridge {
    return this.bridge.isConnected() ? this.bridge : this.browser
  }

  stop(stopScrolling = true): void {
    this.abortController?.abort()
    this.abortController = null
    if (stopScrolling) {
      this.activeBrowser.autoScroll('stop').catch(() => {})
    }
  }

  async shutdown(): Promise<void> {
    this.stop()
    this.atspi.stop()
    this.bridge.close()
    await this.browser.close()
  }

  async run(
    instruction: string,
    onEvent?: (event: AgentEvent) => void,
    onApproval?: ApprovalHandler,
    languagePref: LanguagePreference = 'auto'
  ): Promise<string> {
    this.stop(false)
    const ac = new AbortController()
    this.abortController = ac
    const startCalls = this.sarvam.sessionCalls
    const startTokens = this.sarvam.sessionTokens
    const resolvedLang: LanguagePreference =
      languagePref !== 'auto' ? languagePref : (detectScriptLanguage(instruction) ?? 'auto')
    logLine('run', `CMD="${instruction}" lang=${resolvedLang} bridge=${this.bridge.isConnected()}`)

    let lastOpenedUrl = ''
    const clickCounts = new Map<string, number>()
    const sentTypes = new Set<string>()
    let singleSafeAction:
      | { tool: 'browser_open'; target: string }
      | { tool: 'open_app'; command: string }
      | { tool: 'atspi_list_windows' }
      | null = null
    let toolCallCount = 0

    // 1. Fast-path / local cache check (0 LLM tokens, < 1s).
    const fast = matchFastPath(instruction)
    if (fast) {
      logLine('fastpath', `MATCH=${fast.label} kind=${fast.kind}`)
      try {
        onEvent?.({ type: 'step', step: 0, tool: fast.label, summary: '0 tokens (local fast-path)' })
        if (fast.kind === 'browser_click_text') {
          const b = this.activeBrowser
          await b.autoScroll('stop').catch(() => {})
          const snap = await b.snapshot()
          const match = findBestClickMatch(snap.items, fast.query)
          if (!match) {
            logLine('fastpath', `CLICK_TEXT_MISS query="${fast.query}" -> falling back to Sarvam 105B`)
            onEvent?.({
              type: 'status',
              text: `↳ no single exact match for "${fast.query}" — asking Sarvam 105B...`
            })
          } else {
            const safety = checkClickAction(match.label, snap.url)
            if (safety.needsApproval) {
              const ok = onApproval
                ? await onApproval(safety.title ?? 'Approve clicking element?', `"${match.label}"\n(${safety.reason})`)
                : false
              if (!ok) {
                const msg = 'Cancelled clicking that element.'
                onEvent?.({ type: 'result', text: msg, steps: 1, calls: 0, tokens: 0 })
                return msg
              }
            }
            await b.click(match.id)
            logLine('fastpath', `CLICK_TEXT_HIT id=${match.id} score=${match.score} label="${match.label}"`)
            onEvent?.({
              type: 'status',
              text: `↳ browser_click [${match.id}]: "${match.label.slice(0, 60)}"`
            })
            const reply = `"${match.label.slice(0, 60)}" open kar diya.`
            onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
            return reply
          }
        }
        if (fast.kind === 'browser_open') {
          const b = this.activeBrowser
          const snap = await b.open(fast.target)
          const via = this.bridge.isConnected() ? 'bridge' : 'playwright'
          onEvent?.({ type: 'status', text: `↳ browser_open (${via}): OPENED ${snap.url}` })
          onEvent?.({ type: 'result', text: fast.reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return fast.reply
        }
        if (fast.kind === 'browser_scroll') {
          await this.activeBrowser.scroll(fast.direction)
          onEvent?.({ type: 'status', text: `↳ browser_scroll: ${fast.direction}` })
          onEvent?.({ type: 'result', text: fast.reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return fast.reply
        }
        if (fast.kind === 'browser_autoscroll') {
          const res = await this.activeBrowser.autoScroll(
            fast.mode,
            fast.speed ?? 2.5,
            fast.direction ?? 'down'
          )
          onEvent?.({
            type: 'status',
            text:
              fast.mode === 'stop'
                ? '↳ autoScroll: stopped'
                : `↳ autoScroll: running (speed=${res?.speed ?? fast.speed ?? 2.5} px/frame)`
          })
          onEvent?.({ type: 'result', text: fast.reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return fast.reply
        }
        if (fast.kind === 'browser_history') {
          const snap = await this.activeBrowser.history(fast.action)
          onEvent?.({ type: 'status', text: `↳ browser_history (${fast.action}): ${snap.url}` })
          onEvent?.({ type: 'result', text: fast.reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return fast.reply
        }
        if (fast.kind === 'browser_list_tabs') {
          const res = await this.activeBrowser.listTabs()
          const names = res.tabs.map((t) => `${t.id === res.active ? '* ' : ''}[${t.id}] ${t.title || t.url || '(untitled)'}`)
          const reply = names.length ? `Open tabs: ${names.join(' | ')}` : 'Koi open tab nahi mila.'
          onEvent?.({ type: 'status', text: `↳ browser_list_tabs: ${names.length} tab(s)` })
          onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return reply
        }
        if (fast.kind === 'youtube_skip_ad') {
          const skipJs = `(() => {
            if (!/(^|\\.)youtube\\.com$/i.test(location.hostname)) return { status: 'not_youtube' };
            const strict = Array.from(document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'));
            const scoped = Array.from(document.querySelectorAll('.ad-showing button[aria-label*="Skip" i], .video-ads button[aria-label*="Skip" i], .ytp-ad-player-overlay button[aria-label*="Skip" i]'));
            const btn = [...strict, ...scoped].find((el) => {
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.disabled;
            });
            if (btn) {
              btn.click();
              return { status: 'skipped' };
            }
            const adActive = Boolean(document.querySelector('.ad-showing, .ytp-ad-player-overlay, .ytp-ad-text'));
            return { status: adActive ? 'waiting' : 'none' };
          })()`

          let res: { status: 'skipped' | 'waiting' | 'none' | 'not_youtube' } | null = null
          let targetLabel = ''
          if (fast.allowBackgroundTab && this.bridge.isConnected()) {
            const list = await this.bridge.listTabs()
            const active = list.tabs.find((t) => t.id === list.active)
            const isYt = (u?: string): boolean => /(^|\.|\/\/)youtube\.com/i.test(u ?? '')
            const isYtWatch = (u?: string): boolean => /youtube\.com\/watch/i.test(u ?? '')
            const targetTab =
              (active && isYtWatch(active.url) ? active : null) ??
              list.tabs.find((t) => isYtWatch(t.url)) ??
              (active && isYt(active.url) ? active : null) ??
              list.tabs.find((t) => isYt(t.url))
            if (!targetTab) {
              const reply = 'Koi open YouTube tab nahi mila.'
              onEvent?.({ type: 'status', text: '↳ youtube_skip_ad: no YouTube tab open' })
              onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
              return reply
            }
            targetLabel = targetTab.id === list.active ? '' : ' (background tab)'
            res = await this.bridge.evalInPage(skipJs, targetTab.id)
          } else {
            res = await this.activeBrowser.evalInPage(skipJs)
          }

          if (res?.status === 'not_youtube') {
            if (fast.allowBackgroundTab) {
              const reply = 'YouTube tab reload karke dobara try karo (Doer Bridge reload zaroori hai).'
              onEvent?.({ type: 'status', text: '↳ youtube_skip_ad: tab eval hit non-YouTube page' })
              onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
              return reply
            }
            logLine('fastpath', 'SKIP_AD_NOT_YOUTUBE -> falling back to Sarvam 105B')
            onEvent?.({
              type: 'status',
              text: '↳ active tab is not YouTube — asking Sarvam 105B...'
            })
          } else {
            const reply =
              res?.status === 'skipped'
                ? `YouTube ad skip kar diya${targetLabel}.`
                : res?.status === 'waiting'
                  ? `Skip button abhi ready nahi hai${targetLabel}.`
                  : `Abhi koi skippable YouTube ad nahi chal raha${targetLabel}.`
            onEvent?.({ type: 'status', text: `↳ youtube_skip_ad: ${res?.status ?? 'none'}${targetLabel}` })
            onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
            return reply
          }
        }
        if (fast.kind === 'open_app') {
          if (!/^[a-zA-Z0-9._-]+$/.test(fast.command)) {
            throw new Error(`Blocked invalid cached app executable: "${fast.command}"`)
          }
          const child = spawn(fast.command, [], { detached: true, stdio: 'ignore', shell: false })
          child.unref()
          onEvent?.({ type: 'status', text: `↳ open_app: Launched "${fast.command}"` })
          onEvent?.({ type: 'result', text: fast.reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return fast.reply
        }
        if (fast.kind === 'atspi_list_windows') {
          const res = await this.atspi.listWindows()
          const names = res.apps
            .flatMap((a) => (a.windows.length ? a.windows : [a.app]))
            .filter(Boolean)
            .slice(0, 8)
          const reply = names.length ? `Open windows: ${names.join(', ')}.` : 'Koi open window nahi mili.'
          onEvent?.({ type: 'status', text: `↳ atspi_list_windows: ${names.length} found` })
          onEvent?.({ type: 'result', text: reply, steps: 1, calls: 0, tokens: 0, lang: 'hi-IN' })
          return reply
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logLine('fastpath', `ERROR=${msg}`)
        onEvent?.({ type: 'status', text: `↳ fast-path fell back to AI: ${msg}` })
      }
    }

    // 2. Freeze auto-scroll & attach current active browser tab context locally (0 extra API calls).
    let initialContext = ''
    if (this.bridge.isConnected()) {
      await this.bridge.autoScroll('stop').catch(() => {})
      try {
        const snap = await this.bridge.snapshot()
        const isDiscord = snap.url.toLowerCase().includes('discord.com')
        if (isDiscord) {
          // On Discord, skip dumping 80 noisy DOM IDs so the fast non-reasoning model reliably
          // calls our deterministic, approval-gated discord_* skills instead of clicking wrong servers.
          initialContext = `[Current active browser tab: "${snap.title}" — ${snap.url}]\n(Use run_skill for Discord: discord_open_channel, discord_send_channel, discord_open_dm, discord_send_dm, or discord_read_latest. Do NOT guess raw element IDs on Discord.)\n\n`
          logLine('context', `DISCORD_SLIM url=${snap.url}`)
        } else {
          const formatted = this.bridge.formatSnapshot(snap).slice(0, MAX_OUTPUT_CHARS)
          initialContext = `[Current active browser tab]\n${formatted}\n\n`
          logLine('context', `ATTACHED url=${snap.url} items=${snap.items.length} top=${snap.items.slice(0, 5).join(' | ')}`)
        }
      } catch (err) {
        logLine('context', `SKIPPED ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    const historyContext = this.formatRecentHistory()
    const messages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(resolvedLang) },
      { role: 'user', content: `${historyContext}${initialContext}User command: ${instruction}` }
    ]

    // 3. Sarvam 105B tool-calling loop.
    try {
      for (let step = 1; step <= MAX_STEPS; step++) {
        if (ac.signal.aborted) return 'Stopped.'

        onEvent?.({ type: 'status', text: `Thinking (step ${step}/${MAX_STEPS})...` })
        const pruned = pruneOldSnapshots(messages)
        const { message, finishReason } = await this.sarvam.chatCompletions(pruned, TOOLS, ac.signal)
        messages.push(message)

        const toolCalls = message.tool_calls
        if (!toolCalls || toolCalls.length === 0) {
          const rawContent = (message.content ?? '').trim()
          const runCalls = this.sarvam.sessionCalls - startCalls
          const runTokens = this.sarvam.sessionTokens - startTokens
          if (!rawContent) {
            logLine('run', `EMPTY_REPLY steps=${step} calls=${runCalls} tokens=${runTokens} finish=${finishReason ?? ''}`)
            const errMsg =
              finishReason === 'length'
                ? 'Model stopped before replying (output token limit hit). Please try again.'
                : 'Model returned an empty reply without taking any action. Please rephrase or try again.'
            onEvent?.({ type: 'error', text: errMsg })
            return errMsg
          }
          logLine('run', `DONE_DIRECT steps=${step} calls=${runCalls} tokens=${runTokens} finish=${finishReason ?? ''}`)
          this.rememberTurn(instruction, rawContent)
          onEvent?.({
            type: 'result',
            text: rawContent,
            steps: step,
            calls: runCalls,
            tokens: runTokens
          })
          return rawContent
        }

        for (const call of toolCalls) {
          if (ac.signal.aborted) return 'Stopped.'

          const name = call.function.name
          let args: unknown = {}
          try {
            args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
          } catch {
            args = {}
          }

          if (name === 'finish') {
            const parsed = FinishSchema.safeParse(args)
            const msg = parsed.success ? parsed.data.message : String(message.content ?? 'Done.')
            const runCalls = this.sarvam.sessionCalls - startCalls
            const runTokens = this.sarvam.sessionTokens - startTokens
            logLine('run', `DONE steps=${step} calls=${runCalls} tokens=${runTokens}`)
            this.rememberTurn(instruction, msg)
            if (toolCallCount === 1 && singleSafeAction) {
              rememberFastPath(instruction, { ...singleSafeAction, reply: msg })
            }
            onEvent?.({ type: 'result', text: msg, steps: step, calls: runCalls, tokens: runTokens })
            return msg
          }

          toolCallCount++
          if (toolCallCount === 1) {
            if (name === 'browser_open') {
              const p = BrowserOpenSchema.safeParse(args)
              if (p.success) singleSafeAction = { tool: 'browser_open', target: p.data.target }
            } else if (name === 'open_app') {
              const p = CommandSchema.safeParse(args)
              if (p.success) {
                const norm = p.data.command.toLowerCase().trim()
                if (!BLOCKED_BROWSER_APPS.has(norm) && !checkShellCommand(norm).needsApproval) {
                  singleSafeAction = { tool: 'open_app', command: APP_ALIASES[norm] ?? norm }
                }
              }
            } else if (name === 'atspi_list_windows') {
              singleSafeAction = { tool: 'atspi_list_windows' }
            }
          } else {
            singleSafeAction = null
          }

          onEvent?.({ type: 'step', step, tool: name, summary: JSON.stringify(args).slice(0, 120) })

          if (name === 'browser_type') {
            const p = BrowserTypeSchema.safeParse(args)
            if (p.success && p.data.press_enter) {
              const typeKey = `${p.data.element_id}:${p.data.text.trim().toLowerCase()}`
              if (sentTypes.has(typeKey)) {
                const msg = `ALREADY_SENT: You already typed "${p.data.text}" and pressed Enter in [${p.data.element_id}]. Do NOT send it again — call finish now.`
                logLine('guard', msg)
                onEvent?.({ type: 'status', text: `↳ guard: prevented duplicate send "${p.data.text}"` })
                messages.push({ role: 'tool', tool_call_id: call.id, name, content: msg })
                continue
              }
              sentTypes.add(typeKey)
            }
          }

          if (name === 'browser_click') {
            const p = ElementIdSchema.safeParse(args)
            if (p.success) {
              const key = `${p.data.element_id}:${lastOpenedUrl}`
              const count = (clickCounts.get(key) ?? 0) + 1
              clickCounts.set(key, count)
              if (count >= 3) {
                const msg = `ALREADY_CLICKED: Element [${p.data.element_id}] was already clicked ${count - 1} times with no change. Try a different element or call finish honestly.`
                logLine('guard', msg)
                onEvent?.({ type: 'status', text: `↳ guard: prevented repeat click [${p.data.element_id}]` })
                messages.push({ role: 'tool', tool_call_id: call.id, name, content: msg })
                continue
              }
            }
          }

          let output: string
          try {
            output = await executeTool(name, args, {
              activeBrowser: this.activeBrowser,
              atspi: this.atspi,
              onApproval,
              getLastUrl: () => lastOpenedUrl,
              setLastUrl: (u) => {
                lastOpenedUrl = u
              }
            })
          } catch (err) {
            output = `ERROR: ${err instanceof Error ? err.message : String(err)}`
          }

          const firstLine = output.split('\n')[0]?.slice(0, 140) ?? ''
          console.log(`[doer step ${step}] ${name} -> ${firstLine}`)
          logLine('tool', `step=${step} name=${name} args=${JSON.stringify(args)} -> ${firstLine}`)
          onEvent?.({ type: 'status', text: `↳ ${name}: ${firstLine}` })

          // Stop immediately if the user denied an approval popup or a skill hit an ambiguous target / login screen.
          if (
            (name === 'run_skill' &&
              (output.startsWith('SKILL FAILED: Cancelled') ||
                output.startsWith('SKILL FAILED: Ambiguous server') ||
                output.startsWith('SKILL FAILED: Login required'))) ||
            output.startsWith('CANCELLED: User denied')
          ) {
            const msg = output.split('\n')[0].replace(/^(?:SKILL FAILED|CANCELLED):\s*/, '')
            logLine('run', `STOPPED steps=${step} calls=${this.sarvam.sessionCalls - startCalls} tokens=${this.sarvam.sessionTokens - startTokens}`)
            this.rememberTurn(instruction, msg)
            onEvent?.({
              type: 'result',
              text: msg,
              steps: step,
              calls: this.sarvam.sessionCalls - startCalls,
              tokens: this.sarvam.sessionTokens - startTokens
            })
            return msg
          }

          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name,
            content: output.slice(0, MAX_OUTPUT_CHARS)
          })
        }
      }

      const limitMsg = `Reached the ${MAX_STEPS}-step safety limit before finishing.`
      logLine('run', `LIMIT calls=${this.sarvam.sessionCalls - startCalls} tokens=${this.sarvam.sessionTokens - startTokens}`)
      onEvent?.({ type: 'error', text: limitMsg })
      return limitMsg
    } catch (err) {
      if (ac.signal.aborted) {
        onEvent?.({ type: 'status', text: 'Stopped.' })
        return 'Stopped.'
      }
      const msg = err instanceof Error ? err.message : String(err)
      logLine('run', `ERROR=${msg}`)
      onEvent?.({ type: 'error', text: msg })
      return `Error: ${msg}`
    } finally {
      if (this.abortController === ac) this.abortController = null
    }
  }
}
