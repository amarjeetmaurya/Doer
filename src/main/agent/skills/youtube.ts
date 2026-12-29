import { z } from 'zod'
import type { BrowserDriver } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import type { SkillDefinition, SkillResult } from './helpers'

interface VideoCandidate {
  href: string
  title: string
}

export type YoutubePlayerAction = 'seek' | 'play' | 'pause' | 'next' | 'previous' | 'mute' | 'unmute'

export function formatSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
  return `${m}:${String(rem).padStart(2, '0')}`
}

export function parseTimestampSeconds(raw: string, requireUnitOrColon = false): number | null {
  const input = raw.trim().toLowerCase()
  if (!input) return null

  const colonMatch = input.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*(?:s|sec|secs|second|seconds))?$/)
  if (colonMatch) {
    const a = Number(colonMatch[1])
    const b = Number(colonMatch[2])
    const c = colonMatch[3] !== undefined ? Number(colonMatch[3]) : null
    if (c !== null) {
      if (b >= 60 || c >= 60) return null
      const total = a * 3600 + b * 60 + c
      return total <= 86400 ? total : null
    }
    if (b >= 60) return null
    const total = a * 60 + b
    return total <= 86400 ? total : null
  }

  const unitRe = /(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?=\s|\d|$)/g
  let total = 0
  let matchedAny = false
  let consumed = ''
  for (const m of input.matchAll(unitRe)) {
    matchedAny = true
    const val = Number(m[1])
    const unit = m[2]
    consumed += m[0]
    if (unit.startsWith('h')) total += val * 3600
    else if (unit.startsWith('m')) total += val * 60
    else total += val
  }
  if (matchedAny) {
    const leftover = input.replace(unitRe, '').replace(/\s+/g, '')
    if (leftover.length > 0 || !consumed) return null
    return total <= 86400 ? total : null
  }

  if (!requireUnitOrColon && /^\d{1,5}$/.test(input)) {
    const secs = Number(input)
    return secs <= 86400 ? secs : null
  }

  return null
}

const YT_NAV_CLICK_ID = 999993

