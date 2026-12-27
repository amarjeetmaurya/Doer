import { z } from 'zod'
import type { BrowserDriver } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import { ensureSiteTab, type SkillContext, type SkillDefinition } from './helpers'

const WHATSAPP_URL = 'https://web.whatsapp.com'
const ROW_CLICK_ID = 999998
const SEARCH_INPUT_ID = 999997
const COMPOSER_INPUT_ID = 999996

interface WaChatRow {
  idx: number
  name: string
  time: string
  preview: string
  unread: string
}

interface WaReadyState {
  state: 'ready' | 'login' | 'loading'
  activeChat: string
  chats: WaChatRow[]
}

const READ_STATE_JS = `(() => {
  const bodyText = (document.body?.innerText || '').slice(0, 1500);
  const qrEl = document.querySelector('[data-ref], canvas[aria-label*="Scan" i]');
  if (!document.querySelector('#pane-side') && (qrEl || /scan the qr code|link with phone number|log into whatsapp web/i.test(bodyText))) {
    return { state: 'login', activeChat: '', chats: [] };
  }
  const pane = document.querySelector('#pane-side');
  if (!pane) {
    return { state: 'loading', activeChat: '', chats: [] };
  }

  const headerTitle =
    document.querySelector('#main header span[title]')?.getAttribute('title') ||
    document.querySelector('#main header [dir="auto"]')?.textContent ||
    '';

  const rowNodes = Array.from(
    pane.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"], [role="row"]')
  ).filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.height < 28 || r.width < 80) return false;
    // Skip nested wrappers if a child container already matched.
    if (el.getAttribute('data-testid') !== 'cell-frame-container' && el.querySelector('[data-testid="cell-frame-container"]')) {
      return false;
    }
    if (el.getAttribute('role') === 'row' && el.querySelector('[role="listitem"]')) {
      return false;
    }
    return true;
  });

  rowNodes.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

  const chats = [];
  const seen = new Set();
  for (let i = 0; i < rowNodes.length; i++) {
    const row = rowNodes[i];
    const titleEl =
      row.querySelector('[data-testid="cell-frame-title"] span[title]') ||
      row.querySelector('[data-testid="cell-frame-title"]') ||
      row.querySelector('span[dir="auto"][title]') ||
      row.querySelector('span[title]');
    const rawName = (titleEl?.getAttribute('title') || titleEl?.textContent || '').replace(/\\s+/g, ' ').trim();
    if (!rawName || seen.has(rawName)) continue;
    if (/^(archived|archived chats|locked chats)$/i.test(rawName)) continue;
    if (row.querySelector('[data-icon*="archive" i], [data-testid*="archive" i], [aria-label="Archived" i]')) continue;
    seen.add(rawName);

    const lines = (row.innerText || '')
      .split('\\n')
      .map((l) => l.replace(/\\s+/g, ' ').trim())
      .filter(Boolean);
    const timeRe = /^(?:\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?|yesterday|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4})$/i;
    const time = lines.find((l) => timeRe.test(l)) || '';
    const unreadEl = row.querySelector('[aria-label*="unread" i], [data-testid="icon-unread-count"]');
    const unread = (unreadEl?.textContent || '').replace(/\\D+/g, '').trim();
    const preview = lines
      .filter((l) => l !== rawName && l !== time && !(unread && l === unread))
      .join(' ')
      .slice(0, 120);

    chats.push({ idx: i, name: rawName, time, preview, unread });
    if (chats.length >= 15) break;
  }

  return {
    state: 'ready',
    activeChat: String(headerTitle).replace(/\\s+/g, ' ').trim(),
    chats
  };
})()`

