import { z } from 'zod'
import type { BrowserDriver } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import {
  cleanDiscordServerLabel,
  ensureSiteTab,
  findChatTextboxId,
  findElementIdByText,
  listDiscordTreeLabels,
  waitForMatch,
  type ElementMatch,
  type SkillContext,
  type SkillDefinition
} from './helpers'

async function confirmFuzzyMatch(
  kind: string,
  requested: string,
  match: ElementMatch,
  ctx: SkillContext
): Promise<boolean> {
  if (match.exact) return true
  const cleanLabel = match.role === 'treeitem' ? cleanDiscordServerLabel(match.label) : match.label
  logLine('skill', `FUZZY_CONFIRM kind=${kind} requested="${requested}" suggested="${cleanLabel}" score=${match.score}`)
  if (!ctx.onApproval) return false
  return await ctx.onApproval(
    `Did you mean this ${kind}?`,
    `Requested: "${requested}"\nNearest match: "${cleanLabel}"\nApprove to continue, Deny to cancel.`
  )
}

const DISCORD_DM_URL = 'https://discord.com/channels/@me'

const AMBIGUOUS_SERVER_RE =
  /^(?:the\s+)?(?:server|discord|general|general[\s-]chat|channel|chat|us|this|that|it|there|here|same|my\s+server|a\s+server)$/i

async function checkAmbiguousServer(server: string, ctx: SkillContext): Promise<string | null> {
  const cleaned = server.trim()
  if (cleaned.length >= 3 && !AMBIGUOUS_SERVER_RE.test(cleaned)) return null
  let visible = ''
  try {
    const snap = await ctx.browser.snapshot()
    const servers = listDiscordTreeLabels(snap.items)
    if (servers.length) visible = ` Available servers: ${servers.slice(0, 8).join(', ')}.`
  } catch {
    // Non-fatal: still stop and ask.
  }
  logLine('skill', `AMBIGUOUS_SERVER requested="${cleaned}"`)
  return `Ambiguous server — please tell me which Discord server you meant.${visible}`
}

const DISCORD_NAV_IGNORE =
  /^(friends|message requests|nitro|shop|quests|direct messages|create dm|find or start a conversation|all|online|pending|blocked|add friend|clear all|view other requests|home|inbox|help|discover|add a server|download apps|unread|mute|deafen|user settings|active now|snooze|skip|hide|close|remove|accept|ignore)/i

async function ensureDiscordDMs(browser: BrowserDriver): Promise<void> {
  await ensureSiteTab(browser, 'discord.com', DISCORD_DM_URL)
  const list = await browser.listTabs()
  const active = list.tabs.find((t) => t.id === list.active)
  const url = (active?.url ?? '').toLowerCase()
  if (!url.includes('/channels/@me')) {
    await browser.open(DISCORD_DM_URL)
  }
}

function listRecentDmLinks(items: string[]): Array<{ id: number; label: string }> {
  const afterHeader: Array<{ id: number; label: string }> = []
  const fallbackLinks: Array<{ id: number; label: string }> = []
  let seenDMsHeader = false
  for (const line of items) {
    const m = line.match(/^\[(\d+)\]\s+(\S+)\s+"([^"]+)"/)
    if (!m) continue
    const id = Number(m[1])
    const role = m[2].toLowerCase()
    const label = m[3].trim()
    if (/^quests\b/i.test(label) || /^create dm\b/i.test(label) || /^direct messages\b/i.test(label)) {
      seenDMsHeader = true
      continue
    }
    if (role !== 'link' && role !== 'listitem') continue
    if (DISCORD_NAV_IGNORE.test(label)) continue
    if (label.length < 2 || /^\d+$/.test(label)) continue
    fallbackLinks.push({ id, label })
    if (seenDMsHeader) afterHeader.push({ id, label })
  }
  return afterHeader.length > 0 ? afterHeader : fallbackLinks
}