export async function runYoutubePlayerControl(
  browser: BrowserDriver,
  action: YoutubePlayerAction,
  targetSeconds?: number
): Promise<{ status: 'ok' | 'not_youtube' | 'no_video' | 'ad_playing' | 'bad_time'; result: SkillResult }> {
  if (action === 'seek' && (targetSeconds === undefined || !Number.isFinite(targetSeconds) || targetSeconds < 0)) {
    return {
      status: 'bad_time',
      result: {
        ok: false,
        message: 'youtube_player_control "seek" requires a valid "seconds" or "timestamp" (e.g. "1:25" or 85).'
      }
    }
  }

  if (action === 'next' || action === 'previous') {
    const prepExpr = `(() => {
      if (!/(^|\\.)youtube\\.com$/i.test(location.hostname)) return { status: 'not_youtube' };
      const isMusic = /(^|\\.)music\\.youtube\\.com$/i.test(location.hostname);
      const v = document.querySelector('video');
      if (!v) return { status: 'no_video', isMusic };
      document.querySelectorAll('[data-doer-id="${YT_NAV_CLICK_ID}"]').forEach((e) => e.removeAttribute('data-doer-id'));
      const isNext = ${JSON.stringify(action)} === 'next';
      const selectors = isMusic
        ? isNext
          ? [
              'ytmusic-player-bar .next-button button',
              'ytmusic-player-bar button[aria-label^="Next" i]',
              'ytmusic-player-bar tp-yt-paper-icon-button.next-button',
              'ytmusic-player-bar .next-button',
              'ytmusic-player-bar #next-button',
              '.next-button',
              '.ytp-next-button'
            ]
          : [
              'ytmusic-player-bar .previous-button button',
              'ytmusic-player-bar button[aria-label^="Previous" i]',
              'ytmusic-player-bar tp-yt-paper-icon-button.previous-button',
              'ytmusic-player-bar .previous-button',
              'ytmusic-player-bar #previous-button',
              '.previous-button',
              '.ytp-prev-button'
            ]
        : isNext
          ? ['.ytp-next-button', 'a.ytp-next-button']
          : ['.ytp-prev-button', 'a.ytp-prev-button'];
      let btn = null;
      let matchedSel = '';
      for (const sel of selectors) {
        const hit = Array.from(document.querySelectorAll(sel)).find((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return (
            r.width > 0 &&
            r.height > 0 &&
            cs.visibility !== 'hidden' &&
            cs.display !== 'none' &&
            !el.disabled &&
            el.getAttribute('aria-disabled') !== 'true'
          );
        });
        if (hit) {
          btn = hit;
          matchedSel = sel;
          break;
        }
      }
      if (!btn) return { status: 'no_button', isMusic, url: location.href };
      btn.setAttribute('data-doer-id', '${YT_NAV_CLICK_ID}');
      const nowPlayingTitle = (
        document.querySelector('ytmusic-player-bar .title')?.textContent ||
        document.querySelector('h1.ytd-watch-metadata')?.textContent ||
        ''
      ).replace(/\\s+/g, ' ').trim();
      return {
        status: 'ready',
        isMusic,
        matchedSel,
        tag: btn.tagName,
        aria: (btn.getAttribute('aria-label') || '').trim(),
        adShowing: Boolean(document.querySelector('.ad-showing')),
        beforeUrl: location.href,
        beforeTitle: document.title,
        beforeTrack: nowPlayingTitle,
        beforeTime: Math.floor(v.currentTime || 0)
      };
    })()`

    const prep = await browser
      .evalInPage<{
        status: 'ready' | 'not_youtube' | 'no_video' | 'no_button'
        isMusic?: boolean
        matchedSel?: string
        tag?: string
        aria?: string
        adShowing?: boolean
        beforeUrl?: string
        beforeTitle?: string
        beforeTrack?: string
        beforeTime?: number
      }>(prepExpr)
      .catch(() => null)

    const siteLabel = prep?.isMusic ? 'YouTube Music' : 'YouTube'
    if (!prep || prep.status === 'not_youtube') {
      return { status: 'not_youtube', result: { ok: false, message: 'Active tab is not YouTube.' } }
    }
    if (prep.status === 'no_video') {
      return { status: 'no_video', result: { ok: false, message: `No ${siteLabel} player found on the active tab.` } }
    }
    if (prep.status === 'no_button') {
      logLine('skill', `youtube_player_control NO_BUTTON action=${action} site=${siteLabel}`)
      return { status: 'no_video', result: { ok: false, message: `Could not find the "${action}" button on ${siteLabel}.` } }
    }

    await browser.click(YT_NAV_CLICK_ID)

    const readAfterExpr = `(() => {
      const v = document.querySelector('video');
      const track = (
        document.querySelector('ytmusic-player-bar .title')?.textContent ||
        document.querySelector('h1.ytd-watch-metadata')?.textContent ||
        ''
      ).replace(/\\s+/g, ' ').trim();
      return {
        url: location.href,
        title: document.title,
        track,
        currentTime: v ? Math.floor(v.currentTime || 0) : 0
      };
    })()`

    let after = {
      url: prep.beforeUrl ?? '',
      title: prep.beforeTitle ?? '',
      track: prep.beforeTrack ?? '',
      currentTime: prep.beforeTime ?? 0
    }
    let changed = false
    const deadline = Date.now() + 2600
    while (Date.now() < deadline) {
      const cur = await browser.evalInPage<typeof after>(readAfterExpr).catch(() => null)
      if (cur) {
        after = cur
        const urlChanged = Boolean(prep.beforeUrl && cur.url !== prep.beforeUrl)
        const trackChanged = Boolean(cur.track && cur.track !== prep.beforeTrack)
        const titleChanged = Boolean(cur.title && cur.title !== prep.beforeTitle)
        const restarted =
          action === 'previous' && (prep.beforeTime ?? 0) > 3 && cur.currentTime < 3
        if (urlChanged || trackChanged || titleChanged || restarted) {
          changed = true
          break
        }
      }
      await new Promise((r) => setTimeout(r, 300))
    }

    logLine(
      'skill',
      `youtube_player_control ${changed ? 'OK' : 'NO_CHANGE'} action=${action} site=${siteLabel} sel="${prep.matchedSel ?? ''}" tag=${prep.tag ?? ''} aria="${prep.aria ?? ''}" ad=${Boolean(prep.adShowing)} before="${prep.beforeTrack || prep.beforeTitle || ''}" after="${after.track || after.title || ''}" urlChanged=${after.url !== prep.beforeUrl}`
    )

    if (!changed) {
      return {
        status: 'ok',
        result: {
          ok: false,
          message: `Clicked ${action === 'next' ? 'Next' : 'Previous'} on ${siteLabel}, but the track did not change${prep.adShowing ? ' (an ad is playing)' : ''}.`
        }
      }
    }

    const displayTrack = (after.track || '').slice(0, 60)
    const suffix = displayTrack ? `: "${displayTrack}"` : ''
    return {
      status: 'ok',
      result: {
        ok: true,
        message:
          action === 'next'
            ? `Skipped to the next track${suffix} on ${siteLabel}.`
            : `Went to the previous track${suffix} on ${siteLabel}.`
      }
    }
  }

  const seekSec = targetSeconds !== undefined ? Math.max(0, Math.floor(targetSeconds)) : 0
  const expr = `(async () => {
    if (!/(^|\\.)youtube\\.com$/i.test(location.hostname)) return { status: 'not_youtube' };
    const isMusic = /(^|\\.)music\\.youtube\\.com$/i.test(location.hostname);
    const v = document.querySelector('video');
    if (!v) return { status: 'no_video', isMusic };
    const adShowing = Boolean(document.querySelector('.ad-showing'));
    const action = ${JSON.stringify(action)};
    if (action === 'seek') {
      if (adShowing) return { status: 'ad_playing', isMusic };
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : null;
      const target = dur !== null ? Math.min(${seekSec}, dur) : ${seekSec};
      v.currentTime = target;
      if (v.paused) {
        try { await v.play(); } catch {}
      }
      return { status: 'ok', isMusic, currentTime: Math.floor(v.currentTime), duration: dur, paused: v.paused, muted: v.muted };
    }
    if (action === 'play') {
      if (v.paused) {
        try { await v.play(); } catch {}
      }
    } else if (action === 'pause') {
      v.pause();
    } else if (action === 'mute') {
      v.muted = true;
    } else if (action === 'unmute') {
      v.muted = false;
    }
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : null;
    return { status: 'ok', isMusic, currentTime: Math.floor(v.currentTime), duration: dur, paused: v.paused, muted: v.muted };
  })()`

  const res = await browser
    .evalInPage<{
      status: 'ok' | 'not_youtube' | 'no_video' | 'ad_playing'
      isMusic?: boolean
      currentTime?: number
      duration?: number | null
      paused?: boolean
      muted?: boolean
    }>(expr)
    .catch(() => null)

  const siteLabel = res?.isMusic ? 'YouTube Music' : 'YouTube'

  if (!res || res.status === 'not_youtube') {
    return {
      status: 'not_youtube',
      result: { ok: false, message: 'Active tab is not YouTube.' }
    }
  }
  if (res.status === 'no_video') {
    return {
      status: 'no_video',
      result: { ok: false, message: `No ${siteLabel} video player found on the active tab.` }
    }
  }
  if (res.status === 'ad_playing') {
    logLine('skill', `youtube_player_control AD_PLAYING action=${action}`)
    return {
      status: 'ad_playing',
      result: { ok: false, message: `A ${siteLabel} ad is playing right now — skip the ad first, then seek.` }
    }
  }

  const timeLabel = formatSeconds(res.currentTime ?? 0)
  logLine(
    'skill',
    `youtube_player_control OK action=${action} site=${siteLabel} time=${timeLabel} paused=${Boolean(res.paused)} muted=${Boolean(res.muted)}`
  )
  if (action === 'seek') {
    return {
      status: 'ok',
      result: {
        ok: true,
        message: res.paused
          ? `Jumped to ${timeLabel} on ${siteLabel} (click Play if autoplay was blocked).`
          : `Playing ${siteLabel} from ${timeLabel}.`
      }
    }
  }
  if (action === 'play') {
    return {
      status: 'ok',
      result: {
        ok: true,
        message: res.paused
          ? `Could not auto-resume ${siteLabel} at ${timeLabel} (click Play directly).`
          : `${siteLabel} playing from ${timeLabel}.`
      }
    }
  }
  if (action === 'pause') {
    return { status: 'ok', result: { ok: true, message: `${siteLabel} paused at ${timeLabel}.` } }
  }
  return {
    status: 'ok',
    result: { ok: true, message: action === 'mute' ? `${siteLabel} muted.` : `${siteLabel} unmuted.` }
  }
}

