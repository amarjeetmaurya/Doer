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
    const links = Array.from(el.querySelectorAll('a[href^="http"]'))
      .map((a) => a.getAttribute('href') || '')
      .filter((u) => u && !/(?:cdn\\.discordapp\\.com|media\\.discordapp\\.net|discord\\.com\\/channels|tenor\\.com\\/view)/i.test(u));
    const uniqueLinks = Array.from(new Set(links));
    const linkPart = uniqueLinks.length > 0 ? '\\nLinks: ' + uniqueLinks.join(' , ') : '';
    lines.push(t + linkPart);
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

async function waitForDiscordChannelLoad(
  browser: BrowserDriver,
  prevUrl: string,
  expectedChannel: string,
  timeoutMs = 2500
): Promise<string> {
  const needle = expectedChannel.toLowerCase().replace(/[^a-z0-9]/g, '')
  const deadline = Date.now() + timeoutMs
  let lastTitle = ''
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300))
    try {
      const info = await browser.evalInPage<{ url: string; title: string }>(
        '({ url: location.href || "", title: document.title || "" })'
      )
      lastTitle = info?.title ?? ''
      const urlChanged = Boolean(info?.url && info.url !== prevUrl)
      const normTitle = lastTitle.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (urlChanged || (needle.length >= 3 && normTitle.includes(needle))) {
        await new Promise((r) => setTimeout(r, 450))
        return lastTitle
      }
    } catch {
      break
    }
  }
  return lastTitle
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
    description: 'Open a Discord DM conversation by person name (does not send). If the user is visible in the current server channel, right-clicks their name and chooses Message. Args: { person }.',
    argsSchema: z.object({
      person: z.string().trim().min(1).max(120)
    }),
    run: async (args, ctx) => {
      const person = String(args.person ?? '').trim()
      if (!person) return { ok: false, message: 'discord_open_dm requires "person".' }

      // 1. If we're on a Discord server channel and the highlighted username is visible,
      //    right-click it and click "Message" to jump straight to their DM (before leaving the channel).
      if (ctx.browser.rightClick) {
        await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
        const taggedUser = await ctx.browser
          .evalInPage<boolean>(`(() => {
            const q = ${JSON.stringify(person.toLowerCase())};
            const candidates = Array.from(document.querySelectorAll('span[role="button"], span[class*="username"], a[role="button"], h3 span'));
            const hit = [...candidates].reverse().find(el => {
              const t = (el.innerText || '').trim().toLowerCase();
              return t === q || (t.includes(q) && t.length <= q.length + 12);
            });
            if (!hit) return false;
            hit.scrollIntoView({ block: 'center' });
            hit.setAttribute('data-doer-id', '999988');
            return true;
          })()`)
          .catch(() => false)

        if (taggedUser) {
          await ctx.browser.rightClick(999988)
          let clickedMsg = false
          const deadline = Date.now() + 2000
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 250))
            clickedMsg = await ctx.browser
              .evalInPage<boolean>(`(() => {
                const items = Array.from(document.querySelectorAll('[role="menuitem"]'));
                const msg = items.find(el => /^message$/i.test((el.innerText || '').trim()) || el.id === 'user-context-message');
                if (!msg) return false;
                msg.click();
                return true;
              })()`)
              .catch(() => false)
            if (clickedMsg) break
          }
          if (clickedMsg) {
            await new Promise((r) => setTimeout(r, 800))
            logLine('skill', `discord_open_dm VIA_CONTEXT_MENU person="${person}"`)
            return { ok: true, message: `Opened Discord DM with ${person}.` }
          }
        }
      }

      // 2. Otherwise switch to @me and look in the existing DM list.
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
      if (!res.match) {
        return {
          ok: false,
          message: `Could not find Discord DM "${person}". Do NOT click a different person or send messages via browser_type — stop and tell the user.`
        }
      }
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
    description: 'Open a Discord server channel (does not send). Omit server only when switching inside the currently open server. Args: { channel, server? }.',
    argsSchema: z.object({
      server: z.string().trim().max(120).optional(),
      channel: z.string().trim().min(1).max(120)
    }),
    run: async (args, ctx) => {
      const server = String(args.server ?? '').trim()
      const channel = String(args.channel ?? '').replace(/^#/, '').trim()
      if (!channel) {
        return { ok: false, message: 'discord_open_channel requires "channel".' }
      }
      let resolvedServer = server || 'current server'
      if (server) {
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
        resolvedServer = cleanDiscordServerLabel(serverStep.match.srv.label)
        logLine('skill', `discord_open_channel CLICK_SERVER id=${serverStep.match.srv.id} label="${resolvedServer}"`)
        await ctx.browser.click(serverStep.match.srv.id)
      } else {
        await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
      }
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

  discord_list_channels: {
    name: 'discord_list_channels',
    description: 'List and count all visible channels in the currently open Discord server. Args: {}.',
    argsSchema: z.object({}),
    run: async (_args, ctx) => {
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
      const channels = await ctx.browser
        .evalInPage<string[]>(`(() => {
          const links = Array.from(document.querySelectorAll('a[href*="/channels/"]'));
          const names = [];
          const seen = new Set();
          for (const a of links) {
            const label = (a.getAttribute('aria-label') || a.innerText || '').replace(/\\s+/g, ' ').trim();
            if (!label || /\\(category\\)/i.test(label)) continue;
            if (!/(text|voice|forum|announcement|stage)\\s+channel/i.test(label)) continue;
            const clean = label.replace(/^unread,\\s*/i, '');
            if (seen.has(clean)) continue;
            seen.add(clean);
            names.push(clean);
          }
          return names;
        })()`)
        .catch(() => [])
      if (channels.length === 0) {
        return { ok: false, message: 'No visible server channels found on the current Discord tab.' }
      }
      logLine('skill', `discord_list_channels count=${channels.length}`)
      return {
        ok: true,
        message: `Found ${channels.length} channels:\n${channels.map((c) => `- ${c}`).join('\n')}`
      }
    }
  },

  discord_read_latest: {
    name: 'discord_read_latest',
    description: 'Read latest visible Discord messages (with Links: URLs) in a server channel, a DM, or the currently open chat. Pass { server?, channel? } whenever the user names a server or channel; only pass {} for the already-open chat. Args: { server?, channel?, person? }.',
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
        await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
        if (server) {
          const ambiguous = await checkAmbiguousServer(server, ctx)
          if (ambiguous) return { ok: false, message: ambiguous }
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
        const prevUrl = (await ctx.browser.listTabs()).tabs.find((t) => (t.url ?? '').toLowerCase().includes('discord.com'))?.url ?? ''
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
        await waitForDiscordChannelLoad(ctx.browser, prevUrl, targetChannel)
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
  },

  discord_open_settings: {
    name: 'discord_open_settings',
    description: 'Open Discord User Settings modal reliably, and optionally jump to a sidebar section like "Appearance", "Voice & Video", "Notifications", or "Billing". Args: { section? }.',
    argsSchema: z.object({
      section: z.string().trim().max(80).optional()
    }),
    run: async (args, ctx) => {
      const section = String(args.section ?? '').trim()
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)
      const tagged = await ctx.browser
        .evalInPage<{ ok: boolean; reason?: string }>(`(() => {
          const already = document.querySelector('[aria-label="Close"], [aria-label="User Settings"][aria-expanded="true"]');
          if (already && /My Account|Appearance|Voice & Video/i.test(document.body.innerText || '')) {
            return { ok: false, reason: 'already_open' };
          }
          const btn =
            document.querySelector('button[aria-label="User Settings"]') ||
            document.querySelector('[aria-label="User Settings"][role="button"]') ||
            document.querySelector('[aria-label="User Settings"]');
          if (!btn) return { ok: false, reason: 'not_found' };
          btn.scrollIntoView({ block: 'center' });
          btn.setAttribute('data-doer-id', '999991');
          return { ok: true };
        })()`)
        .catch(() => ({ ok: false, reason: 'eval_failed' }))

      let opened = tagged.reason === 'already_open'
      if (!opened) {
        if (!tagged.ok) {
          return { ok: false, message: 'Could not find the Discord User Settings button on screen.' }
        }
        await ctx.browser.click(999991)
        const deadline = Date.now() + 8000
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 400))
          opened = await ctx.browser
            .evalInPage<boolean>(`Boolean(
              document.querySelector('[aria-label="Close"]') ||
              /My Account|Password & Security|Voice & Video|Account Status/i.test(document.body.innerText || '')
            )`)
            .catch(() => false)
          if (opened) break
        }
      }

      if (!opened) {
        logLine('skill', `discord_open_settings opened=false`)
        return { ok: false, message: 'Clicked User Settings, but the Discord settings modal did not appear.' }
      }

      if (section) {
        const clickedSection = await ctx.browser
          .evalInPage<boolean>(`(() => {
            const q = ${JSON.stringify(section.toLowerCase())};
            const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).pop() || document;
            const items = Array.from(dialog.querySelectorAll('[role="tab"], [role="button"], button, div'));
            const hit = items.find(el => {
              const t = (el.innerText || '').trim().toLowerCase();
              return t === q && el.children.length <= 2;
            });
            if (!hit) return false;
            hit.scrollIntoView({ block: 'center' });
            hit.click();
            return true;
          })()`)
          .catch(() => false)
        if (clickedSection) {
          await new Promise((r) => setTimeout(r, 500))
          logLine('skill', `discord_open_settings opened=true section="${section}"`)
          return { ok: true, message: `Opened Discord User Settings → ${section}.` }
        }
      }

      logLine('skill', `discord_open_settings opened=true`)
      return { ok: true, message: 'Opened Discord User Settings.' }
    }
  },

  discord_reply: {
    name: 'discord_reply',
    description: 'Reply to a message in the currently open Discord channel (asks approval). Args: { message, match? }.',
    argsSchema: z.object({
      message: z.string().trim().min(1).max(2000),
      match: z.string().trim().max(200).optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.rightClick) {
        return { ok: false, message: 'Right-click is not supported by the current browser driver.' }
      }
      const message = String(args.message ?? '').trim()
      const match = String(args.match ?? '').trim().toLowerCase()
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)

      const target = await ctx.browser
        .evalInPage<{ ok: boolean; snippet?: string }>(`(() => {
          const items = Array.from(document.querySelectorAll('li[id^="chat-messages-"]'));
          if (!items.length) return { ok: false };
          const q = ${JSON.stringify(match)};
          const chosen = q
            ? [...items].reverse().find(li => (li.innerText || '').toLowerCase().includes(q))
            : items[items.length - 1];
          if (!chosen) return { ok: false };
          const el = chosen.querySelector('[id^="message-content-"]') || chosen;
          el.scrollIntoView({ block: 'center' });
          el.setAttribute('data-doer-id', '999990');
          return { ok: true, snippet: (chosen.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80) };
        })()`)
        .catch(() => ({ ok: false, snippet: '' }))

      if (!target.ok) {
        return { ok: false, message: match ? `Could not find a message matching "${match}".` : 'No messages found in the open Discord channel.' }
      }

      const loc = await ctx.browser
        .evalInPage<string>('document.title || ""')
        .then((t) => {
          const clean = t.replace(/^\(\d+\)\s*/, '').trim()
          const parts = clean.split(/\s*\|\s*/).filter(Boolean)
          // e.g. "Discord | #general | AnonymousTies" -> Server: AnonymousTies, Channel: #general
          if (parts.length >= 3) return `Server: ${parts[2]}\nChannel: ${parts[1]}`
          if (parts.length === 2) return `Chat: ${parts[1]}`
          return ''
        })
        .catch(() => '')

      const approved = ctx.onApproval
        ? await ctx.onApproval(
            'Reply to Discord message?',
            `${loc ? `${loc}\n` : ''}Replying to: "${target.snippet ?? ''}"\nMessage: "${message}"`
          )
        : false
      if (!approved) return { ok: false, message: 'Cancelled Discord reply.' }

      await ctx.browser.rightClick(999990)
      await new Promise((r) => setTimeout(r, 600))
      const clickedReply = await ctx.browser
        .evalInPage<boolean>(`(() => {
          const item = document.querySelector('#message-reply');
          if (!item) return false;
          item.click();
          return true;
        })()`)
        .catch(() => false)
      if (!clickedReply) {
        return { ok: false, message: 'Opened context menu, but could not find Reply.' }
      }

      await new Promise((r) => setTimeout(r, 500))
      const taggedBox = await ctx.browser
        .evalInPage<boolean>(`(() => {
          const box = document.querySelector('[role="textbox"]');
          if (!box) return false;
          box.setAttribute('data-doer-id', '999989');
          return true;
        })()`)
        .catch(() => false)
      if (!taggedBox) {
        return { ok: false, message: 'Reply started, but could not find the Discord message box.' }
      }
      await ctx.browser.type(999989, message, true)
      logLine('skill', `discord_reply SENT snippet="${target.snippet ?? ''}"`)
      return { ok: true, message: `Replied "${message}" on Discord.` }
    }
  },

  discord_react: {
    name: 'discord_react',
    description: 'Add a quick emoji reaction to a message in the currently open Discord channel. Args: { emoji: "thumbsup"|"laughing"|"eyes"|"joy", match?: "text inside target message (NOT an emoji)" }.',
    argsSchema: z.object({
      emoji: z.string().trim().max(40).optional(),
      match: z.string().trim().max(200).optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.rightClick) {
        return { ok: false, message: 'Right-click is not supported by the current browser driver.' }
      }
      const rawMatch = String(args.match ?? '').trim()
      const matchIsEmoji = /^:?[a-z0-9_+-]+:?$/i.test(rawMatch) && /thumbsup|laugh|joy|eyes|\+1|satisfied/i.test(rawMatch)
      const emoji = String(args.emoji ?? (matchIsEmoji ? rawMatch.replace(/:/g, '') : 'thumbsup')).trim().toLowerCase()
      const match = matchIsEmoji ? '' : rawMatch.toLowerCase()
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)

      const target = await ctx.browser
        .evalInPage<{ ok: boolean }>(`(() => {
          const items = Array.from(document.querySelectorAll('li[id^="chat-messages-"]'));
          if (!items.length) return { ok: false };
          const q = ${JSON.stringify(match)};
          const chosen = q
            ? [...items].reverse().find(li => (li.innerText || '').toLowerCase().includes(q))
            : items[items.length - 1];
          if (!chosen) return { ok: false };
          const el = chosen.querySelector('[id^="message-content-"]') || chosen;
          el.scrollIntoView({ block: 'center' });
          el.setAttribute('data-doer-id', '999990');
          return { ok: true };
        })()`)
        .catch(() => ({ ok: false }))
      if (!target.ok) {
        return { ok: false, message: match ? `Could not find a message matching "${match}".` : 'No messages found in the open Discord channel.' }
      }

      await ctx.browser.rightClick(999990)
      let reacted = false
      const deadline = Date.now() + 2000
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200))
        reacted = await ctx.browser
          .evalInPage<boolean>(`(() => {
            const q = ${JSON.stringify(emoji)};
            const quick = Array.from(document.querySelectorAll('[id^="message-quickreact-"]'));
            const hit =
              quick.find(el => (el.innerText || '').toLowerCase().includes(q)) ||
              quick[1] ||
              quick[0] ||
              document.querySelector('[aria-label*="react with " i]');
            if (hit) {
              hit.click();
              return true;
            }
            return false;
          })()`)
          .catch(() => false)
        if (reacted) break
      }
      logLine('skill', `discord_react emoji="${emoji}" ok=${reacted}`)
      return reacted
        ? { ok: true, message: `Added reaction "${emoji}" on Discord.` }
        : { ok: false, message: 'Opened context menu, but could not find a quick reaction button. Do NOT click random avatars or Jump To Reply buttons — stop and tell the user.' }
    }
  },

  discord_delete_message: {
    name: 'discord_delete_message',
    description: 'Delete one of your own messages in the currently open Discord channel (asks approval). Args: { match? }.',
    argsSchema: z.object({
      match: z.string().trim().max(200).optional()
    }),
    run: async (args, ctx) => {
      if (!ctx.browser.rightClick) {
        return { ok: false, message: 'Right-click is not supported by the current browser driver.' }
      }
      const match = String(args.match ?? '').trim().toLowerCase()
      await ensureSiteTab(ctx.browser, 'discord.com', DISCORD_DM_URL)

      const target = await ctx.browser
        .evalInPage<{ ok: boolean; snippet?: string }>(`(() => {
          const items = Array.from(document.querySelectorAll('li[id^="chat-messages-"]'));
          if (!items.length) return { ok: false };
          const q = ${JSON.stringify(match)};
          const chosen = q
            ? [...items].reverse().find(li => (li.innerText || '').toLowerCase().includes(q))
            : items[items.length - 1];
          if (!chosen) return { ok: false };
          const el = chosen.querySelector('[id^="message-content-"]') || chosen;
          el.scrollIntoView({ block: 'center' });
          el.setAttribute('data-doer-id', '999990');
          return { ok: true, snippet: (chosen.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80) };
        })()`)
        .catch(() => ({ ok: false, snippet: '' }))
      if (!target.ok) {
        return { ok: false, message: match ? `Could not find a message matching "${match}".` : 'No messages found to delete.' }
      }

      const loc = await ctx.browser
        .evalInPage<string>('document.title || ""')
        .then((t) => {
          const clean = t.replace(/^\(\d+\)\s*/, '').trim()
          const parts = clean.split(/\s*\|\s*/).filter(Boolean)
          if (parts.length >= 3) return `Server: ${parts[2]}\nChannel: ${parts[1]}`
          if (parts.length === 2) return `Chat: ${parts[1]}`
          return ''
        })
        .catch(() => '')

      const approved = ctx.onApproval
        ? await ctx.onApproval(
            'Delete Discord message?',
            `${loc ? `${loc}\n` : ''}Message: "${target.snippet ?? ''}"`
          )
        : false
      if (!approved) return { ok: false, message: 'Cancelled deleting Discord message.' }

      await ctx.browser.rightClick(999990)
      await new Promise((r) => setTimeout(r, 600))
      const clickedDel = await ctx.browser
        .evalInPage<boolean>(`(() => {
          const item = document.querySelector('#message-delete');
          if (!item) return false;
          item.click();
          return true;
        })()`)
        .catch(() => false)
      if (!clickedDel) {
        return { ok: false, message: 'Delete Message option was not available (you can only delete your own messages or ones you have permission to delete).' }
      }

      await new Promise((r) => setTimeout(r, 600))
      const confirmed = await ctx.browser
        .evalInPage<boolean>(`(() => {
          const btn = Array.from(document.querySelectorAll('[role="dialog"] button')).find(b => /delete/i.test(b.innerText || ''));
          if (!btn) return false;
          btn.click();
          return true;
        })()`)
        .catch(() => false)
      logLine('skill', `discord_delete_message confirmed=${confirmed} snippet="${target.snippet ?? ''}"`)
      return confirmed
        ? { ok: true, message: `Deleted Discord message "${target.snippet ?? ''}".` }
        : { ok: false, message: 'Opened Delete confirmation modal, but could not click confirm.' }
    }
  }
}