function findTextChannel(items: string[], channel: string): ElementMatch | null {
  // Only match actual Discord text/forum/announcement channel links — never categories or server treeitems.
  const channelOnly = items.filter((line) => {
    const low = line.toLowerCase()
    return (
      /\s+link\s+/.test(low) &&
      !low.includes('(category)') &&
      !low.includes('(voice channel)') &&
      !low.includes('treeitem')
    )
  })
  return findElementIdByText(channelOnly, channel, 'link', true)
}

const READ_CHAT_MESSAGES_JS = `(() => {
  const container =
    document.querySelector('ol[data-list-id="chat-messages"]') ||
    document.querySelector('[data-list-id="chat-messages"]') ||
    document.querySelector('[role="log"]');
  if (!container) return '';
  const items = Array.from(container.querySelectorAll('li[id^="chat-messages-"], li'));
  const lines = [];
  for (const el of items) {
    const t = (el.innerText || '').replace(/\\r/g, '').replace(/\\n{3,}/g, '\\n\\n').trim();
    if (!t || t.length < 2) continue;
    lines.push(t);
  }
  const recent = lines.slice(-15);
  return recent.join('\\n---\\n');
})()`

async function readDiscordMessages(browser: BrowserDriver, maxChars = 1600): Promise<string> {
  try {
    const scoped = await browser.evalInPage<string>(READ_CHAT_MESSAGES_JS)
    const cleaned = (scoped ?? '').trim()
    if (cleaned) return cleaned.slice(-maxChars).trim()
  } catch {
    // Fall back to readText below (e.g. mocks or unexpected DOM).
  }
  const text = await browser.readText()
  return text.slice(-Math.min(maxChars, 1400)).trim()
}