function buildFindVideoExpr(queryWords: string[], targetIndex: number, preferLive: boolean): string {
  const wordsJson = JSON.stringify(queryWords)
  return `(() => {
    if (!location.href.includes('youtube.com/results')) return { ready: false, video: null };
    const words = ${wordsJson};
    const adSel = 'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer, [is-promoted]';
    const primarySel = 'ytd-video-renderer a#video-title[href*="/watch?v="], ytd-video-renderer a#video-title-link[href*="/watch?v="], yt-lockup-view-model a[href*="/watch?v="]';
    let anchors = Array.from(document.querySelectorAll(primarySel));
    if (anchors.length === 0) {
      anchors = Array.from(document.querySelectorAll('ytd-search a[href*="/watch?v="], ytd-item-section-renderer a[href*="/watch?v="]'));
    }
    const candidates = [];
    const seen = new Set();
    for (const a of anchors) {
      if (a.closest(adSel)) continue;
      const href = a.getAttribute('href') || '';
      if (!href.includes('/watch?v=')) continue;
      if (seen.has(href)) continue;
      const title = (a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!title || title.length < 2) continue;
      seen.add(href);
      const card = a.closest('ytd-video-renderer, yt-lockup-view-model, ytd-rich-item-renderer');
      const channel = (card?.querySelector('#channel-name, ytd-channel-name')?.textContent || '').replace(/\\s+/g, ' ').trim();
      const isLive = Boolean(card && card.querySelector('.badge-style-type-live-now-alternate, [aria-label*="LIVE" i]')) || /\\blive\\b/i.test(title);
      candidates.push({ href, title, channel, isLive });
      if (candidates.length >= 8) break;
    }
    if (candidates.length === 0) return { ready: true, video: null };
    if (${targetIndex} > 1) {
      const idx = Math.min(${targetIndex} - 1, candidates.length - 1);
      return { ready: true, video: candidates[idx] };
    }
    const matchesWords = (c) => {
      if (!words.length) return true;
      const hay = (c.title + ' ' + c.channel).toLowerCase();
      return words.some((w) => hay.includes(w));
    };
    if (${preferLive ? 'true' : 'false'}) {
      const liveMatch = candidates.find((c) => c.isLive && matchesWords(c));
      if (liveMatch) return { ready: true, video: liveMatch };
      const wordMatch = words.length ? candidates.find((c) => matchesWords(c)) : null;
      if (wordMatch) return { ready: true, video: wordMatch };
      if (!words.length) {
        const anyLive = candidates.find((c) => c.isLive);
        if (anyLive) return { ready: true, video: anyLive };
      }
    }
    const preferred = words.length ? candidates.find((c) => matchesWords(c)) : null;
    return { ready: true, video: preferred || candidates[0] };
  })()`
}

