import { z } from 'zod'
import type { BrowserDriver } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import { ensureSiteTab, type SkillDefinition, type SkillResult } from './helpers'

const SPOTIFY_ORIGIN = 'https://open.spotify.com'
const SPOTIFY_PLAY_CLICK_ID = 999995
const SPOTIFY_CTRL_CLICK_ID = 999994

export type SpotifyPlayerAction = 'play' | 'pause' | 'next' | 'previous' | 'mute' | 'unmute'

interface SpotifyPlayerState {
  onSpotify: boolean
  loginRequired: boolean
  hasPlayerBar: boolean
  playPauseAria: string
  isPlaying: boolean
  trackTitle: string
  playbackPos: string
  dialogText: string
}

interface SpotifyCandidateResult {
  ready: boolean
  loginRequired: boolean
  clickedLabel: string
  trackTitle: string
  href: string
  clickTarget: 'marked' | 'navigate' | 'none'
  source?: string
}

interface SpotifyDiag {
  url: string
  title: string
  hasLogin: boolean
  hasPlayerBar: boolean
  mainTextLen: number
  tracklistRows: number
  roleRows: number
  playBtns: number
  trackLinks: number
  topLabels: string[]
}

function buildReadPlayerStateExpr(): string {
  return `(() => {
    const onSpotify = /(^|\\.)open\\.spotify\\.com$/i.test(location.hostname);
    if (!onSpotify) {
      return {
        onSpotify: false,
        loginRequired: false,
        hasPlayerBar: false,
        playPauseAria: '',
        isPlaying: false,
        trackTitle: '',
        playbackPos: '',
        dialogText: ''
      };
    }
    const playPause = document.querySelector('[data-testid="control-button-playpause"]');
    const playPauseAria = (playPause?.getAttribute('aria-label') || '').trim();
    const isPlaying = /\\bpause\\b/i.test(playPauseAria);
    const loginBtn = document.querySelector('[data-testid="login-button"]');
    const cleanDocTitle = (() => {
      const t = (document.title || '').replace(/\\s+/g, ' ').trim();
      if (!t || /^spotify\\b/i.test(t) || /^search\\s+for\\b/i.test(t) || /^listen\\s+to\\b/i.test(t)) return '';
      return t.split(/\\s+•\\s+/)[0]?.trim() || t;
    })();
    const trackTitle = (
      document.querySelector('[data-testid="context-item-info-title"]')?.textContent ||
      document.querySelector('[data-testid="context-item-link"]')?.textContent ||
      document.querySelector('[data-testid="now-playing-widget"] a[href*="/album/"], [data-testid="now-playing-widget"] a[href*="/track/"]')?.textContent ||
      document.querySelector('aside a[href*="/track/"], aside a[href*="/album/"]')?.textContent ||
      cleanDocTitle ||
      ''
    ).replace(/\\s+/g, ' ').trim();
    const playbackPos = (document.querySelector('[data-testid="playback-position"]')?.textContent || '').trim();
    const dialogEl = document.querySelector('[role="dialog"]');
    const dialogText = dialogEl ? (dialogEl.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 180) : '';
    const loginRequired = Boolean(loginBtn && !playPause) || /log\\s*in\\s+to\\s+listen|start\\s+listening\\s+with\\s+a\\s+free\\s+spotify\\s+account/i.test(dialogText);
    return {
      onSpotify: true,
      loginRequired,
      hasPlayerBar: Boolean(playPause),
      playPauseAria,
      isPlaying,
      trackTitle,
      playbackPos,
      dialogText
    };
  })()`
}

async function readSpotifyState(browser: BrowserDriver): Promise<SpotifyPlayerState> {
  return (
    (await browser.evalInPage<SpotifyPlayerState>(buildReadPlayerStateExpr()).catch(() => null)) ?? {
      onSpotify: false,
      loginRequired: false,
      hasPlayerBar: false,
      playPauseAria: '',
      isPlaying: false,
      trackTitle: '',
      playbackPos: '',
      dialogText: ''
    }
  )
}

async function waitForSpotifyPlaying(
  browser: BrowserDriver,
  timeoutMs = 3800
): Promise<SpotifyPlayerState> {
  const deadline = Date.now() + timeoutMs
  let state = await readSpotifyState(browser)
  while (Date.now() < deadline) {
    if (state.isPlaying || state.loginRequired) return state
    await new Promise((r) => setTimeout(r, 450))
    state = await readSpotifyState(browser)
  }
  return state
}