function buildTagChatRowJs(targetName: string): string {
  const nameJson = JSON.stringify(targetName.toLowerCase().trim())
  return `(() => {
    const pane = document.querySelector('#pane-side');
    if (!pane) return null;
    document.querySelectorAll('[data-doer-id="${ROW_CLICK_ID}"]').forEach((e) => e.removeAttribute('data-doer-id'));
    const target = ${nameJson};
    const rowNodes = Array.from(
      pane.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"], [role="row"]')
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.height < 28 || r.width < 80) return false;
      if (el.getAttribute('data-testid') !== 'cell-frame-container' && el.querySelector('[data-testid="cell-frame-container"]')) {
        return false;
      }
      if (el.getAttribute('role') === 'row' && el.querySelector('[role="listitem"]')) {
        return false;
      }
      return true;
    });
    rowNodes.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

    for (const row of rowNodes) {
      const titleEl =
        row.querySelector('[data-testid="cell-frame-title"] span[title]') ||
        row.querySelector('[data-testid="cell-frame-title"]') ||
        row.querySelector('span[dir="auto"][title]') ||
        row.querySelector('span[title]');
      const name = (titleEl?.getAttribute('title') || titleEl?.textContent || '').replace(/\\s+/g, ' ').trim();
      if (/^(archived|archived chats|locked chats)$/i.test(name)) continue;
      if (row.querySelector('[data-icon*="archive" i], [data-testid*="archive" i], [aria-label="Archived" i]')) continue;
      if (name.toLowerCase() === target) {
        const clickable = titleEl || row;
        clickable.scrollIntoView({ block: 'center' });
        clickable.setAttribute('data-doer-id', '${ROW_CLICK_ID}');
        return name;
      }
    }
    return null;
  })()`
}

const TAG_SEARCH_INPUT_JS = `(() => {
  document.querySelectorAll('[data-doer-id="${SEARCH_INPUT_ID}"]').forEach((e) => e.removeAttribute('data-doer-id'));
  const el =
    document.querySelector('[contenteditable="true"][data-tab="3"]') ||
    document.querySelector('[data-testid="chat-list-search"]') ||
    document.querySelector('[aria-label*="Search or start a new chat" i]') ||
    document.querySelector('[role="textbox"][aria-label*="Search" i]') ||
    document.querySelector('input[placeholder*="Search" i]');
  if (!el) return false;
  el.setAttribute('data-doer-id', '${SEARCH_INPUT_ID}');
  return true;
})()`

const TAG_COMPOSER_JS = `(() => {
  document.querySelectorAll('[data-doer-id="${COMPOSER_INPUT_ID}"]').forEach((e) => e.removeAttribute('data-doer-id'));
  const el =
    document.querySelector('#main footer [contenteditable="true"]') ||
    document.querySelector('#main footer [role="textbox"]') ||
    document.querySelector('#main [contenteditable="true"][data-tab]');
  if (!el) return false;
  el.setAttribute('data-doer-id', '${COMPOSER_INPUT_ID}');
  return true;
})()`

const READ_MESSAGES_JS = `(() => {
  const main = document.querySelector('#main');
  if (!main) return { header: '', messages: '', count: 0 };
  const header = (
    main.querySelector('header span[title]')?.getAttribute('title') ||
    main.querySelector('header [dir="auto"]')?.textContent ||
    ''
  ).replace(/\\s+/g, ' ').trim();

  const nodes = Array.from(main.querySelectorAll('[data-testid="msg-container"], .message-in, .message-out'));
  const seen = new Set();
  const lines = [];
  for (const el of nodes) {
    const bubble = el.closest('.message-in, .message-out') || el;
    if (seen.has(bubble)) continue;
    seen.add(bubble);
    const meta = bubble.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') || '';
    const isOut = bubble.classList.contains('message-out');
    const textParts = Array.from(bubble.querySelectorAll('.selectable-text, span.copyable-text'))
      .map((s) => (s.textContent || '').replace(/\\s+/g, ' ').trim())
      .filter(Boolean);
    const body = textParts.length
      ? textParts[0]
      : (bubble.innerText || '').replace(/\\n+/g, ' ').replace(/\\s+/g, ' ').trim();
    if (!body) continue;
    const prefix = meta ? meta.trim() : isOut ? 'You:' : 'Them:';
    lines.push((prefix + ' ' + body).slice(0, 220));
  }

  if (lines.length > 0) {
    const tail = lines.slice(-12);
    return { header, messages: tail.join('\\n'), count: tail.length };
  }

  const fallbackRoot = main.querySelector('[role="application"]') || main;
  const fallback = (fallbackRoot.innerText || '')
    .replace(/\\n\\s*\\n+/g, '\\n')
    .trim()
    .slice(-1400);
  return { header, messages: fallback, count: fallback ? 1 : 0 };
})()`