function buildFindYoutubeMusicExpr(queryWords: string[], targetIndex: number): string {
  const wordsJson = JSON.stringify(queryWords)
  return `(() => {
    if (!location.hostname.includes('music.youtube.com') || !location.pathname.includes('/search')) {
      return { ready: false, video: null };
    }
    const words = ${wordsJson};
    const items = Array.from(
      document.querySelectorAll('ytmusic-card-shelf-renderer, ytmusic-responsive-list-item-renderer')
    );
    const candidates = [];
    const seen = new Set();
    for (const item of items) {
      const a = item.querySelector('a[href*="watch?v="]');
      if (!a) continue;
      const href = a.getAttribute('href') || '';
      if (!href.includes('watch?v=')) continue;
      const title = (a.getAttribute('title') || a.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!title || seen.has(href)) continue;
      seen.add(href);
      const sub = (item.querySelector('.secondary-flex-columns, .subtitle')?.textContent || '').replace(/\\s+/g, ' ').trim();
      candidates.push({ href, title, channel: sub, isLive: false });
      if (candidates.length >= 8) break;
    }
    if (candidates.length === 0) return { ready: true, video: null };
    if (${targetIndex} > 1) {
      const idx = Math.min(${targetIndex} - 1, candidates.length - 1);
      return { ready: true, video: candidates[idx] };
    }
    const preferred = words.length
      ? candidates.find((c) => words.some((w) => (c.title + ' ' + c.channel).toLowerCase().includes(w)))
      : null;
    return { ready: true, video: preferred || candidates[0] };
  })()`
}

const OTHER_MUSIC_PLATFORM_RE =
  /\b(spotify|jiosaavn|saavn|gaana|soundcloud|apple\s+music|amazon\s+music|wynk|tidal|deezer|pandora)\b/i