function extractQueryFromSpotifyUrl(url: string): string {
  try {
    const u = new URL(url)
    if (!/open\.spotify\.com$/i.test(u.hostname)) return ''
    const m = u.pathname.match(/^\/search\/([^/]+)/)
    if (!m?.[1]) return ''
    return decodeURIComponent(m[1]).trim()
  } catch {
    return ''
  }
}

function buildPreparePlayExpr(queryWords: string[], targetIndex: number, clickId: number): string {
  const wordsJson = JSON.stringify(queryWords)
  return `(() => {
    document.querySelectorAll('[data-doer-id="${clickId}"]').forEach(e => e.removeAttribute('data-doer-id'));
    const hasPlayerBar = Boolean(document.querySelector('[data-testid="control-button-playpause"]'));
    const loginBtn = document.querySelector('[data-testid="login-button"]');
    if (loginBtn && !hasPlayerBar) {
      return { ready: true, loginRequired: true, clickedLabel: '', trackTitle: '', href: '', clickTarget: 'none', source: 'login' };
    }

    const words = ${wordsJson};
    const isVisibleRect = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    const triggerHover = (el) => {
      if (!el) return;
      for (const type of ['pointerenter', 'mouseenter', 'pointerover', 'mouseover']) {
        try {
          el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
        } catch {}
      }
    };
    const inFooterOrAside = (el) => Boolean(el.closest('footer, aside, [data-testid="now-playing-bar"], [data-testid="now-playing-widget"], [aria-label*="Now playing" i]'));
    const playBtnSel = 'button[data-testid="play-button"], button[aria-label^="Play " i], button[aria-label="Play" i], button[aria-label^="Pause " i], button[aria-label="Pause" i]';
    const findPlayBtn = (root) => {
      const buttons = Array.from(root.querySelectorAll(playBtnSel)).filter((b) => !b.disabled && !inFooterOrAside(b));
      return buttons.find((b) => isVisibleRect(b)) || buttons[0] || null;
    };
    const mainRoot = document.querySelector('main') || document.body;
    const candidates = [];
    const seen = new Set();
    const pushCandidate = (container, title, href, source, explicitBtn = null) => {
      const cleanTitle = String(title || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      const cleanHref = String(href || '').trim();
      const key = (cleanHref || cleanTitle).toLowerCase();
      if (!cleanTitle && !cleanHref && !explicitBtn) return;
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      candidates.push({ container, title: cleanTitle || 'Top result', href: cleanHref, source, btn: explicitBtn });
    };

    // Tier 1: Spotify classic tracklist rows.
    for (const row of Array.from(mainRoot.querySelectorAll('[data-testid="tracklist-row"]'))) {
      if (inFooterOrAside(row)) continue;
      const link = row.querySelector('a[data-testid="internal-track-link"], a[href*="/track/"], a[href*="/album/"]');
      const title = link?.textContent || row.querySelector('div[dir="auto"]')?.textContent || '';
      pushCandidate(row, title, link?.getAttribute('href') || '', 'tracklist-row');
      if (candidates.length >= 8) break;
    }

    // Tier 2: Top result card.
    if (candidates.length === 0) {
      const topCard = mainRoot.querySelector('[data-testid="top-result-card"]');
      if (topCard && !inFooterOrAside(topCard)) {
        const link = topCard.querySelector('a[href*="/track/"], a[href*="/album/"], a[href*="/artist/"], a[href*="/playlist/"]');
        const title = link?.textContent || topCard.textContent || '';
        pushCandidate(topCard, title, link?.getAttribute('href') || '', 'top-result-card');
      }
    }

    // Tier 3: Any visible Play button inside main (e.g. the always-visible green Play button on the
    // new Spotify 2026 search top banner card, where list rows hide their play button until hover).
    if (candidates.length === 0 && ${targetIndex} === 1) {
      for (const btn of Array.from(mainRoot.querySelectorAll(playBtnSel))) {
        if (btn.disabled || inFooterOrAside(btn) || !isVisibleRect(btn)) continue;
        let card = btn.parentElement || mainRoot;
        let link = null;
        let hops = 0;
        while (card && card !== mainRoot && hops < 6) {
          link = card.querySelector('a[href*="/track/"], a[href*="/album/"], a[href*="/playlist/"], a[href*="/artist/"]');
          if (link) break;
          card = card.parentElement || mainRoot;
          hops++;
        }
        const rawAria = (btn.getAttribute('aria-label') || '').replace(/^play\\s*/i, '').trim();
        const heading = card?.querySelector('h1, h2, h3, [dir="auto"]')?.textContent || '';
        const title = link?.textContent || rawAria || heading || '';
        pushCandidate(btn.parentElement || card, title, link?.getAttribute('href') || '', 'play-button', btn);
        break;
      }
    }

    // Tier 4: Generic ARIA rows inside main containing track/album/playlist links or Play buttons.
    if (candidates.length === 0) {
      for (const row of Array.from(mainRoot.querySelectorAll('[role="row"]'))) {
        if (inFooterOrAside(row)) continue;
        const link = row.querySelector('a[href*="/track/"], a[href*="/album/"], a[href*="/playlist/"]');
        const btn = findPlayBtn(row);
        if (!link && !btn) continue;
        const title = link?.textContent || row.textContent || '';
        pushCandidate(row, title, link?.getAttribute('href') || '', 'role-row', btn);
        if (candidates.length >= 8) break;
      }
    }

    // Tier 5: Direct track/album/playlist links inside main (navigate and click the header Play button).
    if (candidates.length === 0) {
      for (const link of Array.from(mainRoot.querySelectorAll('a[href^="/track/"], a[href^="/album/"], a[href^="/playlist/"]'))) {
        if (inFooterOrAside(link)) continue;
        const title = link.textContent || link.getAttribute('aria-label') || '';
        if (!title.trim()) continue;
        const container = link.closest('[role="row"], li, section, div') || link;
        pushCandidate(container, title, link.getAttribute('href') || '', 'track-link');
        if (candidates.length >= 8) break;
      }
    }

    if (candidates.length === 0) {
      return { ready: false, loginRequired: false, clickedLabel: '', trackTitle: '', href: '', clickTarget: 'none', source: 'none' };
    }

    let chosen;
    if (${targetIndex} > 1) {
      chosen = candidates[Math.min(${targetIndex} - 1, candidates.length - 1)];
    } else if (words.length > 0) {
      chosen = candidates.find((c) => words.some((w) => c.title.toLowerCase().includes(w))) || candidates[0];
    } else {
      chosen = candidates[0];
    }

    chosen.container.scrollIntoView({ block: 'center', inline: 'center' });
    triggerHover(chosen.container);

    const btn = chosen.btn || findPlayBtn(chosen.container);
    if (btn && isVisibleRect(btn)) {
      btn.setAttribute('data-doer-id', '${clickId}');
      return {
        ready: true,
        loginRequired: false,
        clickedLabel: (btn.getAttribute('aria-label') || 'Play').trim(),
        trackTitle: chosen.title,
        href: chosen.href,
        clickTarget: 'marked',
        source: chosen.source
      };
    }

    if (chosen.href) {
      return {
        ready: true,
        loginRequired: false,
        clickedLabel: '',
        trackTitle: chosen.title,
        href: chosen.href,
        clickTarget: 'navigate',
        source: chosen.source
      };
    }

    chosen.container.setAttribute('data-doer-id', '${clickId}');
    return {
      ready: true,
      loginRequired: false,
      clickedLabel: chosen.title,
      trackTitle: chosen.title,
      href: '',
      clickTarget: 'marked',
      source: chosen.source
    };
  })()`
}