export const discordSkills: Record<string, SkillDefinition> = {
  discord_send_dm: {
    name: 'discord_send_dm',
    description: 'Open a Discord DM by person name and send one message (asks approval). Args: { person, message }.',
    argsSchema: z.object({
      person: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(2000)
    }),
    run: async (args, ctx) => {
      const person = String(args.person ?? '').trim()
      const message = String(args.message ?? '').trim()
      if (!person || !message) {
        return { ok: false, message: 'discord_send_dm requires both "person" and "message".' }
      }

      const approved = ctx.onApproval
        ? await ctx.onApproval('Send Discord DM?', `To: ${person}\nMessage: "${message}"`)
        : false
      if (!approved) {
        return { ok: false, message: `Cancelled sending Discord message to ${person}.` }
      }

      await ensureDiscordDMs(ctx.browser)

      const first = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.includes('/login')) return { kind: 'login' as const }
          const box = findChatTextboxId(items)
          if (box && box.label.toLowerCase().includes(person.toLowerCase())) {
            return { kind: 'in_chat' as const, box }
          }
          // Prefer DM links strictly so we don't click the search bar or unrelated buttons.
          const dm =
            findElementIdByText(items, person, 'link', true) ??
            findElementIdByText(items, person, 'listitem', true)
          if (dm) return { kind: 'dm' as const, dm }
          return null
        },
        10000,
        700
      )

      if (!first.match) {
        return { ok: false, message: `Could not find a Discord DM link for "${person}".` }
      }
      if (first.match.kind === 'login') {
        return { ok: false, message: 'Discord is not logged in. Please sign in first.' }
      }

      let resolvedPerson = person
      let box = first.match.kind === 'in_chat' ? first.match.box : null
      if (!box && first.match.kind === 'dm') {
        const okMatch = await confirmFuzzyMatch('DM', person, first.match.dm, ctx)
        if (!okMatch) {
          return { ok: false, message: `Cancelled — did not open "${first.match.dm.label}".` }
        }
        resolvedPerson = first.match.dm.label
        await ctx.browser.click(first.match.dm.id)
        const second = await waitForMatch(ctx.browser, (items) => findChatTextboxId(items), 5000, 500)
        box = second.match
      }

      if (!box) {
        return { ok: false, message: `Opened "${resolvedPerson}", but could not locate the Discord message box.` }
      }

      await ctx.browser.type(box.id, message, true)
      logLine('skill', `discord_send_dm SENT to="${resolvedPerson}" box="${box.label}"`)
      return { ok: true, message: `Sent "${message}" to ${resolvedPerson} on Discord.` }
    }
  },

  discord_send_channel: {
    name: 'discord_send_channel',
    description: 'Send one message to a Discord server channel (asks approval). Default channel to "general" if user omits it. Args: { server, channel, message }.',
    argsSchema: z.object({
      server: z.string().trim().min(1).max(120),
      channel: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(2000)
    }),
    run: async (args, ctx) => {
      const server = String(args.server ?? '').trim()
      const channel = String(args.channel ?? '').replace(/^#/, '').trim()
      const message = String(args.message ?? '').trim()
      if (!server || !channel || !message) {
        return { ok: false, message: 'discord_send_channel requires "server", "channel", and "message".' }
      }
      const ambiguous = await checkAmbiguousServer(server, ctx)
      if (ambiguous) return { ok: false, message: ambiguous }

      await ensureSiteTab(ctx.browser, 'discord.com', 'https://discord.com/channels/@me')

      // 1. Always resolve the requested server icon first — never assume an already-open
      //    "#general" chat box belongs to the requested server.
      const serverStep = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.includes('/login')) return { kind: 'login' as const }
          const srv =
            findElementIdByText(items, server, 'treeitem', true) ??
            findElementIdByText(items, server, 'link', true) ??
            findElementIdByText(items, server)
          if (srv) return { kind: 'server' as const, srv }
          return null
        },
        10000,
        700
      )

      if (!serverStep.match) {
        const servers = listDiscordTreeLabels(serverStep.snap.items)
        logLine('skill', `discord_send_channel SERVER_NOT_FOUND server="${server}" visible=[${servers.join(', ')}]`)
        return {
          ok: false,
          message: `Could not find Discord server "${server}". Visible Discord servers: ${servers.join(', ') || '(none)'}. Only retry if one clearly matches a spelling mistake for "${server}"; otherwise ask the user.`
        }
      }
      if (serverStep.match.kind === 'login') {
        return { ok: false, message: 'Discord is not logged in. Please sign in first.' }
      }

      let resolvedServer = server
      let resolvedChannel = `#${channel}`
      let box: { id: number; label: string } | null = null
      if (serverStep.match.kind === 'server') {
        const okServer = await confirmFuzzyMatch('server', server, serverStep.match.srv, ctx)
        if (!okServer) {
          return {
            ok: false,
            message: `Cancelled — user rejected suggested server "${cleanDiscordServerLabel(serverStep.match.srv.label)}".`
          }
        }
        resolvedServer = cleanDiscordServerLabel(serverStep.match.srv.label)
        logLine('skill', `discord_send_channel CLICK_SERVER id=${serverStep.match.srv.id} label="${resolvedServer}"`)
        await ctx.browser.click(serverStep.match.srv.id)
        // 2. Wait for the channel list and click the target channel.
        const chanStep = await waitForMatch(
          ctx.browser,
          (items) => findTextChannel(items, channel),
          6000,
          600
        )
        if (!chanStep.match) {
          const sample = chanStep.snap.items
            .filter((l) => l.includes(' link '))
            .map((l) => l.match(/"([^"]+)"/)?.[1] ?? '')
            .filter(Boolean)
            .slice(0, 15)
          logLine('skill', `discord_send_channel CHANNEL_NOT_FOUND channel="${channel}" links=[${sample.join(', ')}]`)
          return {
            ok: false,
            message: `Opened "${resolvedServer}", but could not find channel "#${channel}". Visible channels/links: ${sample.join(', ') || '(none)'}.`
          }
        }
        const okChan = await confirmFuzzyMatch('channel', channel, chanStep.match, ctx)
        if (!okChan) {
          return { ok: false, message: `Cancelled — user rejected suggested channel "${chanStep.match.label}".` }
        }
        resolvedChannel = chanStep.match.label
        logLine('skill', `discord_send_channel CLICK_CHANNEL id=${chanStep.match.id} label="${resolvedChannel}"`)
        await ctx.browser.click(chanStep.match.id)
        const boxStep = await waitForMatch(ctx.browser, (items) => findChatTextboxId(items), 5000, 500)
        box = boxStep.match
      }

      if (!box) {
        return {
          ok: false,
          message: `Opened "${resolvedChannel}" in "${resolvedServer}", but it has no message box (likely read-only). Stop and ask the user which writable channel to use (e.g. general-chat) — do NOT retry this channel.`
        }
      }

      const sendOk = ctx.onApproval
        ? await ctx.onApproval(
            'Send Discord channel message?',
            `Server: ${resolvedServer}\nChannel: ${resolvedChannel}\nMessage: "${message}"`
          )
        : false
      if (!sendOk) {
        return { ok: false, message: `Cancelled sending message to ${resolvedChannel} in ${resolvedServer}.` }
      }

      await ctx.browser.type(box.id, message, true)
      logLine('skill', `discord_send_channel SENT server="${resolvedServer}" channel="${resolvedChannel}"`)
      return { ok: true, message: `Sent "${message}" to ${resolvedChannel} in ${resolvedServer}.` }
    }
  },

  discord_open_dm: {
    name: 'discord_open_dm',
    description: 'Open a Discord DM conversation by person name (does not send). Args: { person }.',
    argsSchema: z.object({
      person: z.string().trim().min(1).max(120)
    }),
    run: async (args, ctx) => {
      const person = String(args.person ?? '').trim()
      if (!person) return { ok: false, message: 'discord_open_dm requires "person".' }

      await ensureDiscordDMs(ctx.browser)
      const res = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.includes('/login')) return { kind: 'login' as const }
          const box = findChatTextboxId(items)
          if (box && box.label.toLowerCase().includes(person.toLowerCase())) {
            return { kind: 'already' as const }
          }
          const dm =
            findElementIdByText(items, person, 'link', true) ??
            findElementIdByText(items, person, 'listitem', true)
          if (dm) return { kind: 'dm' as const, dm }
          return null
        },
        10000,
        700
      )
      if (!res.match) return { ok: false, message: `Could not find Discord DM "${person}".` }
      if (res.match.kind === 'login') return { ok: false, message: 'Discord is not logged in.' }
      if (res.match.kind === 'dm') {
        await ctx.browser.click(res.match.dm.id)
        logLine('skill', `discord_open_dm OPENED="${res.match.dm.label}"`)
      }
      return { ok: true, message: `Opened Discord DM with ${person}.` }
    }
  },

  discord_open_channel: {
    name: 'discord_open_channel',
    description: 'Open a Discord server channel (does not send). Args: { server, channel }.',
    argsSchema: z.object({
      server: z.string().trim().min(1).max(120),
      channel: z.string().trim().min(1).max(120)
    }),
    run: async (args, ctx) => {
      const server = String(args.server ?? '').trim()
      const channel = String(args.channel ?? '').replace(/^#/, '').trim()
      if (!server || !channel) {
        return { ok: false, message: 'discord_open_channel requires "server" and "channel".' }
      }
      const ambiguous = await checkAmbiguousServer(server, ctx)
      if (ambiguous) return { ok: false, message: ambiguous }

      await ensureSiteTab(ctx.browser, 'discord.com', 'https://discord.com/channels/@me')
      const serverStep = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.includes('/login')) return { kind: 'login' as const }
          const srv =
            findElementIdByText(items, server, 'treeitem', true) ??
            findElementIdByText(items, server, 'link', true) ??
            findElementIdByText(items, server)
          if (srv) return { kind: 'server' as const, srv }
          return null
        },
        10000,
        700
      )
      if (!serverStep.match) {
        const servers = listDiscordTreeLabels(serverStep.snap.items)
        logLine('skill', `discord_open_channel SERVER_NOT_FOUND server="${server}" visible=[${servers.join(', ')}]`)
        return {
          ok: false,
          message: `Could not find Discord server "${server}". Visible Discord servers: ${servers.join(', ') || '(none)'}. Only retry if one clearly matches a spelling mistake for "${server}"; otherwise ask the user.`
        }
      }
      if (serverStep.match.kind === 'login') return { ok: false, message: 'Discord is not logged in.' }

      const okServer = await confirmFuzzyMatch('server', server, serverStep.match.srv, ctx)
      if (!okServer) {
        return {
          ok: false,
          message: `Cancelled — user rejected suggested server "${cleanDiscordServerLabel(serverStep.match.srv.label)}".`
        }
      }
      const resolvedServer = cleanDiscordServerLabel(serverStep.match.srv.label)
      logLine('skill', `discord_open_channel CLICK_SERVER id=${serverStep.match.srv.id} label="${resolvedServer}"`)
      await ctx.browser.click(serverStep.match.srv.id)
      const chanStep = await waitForMatch(
        ctx.browser,
        (items) => findTextChannel(items, channel),
        6000,
        600
      )
      if (!chanStep.match) {
        const sample = chanStep.snap.items
          .filter((l) => l.includes(' link '))
          .map((l) => l.match(/"([^"]+)"/)?.[1] ?? '')
          .filter(Boolean)
          .slice(0, 15)
        logLine('skill', `discord_open_channel CHANNEL_NOT_FOUND channel="${channel}" links=[${sample.join(', ')}]`)
        return {
          ok: false,
          message: `Opened "${resolvedServer}", but could not find channel "#${channel}". Visible channels/links: ${sample.join(', ') || '(none)'}.`
        }
      }
      const okChan = await confirmFuzzyMatch('channel', channel, chanStep.match, ctx)
      if (!okChan) {
        return { ok: false, message: `Cancelled — user rejected suggested channel "${chanStep.match.label}".` }
      }
      logLine('skill', `discord_open_channel CLICK_CHANNEL id=${chanStep.match.id} label="${chanStep.match.label}"`)
      await ctx.browser.click(chanStep.match.id)
      logLine('skill', `discord_open_channel OPENED server="${resolvedServer}" channel="${chanStep.match.label}"`)
      return { ok: true, message: `Opened ${chanStep.match.label} in ${resolvedServer}.` }
    }
  },

  discord_read_latest: {
    name: 'discord_read_latest',
    description: 'Read latest visible Discord messages in a server channel, a DM, or the currently open chat. Args: { server?, channel?, person? }.',
    argsSchema: z.object({
      server: z.string().trim().max(120).optional(),
      channel: z.string().trim().max(120).optional(),
      person: z.string().trim().max(120).optional()
    }),
    run: async (args, ctx) => {
      const server = String(args.server ?? '').trim()
      const channel = String(args.channel ?? '').replace(/^#/, '').trim()
      const person = String(args.person ?? '').trim()

      // 1. Server channel requested: open that server/channel and read its messages (never jump to DMs!).
      if (server || channel) {
        if (server) {
          const ambiguous = await checkAmbiguousServer(server, ctx)
          if (ambiguous) return { ok: false, message: ambiguous }
          await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
          const serverStep = await waitForMatch(
            ctx.browser,
            (items, url) => {
              if (url.includes('/login')) return { kind: 'login' as const }
              const srv =
                findElementIdByText(items, server, 'treeitem', true) ??
                findElementIdByText(items, server, 'link', true) ??
                findElementIdByText(items, server)
              if (srv) return { kind: 'server' as const, srv }
              return null
            },
            10000,
            700
          )
          if (!serverStep.match) {
            const servers = listDiscordTreeLabels(serverStep.snap.items)
            return {
              ok: false,
              message: `Could not find Discord server "${server}". Visible Discord servers: ${servers.join(', ') || '(none)'}.`
            }
          }
          if (serverStep.match.kind === 'login') return { ok: false, message: 'Discord is not logged in.' }
          const okServer = await confirmFuzzyMatch('server', server, serverStep.match.srv, ctx)
          if (!okServer) return { ok: false, message: 'Cancelled by user.' }
          await ctx.browser.click(serverStep.match.srv.id)
        }

        const targetChannel = channel || 'general'
        const chanStep = await waitForMatch(
          ctx.browser,
          (items) => findTextChannel(items, targetChannel),
          6000,
          600
        )
        if (!chanStep.match) {
          return { ok: false, message: `Could not find channel "#${targetChannel}" in "${server || 'current server'}".` }
        }
        await ctx.browser.click(chanStep.match.id)
        await new Promise((r) => setTimeout(r, 900))
        const tail = await readDiscordMessages(ctx.browser, 1600)
        logLine('skill', `discord_read_latest CHANNEL server="${server}" channel="${chanStep.match.label}" chars=${tail.length}`)
        return tail
          ? { ok: true, message: `Latest messages in ${chanStep.match.label} (${server || 'current server'}):\n${tail}` }
          : { ok: false, message: `Opened ${chanStep.match.label}, but no visible messages found.` }
      }

      // 2. Specific person DM requested.
      if (person) {
        await ensureDiscordDMs(ctx.browser)
        const dmStep = await waitForMatch(
          ctx.browser,
          (items, url) => {
            if (url.includes('/login')) return { kind: 'login' as const }
            const box = findChatTextboxId(items)
            if (box && box.label.toLowerCase().includes(person.toLowerCase())) {
              return { kind: 'already' as const }
            }
            const dm =
              findElementIdByText(items, person, 'link', true) ??
              findElementIdByText(items, person, 'listitem', true)
            if (dm) return { kind: 'dm' as const, dm }
            return null
          },
          10000,
          700
        )
        if (!dmStep.match) return { ok: false, message: `Could not find Discord DM "${person}".` }
        if (dmStep.match.kind === 'login') return { ok: false, message: 'Discord is not logged in.' }
        if (dmStep.match.kind === 'dm') {
          await ctx.browser.click(dmStep.match.dm.id)
          await new Promise((r) => setTimeout(r, 800))
        }
        const tail = await readDiscordMessages(ctx.browser, 1400)
        logLine('skill', `discord_read_latest person="${person}" chars=${tail.length}`)
        return tail
          ? { ok: true, message: `Latest messages with ${person}:\n${tail}` }
          : { ok: false, message: `Opened ${person}'s DM, but no visible messages found.` }
      }

      // 3. No args given: if already inside a Discord server channel, read THAT channel directly!
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
      const list = await ctx.browser.listTabs()
      const activeUrl = (list.tabs.find((t) => t.id === list.active)?.url ?? '').toLowerCase()
      const activeTitle = list.tabs.find((t) => t.id === list.active)?.title ?? 'Discord'
      if (activeUrl.includes('/channels/') && !activeUrl.includes('/channels/@me')) {
        const tail = await readDiscordMessages(ctx.browser, 1600)
        logLine('skill', `discord_read_latest CURRENT_CHANNEL title="${activeTitle}" chars=${tail.length}`)
        return tail
          ? { ok: true, message: `Latest messages in ${activeTitle}:\n${tail}` }
          : { ok: false, message: `No visible messages found in ${activeTitle}.` }
      }

      // 4. Otherwise read the most recent DM on /channels/@me.
      await ensureDiscordDMs(ctx.browser)
      const listStep = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.includes('/login')) return { kind: 'login' as const, dms: [] as Array<{ id: number; label: string }> }
          const dms = listRecentDmLinks(items)
          return dms.length > 0 ? { kind: 'dms' as const, dms } : null
        },
        10000,
        700
      )

      if (!listStep.match) {
        logLine('skill', `discord_read_latest NO_DMS items=${listStep.snap.items.slice(0, 10).join(' | ')}`)
        return { ok: false, message: 'Opened Discord DMs (@me), but could not find any DM links on screen.' }
      }
      if (listStep.match.kind === 'login') {
        return { ok: false, message: 'Discord is not logged in.' }
      }

      const dms = listStep.match.dms
      const top = dms[0]
      const recentNames = dms.slice(0, 5).map((d) => d.label).join(', ')
      await ctx.browser.click(top.id)
      await new Promise((r) => setTimeout(r, 900))
      const tail = await readDiscordMessages(ctx.browser, 1200)
      logLine('skill', `discord_read_latest top="${top.label}" recent="${recentNames}" chars=${tail.length}`)
      return {
        ok: true,
        message: `Top recent DMs on Discord: ${recentNames}.\n\nMost recent DM is "${top.label}". Latest visible text:\n${tail}`
      }
    }
  }
}