const META_TOPIC_RE =
  /\b(tutorial|clone|review|course|guide|api|vs|versus|alternative|comparison|error|fix|news|explained|history|how\s+to)\b/i

export interface YoutubePlayOptions {
  query: string
  service?: 'youtube' | 'music'
  index?: number
  start_seconds?: number
}

export async function runYoutubeSearchAndPlay(
  browser: BrowserDriver,
  opts: YoutubePlayOptions,
  userCommand?: string
): Promise<SkillResult> {
  const query = String(opts.query ?? '').trim()
  if (!query) {
    return { ok: false, message: 'media_play requires "query" for YouTube.' }
  }
  const userCmd = (userCommand ?? '').trim()
  const platformInQuery = query.match(OTHER_MUSIC_PLATFORM_RE)?.[1]
  const platformInCmd =
    userCmd && !/\byoutube\b/i.test(userCmd)
      ? userCmd.match(OTHER_MUSIC_PLATFORM_RE)?.[1]
      : undefined
  const otherPlatform = platformInQuery ?? platformInCmd
  const combined = `${query} ${userCmd}`
  if (otherPlatform && !META_TOPIC_RE.test(combined)) {
    logLine(
      'skill',
      `youtube_search_and_play WRONG_PLATFORM platform="${otherPlatform}" query="${query}"`
    )
    const isSpotify = /spotify/i.test(otherPlatform)
    return {
      ok: false,
      message: isSpotify
        ? `Wrong platform — the user asked for Spotify, NOT YouTube. Call run_skill("media_play", { query: "...", platform: "spotify" }) instead.`
        : `Wrong platform — the user asked for "${otherPlatform}", NOT YouTube or YouTube Music. Open "${otherPlatform}" directly in a new tab using browser_new_tab (or search Google for "${otherPlatform}" if unsure of its URL), then inspect with browser_snapshot and play it on "${otherPlatform}".`
    }
  }
  const isMusic = opts.service === 'music'
  const serviceLabel = isMusic ? 'YouTube Music' : 'YouTube'
  const baseOrigin = isMusic ? 'https://music.youtube.com' : 'https://www.youtube.com'
  const rawIdx = Number(opts.index ?? 1)
  const targetIndex = Number.isFinite(rawIdx) && rawIdx >= 1 ? Math.min(Math.floor(rawIdx), 8) : 1
  const rawStart = opts.start_seconds !== undefined ? Number(opts.start_seconds) : 0
  const startSeconds = Number.isFinite(rawStart) && rawStart > 0 ? Math.min(Math.floor(rawStart), 86400) : 0
  const preferLive = !isMusic && /\blive\b/i.test(query)

  const searchUrl = isMusic
    ? `https://music.youtube.com/search?q=${encodeURIComponent(query)}`
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
  const tabs = await browser.listTabs().catch(() => null)
  const active = tabs?.tabs.find((t) => t.id === tabs.active)
  const activeUrl = (active?.url ?? '').toLowerCase()
  const matchesService = (u: string): boolean =>
    isMusic ? u.includes('music.youtube.com') : u.includes('youtube.com') && !u.includes('music.youtube.com')

  if (matchesService(activeUrl)) {
    await browser.open(searchUrl)
  } else {
    const existing = tabs?.tabs.find((t) => matchesService((t.url ?? '').toLowerCase()))
    if (existing) {
      await browser.switchTab(existing.id)
      await browser.open(searchUrl)
    } else {
      await browser.newTab(searchUrl)
    }
  }

  const queryWords = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ''))
    .filter((w) => w.length >= 3 && w !== 'live')
  const findExpr = isMusic
    ? buildFindYoutubeMusicExpr(queryWords, targetIndex)
    : buildFindVideoExpr(queryWords, targetIndex, preferLive)

  const deadline = Date.now() + 15000
  let video: VideoCandidate | null = null
  while (Date.now() < deadline) {
    const res = await browser
      .evalInPage<{ ready: boolean; video: VideoCandidate | null }>(findExpr)
      .catch(() => null)
    if (res?.video) {
      video = res.video
      break
    }
    await new Promise((r) => setTimeout(r, 500))
  }

  if (!video) {
    logLine('skill', `youtube_search_and_play NOT_FOUND service=${isMusic ? 'music' : 'youtube'} query="${query}"`)
    return {
      ok: false,
      message: `Opened ${serviceLabel} search for "${query}", but could not find a playable result.`
    }
  }

  const watchUrlObj = new URL(video.href, `${baseOrigin}/`)
  if (startSeconds > 0) {
    watchUrlObj.searchParams.set('t', `${startSeconds}s`)
  }
  const watchUrl = watchUrlObj.toString()
  logLine(
    'skill',
    `youtube_search_and_play MATCH service=${isMusic ? 'music' : 'youtube'} title="${video.title}" url="${watchUrl}" start=${startSeconds}`
  )
  const snap = await browser.open(watchUrl)
  if (!snap.url.includes('/watch')) {
    logLine('skill', `youtube_search_and_play OPEN_FAILED url="${snap.url}"`)
    return {
      ok: false,
      message: `Tried to open "${video.title}" on ${serviceLabel}, but ended up on ${snap.url} instead.`
    }
  }

  const playState = await browser
    .evalInPage<{ hasVideo: boolean; paused: boolean; adShowing: boolean }>(`(async () => {
      const v = document.querySelector('video');
      if (!v) return { hasVideo: false, paused: true, adShowing: false };
      const adShowing = Boolean(document.querySelector('.ad-showing'));
      if (!adShowing && ${startSeconds} > 0 && Math.abs(v.currentTime - ${startSeconds}) > 2) {
        v.currentTime = ${startSeconds};
      }
      if (v.paused) {
        try { await v.play(); } catch {}
      }
      return { hasVideo: true, paused: v.paused, adShowing };
    })()`)
    .catch(() => ({ hasVideo: false, paused: true, adShowing: false }))

  logLine(
    'skill',
    `youtube_search_and_play OPENED service=${isMusic ? 'music' : 'youtube'} url="${snap.url}" hasVideo=${playState.hasVideo} paused=${playState.paused} ad=${playState.adShowing} start=${startSeconds}`
  )
  const shortTitle = video.title.slice(0, 60)
  const atSuffix =
    startSeconds > 0
      ? playState.adShowing
        ? ` (starts at ${formatSeconds(startSeconds)} after the ad)`
        : ` from ${formatSeconds(startSeconds)}`
      : ''
  if (playState.hasVideo && playState.paused) {
    return {
      ok: true,
      message: `Opened "${shortTitle}" on ${serviceLabel}${atSuffix} (click Play if autoplay was blocked).`
    }
  }
  return { ok: true, message: `Playing "${shortTitle}" on ${serviceLabel}${atSuffix}.` }
}