function buildDiagExpr(): string {
  return `(() => {
    const main = document.querySelector('main') || document.body;
    const playBtns = Array.from(main.querySelectorAll('button[data-testid="play-button"], button[aria-label^="Play" i], button[aria-label^="Pause" i]'));
    return {
      url: location.href,
      title: document.title,
      hasLogin: Boolean(document.querySelector('[data-testid="login-button"]')),
      hasPlayerBar: Boolean(document.querySelector('[data-testid="control-button-playpause"]')),
      mainTextLen: (main?.innerText || '').trim().length,
      tracklistRows: main.querySelectorAll('[data-testid="tracklist-row"]').length,
      roleRows: main.querySelectorAll('[role="row"]').length,
      playBtns: playBtns.length,
      trackLinks: main.querySelectorAll('a[href*="/track/"], a[href*="/album/"]').length,
      topLabels: playBtns.slice(0, 5).map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40))
    };
  })()`
}

function buildMarkMainPlayBtnExpr(clickId: number): string {
  return `(() => {
    document.querySelectorAll('[data-doer-id="${clickId}"]').forEach(e => e.removeAttribute('data-doer-id'));
    const selectors = [
      '[data-testid="action-bar-row"] button[data-testid="play-button"]',
      '[data-testid="action-bar-row"] button[aria-label^="Play" i]',
      'main button[data-testid="play-button"]',
      'main button[aria-label^="Play " i]',
      'main button[aria-label="Play" i]',
      '[data-testid="control-button-playpause"]'
    ];
    for (const sel of selectors) {
      const btn = Array.from(document.querySelectorAll(sel)).find((el) => {
        if (el.closest('aside, [aria-label*="Now playing" i]')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && !el.disabled;
      });
      if (btn) {
        btn.scrollIntoView({ block: 'center', inline: 'center' });
        btn.setAttribute('data-doer-id', '${clickId}');
        return { ok: true, label: (btn.getAttribute('aria-label') || 'Play').trim() };
      }
    }
    return { ok: false, label: '' };
  })()`
}