function normChat(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchChatRow(
  chats: WaChatRow[],
  query: string
): { row: WaChatRow; exact: boolean } | null {
  const low = query.toLowerCase().trim()
  const norm = normChat(query)
  if (!low) return null

  const exact = chats.find(
    (c) => c.name.toLowerCase() === low || (norm.length > 0 && normChat(c.name) === norm)
  )
  if (exact) return { row: exact, exact: true }

  if (norm.length >= 3) {
    const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const wordHit = chats.find((c) => new RegExp(`\\b${escaped}\\b`).test(normChat(c.name)))
    if (wordHit) return { row: wordHit, exact: true }
  }

  if (low.length >= 3) {
    const sub = chats.find(
      (c) => c.name.toLowerCase().includes(low) || (norm.length >= 3 && normChat(c.name).includes(norm))
    )
    if (sub) return { row: sub, exact: false }
  }

  return null
}

function formatChatList(chats: WaChatRow[]): string {
  return chats
    .slice(0, 6)
    .map((c) => {
      const parts = [c.name]
      if (c.time) parts.push(`(${c.time})`)
      if (c.unread) parts.push(`[${c.unread} unread]`)
      if (c.preview) parts.push(`— ${c.preview.slice(0, 60)}`)
      return parts.join(' ')
    })
    .join(' | ')
}

async function ensureWhatsappReady(
  browser: BrowserDriver,
  timeoutMs = 25000
): Promise<WaReadyState> {
  await ensureSiteTab(browser, 'web.whatsapp.com', WHATSAPP_URL)
  const deadline = Date.now() + timeoutMs
  let last: WaReadyState = { state: 'loading', activeChat: '', chats: [] }
  while (Date.now() < deadline) {
    const res = await browser.evalInPage<WaReadyState>(READ_STATE_JS).catch(() => null)
    if (res) {
      last = res
      if (res.state === 'login') return res
      if (res.state === 'ready' && (res.chats.length > 0 || Date.now() > deadline - 10000)) {
        return res
      }
    }
    await new Promise((r) => setTimeout(r, 700))
  }
  return last
}

async function clickChatRowByName(browser: BrowserDriver, name: string): Promise<boolean> {
  const prevActive = await browser
    .evalInPage<string>(
      `(() => (document.querySelector('#main header span[title]')?.getAttribute('title') || document.querySelector('#main header [dir="auto"]')?.textContent || '').replace(/\\s+/g, ' ').trim())()`
    )
    .catch(() => '')
  const tagged = await browser.evalInPage<string | null>(buildTagChatRowJs(name)).catch(() => null)
  if (!tagged) {
    logLine('skill', `whatsapp TAG_ROW_MISS name="${name}"`)
    return false
  }
  logLine('skill', `whatsapp CLICK_ROW name="${tagged}"`)
  await browser.click(ROW_CLICK_ID)
  const targetNorm = normChat(name)
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const active = await browser
      .evalInPage<string>(
        `(() => (document.querySelector('#main header span[title]')?.getAttribute('title') || document.querySelector('#main header [dir="auto"]')?.textContent || '').replace(/\\s+/g, ' ').trim())()`
      )
      .catch(() => '')
    const activeNorm = normChat(active)
    if (activeNorm && (activeNorm === targetNorm || (activeNorm !== normChat(prevActive) && activeNorm.includes(targetNorm)))) {
      return true
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  logLine('skill', `whatsapp OPEN_HEADER_TIMEOUT name="${name}"`)
  return false
}

async function resolveAndOpenChat(
  requestedChat: string,
  state: WaReadyState,
  ctx: SkillContext
): Promise<{ ok: true; chatName: string } | { ok: false; message: string }> {
  if (state.activeChat && normChat(state.activeChat) === normChat(requestedChat)) {
    return { ok: true, chatName: state.activeChat }
  }

  let match = matchChatRow(state.chats, requestedChat)
  if (!match) {
    const hasSearch = await ctx.browser.evalInPage<boolean>(TAG_SEARCH_INPUT_JS).catch(() => false)
    if (hasSearch) {
      await ctx.browser.type(SEARCH_INPUT_ID, requestedChat, false)
      await new Promise((r) => setTimeout(r, 900))
      const afterSearch = await ctx.browser.evalInPage<WaReadyState>(READ_STATE_JS).catch(() => null)
      if (afterSearch?.state === 'ready') {
        match = matchChatRow(afterSearch.chats, requestedChat)
      }
      if (!match) {
        await ctx.browser.pressKey('Escape').catch(() => {})
        const available = afterSearch?.chats.length ? afterSearch.chats : state.chats
        return {
          ok: false,
          message: `Could not find WhatsApp chat "${requestedChat}". Visible chats: ${available.slice(0, 6).map((c) => c.name).join(', ') || '(none)'}.`
        }
      }
    } else {
      return {
        ok: false,
        message: `Could not find WhatsApp chat "${requestedChat}". Visible chats: ${state.chats.slice(0, 6).map((c) => c.name).join(', ') || '(none)'}.`
      }
    }
  }

  if (!match.exact) {
    logLine('skill', `whatsapp FUZZY_CONFIRM requested="${requestedChat}" suggested="${match.row.name}"`)
    const approved = ctx.onApproval
      ? await ctx.onApproval(
          'Did you mean this WhatsApp chat?',
          `Requested: "${requestedChat}"\nNearest match: "${match.row.name}"\nApprove to open, Deny to cancel.`
        )
      : false
    if (!approved) {
      return { ok: false, message: `Cancelled — did not open "${match.row.name}".` }
    }
  }

  const opened = await clickChatRowByName(ctx.browser, match.row.name)
  if (!opened) {
    return { ok: false, message: `Found "${match.row.name}", but could not open the chat panel.` }
  }
  return { ok: true, chatName: match.row.name }
}

export const whatsappSkills: Record<string, SkillDefinition> = {
  whatsapp_read_latest: {
    name: 'whatsapp_read_latest',
    description:
      'Open WhatsApp Web, wait for chats to load, list recent chats, and read the latest or requested chat messages. Args: { chat? }.',
    argsSchema: z.object({
      chat: z.string().trim().max(120).optional()
    }),
    run: async (args, ctx) => {
      const requestedChat = String(args.chat ?? '').trim()
      const state = await ensureWhatsappReady(ctx.browser)
      if (state.state === 'login') {
        logLine('skill', 'whatsapp_read_latest LOGIN_REQUIRED')
        return {
          ok: false,
          message: 'Login required — WhatsApp Web is showing the QR login screen. Please scan it first.'
        }
      }
      if (state.state !== 'ready') {
        logLine('skill', 'whatsapp_read_latest STILL_LOADING')
        return {
          ok: false,
          message: 'WhatsApp Web is still loading/syncing. Please wait a few seconds and try again.'
        }
      }
      if (state.chats.length === 0) {
        return { ok: true, message: 'WhatsApp Web is open, and there are no visible chats.' }
      }

      let targetName = ''
      if (requestedChat) {
        const opened = await resolveAndOpenChat(requestedChat, state, ctx)
        if (!opened.ok) return opened
        targetName = opened.chatName
      } else if (state.activeChat) {
        targetName = state.activeChat
      } else {
        targetName = state.chats[0].name
        const opened = await clickChatRowByName(ctx.browser, targetName)
        if (!opened) {
          const summary = formatChatList(state.chats)
          logLine('skill', `whatsapp_read_latest LIST_ONLY top="${targetName}"`)
          return { ok: true, message: `Recent WhatsApp chats: ${summary}.` }
        }
      }

      const read = await ctx.browser
        .evalInPage<{ header: string; messages: string; count: number }>(READ_MESSAGES_JS)
        .catch(() => ({ header: targetName, messages: '', count: 0 }))
      const chatSummary = formatChatList(state.chats)
      logLine('skill', `whatsapp_read_latest OK chat="${read.header || targetName}" count=${read.count}`)
      const msgPart = read.messages
        ? `\n\nMessages in "${read.header || targetName}":\n${read.messages}`
        : `\n\nOpened "${read.header || targetName}", but no visible messages were found.`
      return {
        ok: true,
        message: `Recent WhatsApp chats: ${chatSummary}.${msgPart}`
      }
    }
  },

  whatsapp_open_chat: {
    name: 'whatsapp_open_chat',
    description: 'Open a specific WhatsApp Web chat by contact or group name (does not send). Args: { chat }.',
    argsSchema: z.object({
      chat: z.string().trim().min(1).max(120)
    }),
    run: async (args, ctx) => {
      const chat = String(args.chat ?? '').trim()
      if (!chat) return { ok: false, message: 'whatsapp_open_chat requires "chat".' }

      const state = await ensureWhatsappReady(ctx.browser)
      if (state.state === 'login') {
        return {
          ok: false,
          message: 'Login required — WhatsApp Web is showing the QR login screen. Please scan it first.'
        }
      }
      if (state.state !== 'ready') {
        return {
          ok: false,
          message: 'WhatsApp Web is still loading/syncing. Please wait a few seconds and try again.'
        }
      }

      const opened = await resolveAndOpenChat(chat, state, ctx)
      if (!opened.ok) return opened
      logLine('skill', `whatsapp_open_chat OPENED chat="${opened.chatName}"`)
      return { ok: true, message: `Opened WhatsApp chat with "${opened.chatName}".` }
    }
  },

  whatsapp_send_message: {
    name: 'whatsapp_send_message',
    description: 'Open a WhatsApp Web chat and send one message (always asks approval first). Args: { chat, message }.',
    argsSchema: z.object({
      chat: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(2000)
    }),
    run: async (args, ctx) => {
      const chat = String(args.chat ?? '').trim()
      const message = String(args.message ?? '').trim()
      if (!chat || !message) {
        return { ok: false, message: 'whatsapp_send_message requires both "chat" and "message".' }
      }

      const state = await ensureWhatsappReady(ctx.browser)
      if (state.state === 'login') {
        return {
          ok: false,
          message: 'Login required — WhatsApp Web is showing the QR login screen. Please scan it first.'
        }
      }
      if (state.state !== 'ready') {
        return {
          ok: false,
          message: 'WhatsApp Web is still loading/syncing. Please wait a few seconds and try again.'
        }
      }

      const opened = await resolveAndOpenChat(chat, state, ctx)
      if (!opened.ok) return opened

      const hasComposer = await ctx.browser.evalInPage<boolean>(TAG_COMPOSER_JS).catch(() => false)
      if (!hasComposer) {
        return {
          ok: false,
          message: `Opened "${opened.chatName}", but could not find the message input (it may be a read-only chat).`
        }
      }

      const approved = ctx.onApproval
        ? await ctx.onApproval(
            'Send WhatsApp message?',
            `To: ${opened.chatName}\nMessage: "${message}"`
          )
        : false
      if (!approved) {
        return { ok: false, message: `Cancelled sending WhatsApp message to "${opened.chatName}".` }
      }

      await ctx.browser.type(COMPOSER_INPUT_ID, message, true)
      logLine('skill', `whatsapp_send_message SENT to="${opened.chatName}"`)
      return { ok: true, message: `Sent "${message}" to ${opened.chatName} on WhatsApp.` }
    }
  }
}