export const youtubeSkills: Record<string, SkillDefinition> = {
  youtube_search_and_play: {
    name: 'youtube_search_and_play',
    description:
      'ONLY for YouTube (youtube.com) or YouTube Music (music.youtube.com). Args: { query, service?, index?, start_seconds? }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200),
      service: z.enum(['youtube', 'music']).optional(),
      index: z.number().int().min(1).max(8).optional(),
      start_seconds: z.number().int().min(0).max(86400).optional()
    }),
    run: async (args, ctx) => {
      return await runYoutubeSearchAndPlay(
        ctx.browser,
        {
          query: String(args.query ?? ''),
          service: args.service as 'youtube' | 'music' | undefined,
          index: typeof args.index === 'number' ? args.index : undefined,
          start_seconds: typeof args.start_seconds === 'number' ? args.start_seconds : undefined
        },
        ctx.userCommand
      )
    }
  },
  youtube_player_control: {
    name: 'youtube_player_control',
    description:
      'Control the active YouTube video player directly (seek to a timestamp, play, pause, mute, or unmute). Args: { action, seconds?, timestamp? }.',
    argsSchema: z.object({
      action: z.enum(['seek', 'play', 'pause', 'next', 'previous', 'mute', 'unmute']),
      seconds: z.number().min(0).max(86400).optional(),
      timestamp: z.string().trim().min(1).max(32).optional()
    }),
    run: async (args, ctx) => {
      const action = args.action as YoutubePlayerAction
      const seconds =
        typeof args.seconds === 'number'
          ? args.seconds
          : typeof args.timestamp === 'string'
            ? (parseTimestampSeconds(args.timestamp) ?? undefined)
            : undefined
      const outcome = await runYoutubePlayerControl(ctx.browser, action, seconds)
      return outcome.result
    }
  }
}