export async function runSpotifyPlayerControl(
  browser: BrowserDriver,
  action: SpotifyPlayerAction
): Promise<SkillResult> {
  const list = await browser.listTabs().catch(() => null)
  const existing = list?.tabs.find((t) => (t.url ?? '').toLowerCase().includes('open.spotify.com'))
  if (!existing) {
    return { ok: false, message: 'No open Spotify Web Player tab found.' }
  }
  if (list && existing.id !== list.active) {
    await browser.switchTab(existing.id)
  }

  const state = await readSpotifyState(browser)
  if (state.loginRequired) {
    return {
      ok: false,
      message: 'Login required — please log in to Spotify Web Player in your browser first.'
    }
  }
  if (!state.hasPlayerBar) {
    return {
      ok: false,
      message: 'Spotify player bar is not ready yet on the open tab.'
    }
  }

  const trackLabel = state.trackTitle ? `"${state.trackTitle}"` : 'the current track'

  if (action === 'play' && state.isPlaying) {
    return { ok: true, message: `${trackLabel} is already playing on Spotify.` }
  }
  if (action === 'pause' && !state.isPlaying) {
    return { ok: true, message: 'Spotify playback is already paused.' }
  }

  const markExpr = `(() => {
    document.querySelectorAll('[data-doer-id="${SPOTIFY_CTRL_CLICK_ID}"]').forEach(e => e.removeAttribute('data-doer-id'));
    const action = ${JSON.stringify(action)};
    let sel = '';
    if (action === 'play' || action === 'pause') sel = '[data-testid="control-button-playpause"]';
    else if (action === 'next') sel = '[data-testid="control-button-skip-forward"]';
    else if (action === 'previous') sel = '[data-testid="control-button-skip-back"]';
    else sel = '[data-testid="volume-bar-toggle-mute-button"]';
    const el = document.querySelector(sel);
    if (!el) return { ok: false, aria: '' };
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (action === 'mute' && /unmute/i.test(aria)) return { ok: true, already: true, aria };
    if (action === 'unmute' && /^mute\\b/i.test(aria)) return { ok: true, already: true, aria };
    el.setAttribute('data-doer-id', '${SPOTIFY_CTRL_CLICK_ID}');
    return { ok: true, already: false, aria };
  })()`

  const marked = await browser
    .evalInPage<{ ok: boolean; already?: boolean; aria: string }>(markExpr)
    .catch(() => null)
  if (!marked?.ok) {
    return { ok: false, message: `Could not find Spotify "${action}" button.` }
  }
  if (marked.already) {
    return {
      ok: true,
      message: action === 'mute' ? 'Spotify is already muted.' : 'Spotify is already unmuted.'
    }
  }

  await browser.click(SPOTIFY_CTRL_CLICK_ID)
  const after =
    action === 'play'
      ? await waitForSpotifyPlaying(browser, 3000)
      : await readSpotifyState(browser)

  logLine(
    'skill',
    `spotify_player_control action=${action} isPlaying=${after.isPlaying} aria="${after.playPauseAria}" track="${after.trackTitle}"`
  )

  if (after.loginRequired) {
    return {
      ok: false,
      message: 'Login required — Spotify asked to log in before playing.'
    }
  }
  if (action === 'play') {
    return after.isPlaying
      ? { ok: true, message: `Playing ${after.trackTitle ? `"${after.trackTitle}"` : trackLabel} on Spotify.` }
      : {
          ok: false,
          message: `Clicked Play on Spotify, but playback did not start (${after.dialogText || 'check browser audio/autoplay or login'}).`
        }
  }
  if (action === 'pause') {
    return !after.isPlaying
      ? { ok: true, message: `Paused ${trackLabel} on Spotify.` }
      : { ok: false, message: 'Clicked Pause on Spotify, but it still appears to be playing.' }
  }
  if (action === 'next') {
    return { ok: true, message: `Skipped to the next track${after.trackTitle ? `: "${after.trackTitle}"` : ''} on Spotify.` }
  }
  if (action === 'previous') {
    return { ok: true, message: `Went to the previous track${after.trackTitle ? `: "${after.trackTitle}"` : ''} on Spotify.` }
  }
  return { ok: true, message: action === 'mute' ? 'Muted Spotify.' : 'Unmuted Spotify.' }
}

export interface SpotifyPlayOptions {
  query?: string
  index?: number
}

export async function runSpotifySearchAndPlay(
  browser: BrowserDriver,
  opts: SpotifyPlayOptions
): Promise<SkillResult> {
  const explicitQuery = typeof opts.query === 'string' ? opts.query.trim() : ''
  const rawIdx = Number(opts.index ?? 1)
  const targetIndex = Number.isFinite(rawIdx) && rawIdx >= 1 ? Math.min(Math.floor(rawIdx), 8) : 1

  const initialTabs = await browser.listTabs().catch(() => null)
  const activeTab = initialTabs?.tabs.find((t) => t.id === initialTabs.active)
  const spotifyTab =
    (activeTab?.url?.toLowerCase().includes('open.spotify.com') ? activeTab : null) ??
    initialTabs?.tabs.find((t) => (t.url ?? '').toLowerCase().includes('open.spotify.com'))

  const queryFromTab = spotifyTab?.url ? extractQueryFromSpotifyUrl(spotifyTab.url) : ''
  const query = explicitQuery || queryFromTab
  if (!query) {
    return {
      ok: false,
      message: 'media_play requires a "query" for Spotify (no open Spotify search query found).'
    }
  }

  const searchUrl = `${SPOTIFY_ORIGIN}/search/${encodeURIComponent(query)}`
  await ensureSiteTab(browser, 'open.spotify.com', searchUrl)

  const curUrl = await browser.evalInPage<string>('location.href').catch(() => '')
  const curQuery = extractQueryFromSpotifyUrl(curUrl)
  if (!curQuery || curQuery.toLowerCase() !== query.toLowerCase()) {
    await browser.open(searchUrl)
  }

  const queryWords = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ''))
    .filter((w) => w.length >= 3)

  const deadline = Date.now() + 16000
  let prep: SpotifyCandidateResult | null = null
  while (Date.now() < deadline) {
    const res = await browser
      .evalInPage<SpotifyCandidateResult>(
        buildPreparePlayExpr(queryWords, targetIndex, SPOTIFY_PLAY_CLICK_ID)
      )
      .catch(() => null)
    if (res?.ready) {
      prep = res
      break
    }
    await new Promise((r) => setTimeout(r, 500))
  }

  if (!prep) {
    const diag = await browser.evalInPage<SpotifyDiag>(buildDiagExpr()).catch(() => null)
    logLine(
      'skill',
      `spotify_search_and_play NOT_FOUND query="${query}" diag=${JSON.stringify(diag ?? {})}`
    )
    return {
      ok: false,
      message: `Opened Spotify search for "${query}", but could not find playable results.`
    }
  }

  if (prep.loginRequired) {
    logLine('skill', `spotify_search_and_play LOGIN_REQUIRED query="${query}"`)
    return {
      ok: false,
      message: 'Login required — please log in to Spotify Web Player in your browser first, then ask me to play it again.'
    }
  }

  if (prep.clickTarget === 'marked') {
    logLine(
      'skill',
      `spotify_search_and_play CLICK_RESULT source=${prep.source ?? 'unknown'} title="${prep.trackTitle}" label="${prep.clickedLabel}"`
    )
    await browser.click(SPOTIFY_PLAY_CLICK_ID)
  } else if (prep.clickTarget === 'navigate' && prep.href) {
    const targetUrl = new URL(prep.href, `${SPOTIFY_ORIGIN}/`).toString()
    logLine(
      'skill',
      `spotify_search_and_play NAVIGATE source=${prep.source ?? 'unknown'} title="${prep.trackTitle}" url="${targetUrl}"`
    )
    await browser.open(targetUrl)
    const mainBtn = await browser
      .evalInPage<{ ok: boolean; label: string }>(
        buildMarkMainPlayBtnExpr(SPOTIFY_PLAY_CLICK_ID)
      )
      .catch(() => null)
    if (!mainBtn?.ok) {
      return {
        ok: false,
        message: `Opened "${prep.trackTitle}" on Spotify, but could not find the Play button.`
      }
    }
    await browser.click(SPOTIFY_PLAY_CLICK_ID)
  } else {
    return {
      ok: false,
      message: `Found "${prep.trackTitle}" on Spotify, but could not click Play.`
    }
  }

  let state = await waitForSpotifyPlaying(browser, 3800)

  // If clicking the card/row loaded the track into the player bar without starting playback, click the footer Play button once.
  if (!state.isPlaying && !state.loginRequired && state.hasPlayerBar) {
    const markedFooter = await browser
      .evalInPage<boolean>(`(() => {
        const btn = document.querySelector('[data-testid="control-button-playpause"]');
        if (!btn || !/\\bplay\\b/i.test(btn.getAttribute('aria-label') || '')) return false;
        btn.setAttribute('data-doer-id', '${SPOTIFY_PLAY_CLICK_ID}');
        return true;
      })()`)
      .catch(() => false)
    if (markedFooter) {
      await browser.click(SPOTIFY_PLAY_CLICK_ID)
      state = await waitForSpotifyPlaying(browser, 2500)
    }
  }

  logLine(
    'skill',
    `spotify_search_and_play VERIFY title="${prep.trackTitle}" nowPlaying="${state.trackTitle}" isPlaying=${state.isPlaying} aria="${state.playPauseAria}" pos="${state.playbackPos}" login=${state.loginRequired}`
  )

  if (state.loginRequired) {
    return {
      ok: false,
      message: 'Login required — please log in to Spotify Web Player in your browser first, then ask me to play it again.'
    }
  }

  const rawDisplay = (state.trackTitle || prep.trackTitle).replace(/\s+/g, ' ').trim()
  const displayTitle =
    rawDisplay && !/^(play|pause)$/i.test(rawDisplay) ? rawDisplay.slice(0, 60) : 'the track'
  if (state.isPlaying) {
    return { ok: true, message: `Playing "${displayTitle}" on Spotify.` }
  }

  const hint = state.dialogText ? ` (${state.dialogText.slice(0, 100)})` : ''
  return {
    ok: false,
    message: `Opened "${displayTitle}" on Spotify, but playback did not start${hint}. Please check if your browser blocked audio/autoplay or if Spotify needs login/device selection.`
  }
}

export const spotifySkills: Record<string, SkillDefinition> = {
  spotify_search_and_play: {
    name: 'spotify_search_and_play',
    description:
      'Search and play a song/track on Spotify Web Player (open.spotify.com). Args: { query?, index? }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200).optional(),
      index: z.number().int().min(1).max(8).optional()
    }),
    run: async (args, ctx) => {
      return await runSpotifySearchAndPlay(ctx.browser, {
        query: typeof args.query === 'string' ? args.query : undefined,
        index: typeof args.index === 'number' ? args.index : undefined
      })
    }
  },
  spotify_player_control: {
    name: 'spotify_player_control',
    description:
      'Control Spotify Web Player playback (play, pause, next, previous, mute, or unmute). Args: { action }.',
    argsSchema: z.object({
      action: z.enum(['play', 'pause', 'next', 'previous', 'mute', 'unmute'])
    }),
    run: async (args, ctx) => {
      return await runSpotifyPlayerControl(ctx.browser, args.action as SpotifyPlayerAction)
    }
  }
}
