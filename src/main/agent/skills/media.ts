import { z } from 'zod'
import { ChromeBridge } from '../../browser/chrome-bridge'
import type { BrowserDriver, BrowserTabInfo } from '../../browser/snapshot'
import { logLine } from '../../core/logger'
import type { SkillDefinition, SkillResult } from './helpers'
import { runSpotifyPlayerControl, runSpotifySearchAndPlay } from './spotify'
import {
  parseTimestampSeconds,
  runYoutubePlayerControl,
  runYoutubeSearchAndPlay,
  type YoutubePlayerAction
} from './youtube'

export type SupportedMediaPlatform = 'youtube' | 'youtube_music' | 'spotify'
export type MediaPlatformArg = 'auto' | SupportedMediaPlatform
export type MediaControlAction = 'play' | 'pause' | 'seek' | 'next' | 'previous' | 'mute' | 'unmute'

let lastMediaPlatform: SupportedMediaPlatform | null = null

const PROBE_PLAYING_JS = `(() => {
  if (/(^|\\.)open\\.spotify\\.com$/i.test(location.hostname)) {
    const btn = document.querySelector('[data-testid="control-button-playpause"]');
    return /\\bpause\\b/i.test(btn?.getAttribute('aria-label') || '');
  }
  if (/(^|\\.)youtube\\.com$/i.test(location.hostname)) {
    const v = document.querySelector('video');
    return Boolean(v && !v.paused && !v.ended);
  }
  return false;
})()`

const UNSUPPORTED_PLATFORM_RE =
  /\b(jiosaavn|saavn|gaana|soundcloud|apple\s+music|amazon\s+music|wynk|tidal|deezer|pandora)\b/i
const SPOTIFY_RE = /\b(spotify|soptify|spotfy)\b/i
const YOUTUBE_MUSIC_RE = /\byoutube\s+music\b|\byt\s+music\b|\bmusic\.youtube\.com\b/i
const YOUTUBE_RE = /\byoutube\b|\byt\b/i
const META_TOPIC_RE =
  /\b(tutorial|clone|review|course|guide|api|vs|versus|alternative|comparison|error|fix|news|explained|history|how\s+to)\b/i

function tabPlatform(url?: string): SupportedMediaPlatform | null {
  const low = (url ?? '').toLowerCase()
  if (low.includes('open.spotify.com')) return 'spotify'
  if (low.includes('music.youtube.com')) return 'youtube_music'
  if (low.includes('youtube.com')) return 'youtube'
  return null
}

function detectPlatformFromText(text: string): SupportedMediaPlatform | null {
  if (!text) return null
  if (SPOTIFY_RE.test(text)) return 'spotify'
  if (YOUTUBE_MUSIC_RE.test(text)) return 'youtube_music'
  if (YOUTUBE_RE.test(text)) return 'youtube'
  return null
}

function findTabForPlatform(
  tabs: BrowserTabInfo[],
  platform: SupportedMediaPlatform
): BrowserTabInfo | undefined {
  if (platform === 'youtube_music') {
    return tabs.find((t) => tabPlatform(t.url) === 'youtube_music')
  }
  if (platform === 'spotify') {
    return tabs.find((t) => tabPlatform(t.url) === 'spotify')
  }
  return (
    tabs.find((t) => tabPlatform(t.url) === 'youtube' && /\/watch/i.test(t.url ?? '')) ??
    tabs.find((t) => tabPlatform(t.url) === 'youtube')
  )
}

async function resolveMediaPlatform(
  browser: BrowserDriver,
  requested: MediaPlatformArg,
  userCommand: string,
  mode: 'play' | 'control',
  query?: string
): Promise<
  | { platform: SupportedMediaPlatform; targetTabId?: number; reason: string; error?: undefined }
  | { platform?: undefined; error: string }
> {
  const combined = `${query ?? ''} ${userCommand}`.trim()

  if (requested !== 'auto') {
    return { platform: requested, reason: 'explicit' }
  }

  // Never silently substitute YouTube for an unsupported music platform.
  const unsupported = !META_TOPIC_RE.test(combined)
    ? combined.match(UNSUPPORTED_PLATFORM_RE)?.[1]
    : undefined
  if (unsupported) {
    return {
      error: `Platform "${unsupported}" is not built into media_play yet. Open "${unsupported}" directly in a new tab with browser_new_tab (or search Google for its URL) and act on that site — do NOT substitute YouTube.`
    }
  }

  const fromText = detectPlatformFromText(userCommand)
  if (fromText) {
    return { platform: fromText, reason: 'command' }
  }

  const list = await browser.listTabs().catch(() => null)
  const tabs = list?.tabs ?? []
  const active = tabs.find((t) => t.id === list?.active)
  const activePlat = tabPlatform(active?.url)

  // For playback controls ("play next song", "pause", "mute"), probe ALL open media tabs
  // in the background (no tab switching) to find whichever platform is actually playing right now.
  if (mode === 'control' && browser instanceof ChromeBridge && browser.isConnected()) {
    const mediaTabs = tabs
      .map((t) => ({ tab: t, platform: tabPlatform(t.url) }))
      .filter((x): x is { tab: BrowserTabInfo; platform: SupportedMediaPlatform } => x.platform !== null)

    if (mediaTabs.length > 0) {
      const probed = await Promise.all(
        mediaTabs.map(async (entry) => ({
          ...entry,
          playing: Boolean(await browser.evalInPage<boolean>(PROBE_PLAYING_JS, entry.tab.id).catch(() => false))
        }))
      )
      const playingTabs = probed.filter((p) => p.playing)
      if (playingTabs.length > 0) {
        const chosen =
          playingTabs.find((p) => p.tab.id === list?.active) ??
          (lastMediaPlatform ? playingTabs.find((p) => p.platform === lastMediaPlatform) : undefined) ??
          playingTabs[0]
        return {
          platform: chosen.platform,
          targetTabId: chosen.tab.id,
          reason: `playing(${playingTabs.length})`
        }
      }
    }
  }

  if (activePlat) {
    return { platform: activePlat, targetTabId: active?.id, reason: 'active-tab' }
  }

  if (lastMediaPlatform) {
    const lastTab = findTabForPlatform(tabs, lastMediaPlatform)
    if (lastTab) {
      return { platform: lastMediaPlatform, targetTabId: lastTab.id, reason: 'last-used' }
    }
  }

  if (tabs.length) {
    const anyMedia =
      tabs.find((t) => tabPlatform(t.url) === 'spotify') ??
      tabs.find((t) => tabPlatform(t.url) === 'youtube_music') ??
      tabs.find((t) => tabPlatform(t.url) === 'youtube')
    const detected = tabPlatform(anyMedia?.url)
    if (detected) {
      return { platform: detected, targetTabId: anyMedia?.id, reason: 'open-tab' }
    }
  }

  if (mode === 'control') {
    return { error: 'No open YouTube, YouTube Music, or Spotify tab found.' }
  }
  return { platform: 'youtube', reason: 'default' }
}

export async function runMediaPlay(
  browser: BrowserDriver,
  args: {
    query?: string
    platform?: MediaPlatformArg
    index?: number
    start_seconds?: number
  },
  userCommand = ''
): Promise<SkillResult> {
  const requested: MediaPlatformArg = args.platform ?? 'auto'
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  const resolved = await resolveMediaPlatform(browser, requested, userCommand, 'play', query)
  if (!resolved.platform) {
    logLine('skill', `media_play UNSUPPORTED req=${requested} query="${query}"`)
    return { ok: false, message: resolved.error }
  }

  const { platform, reason } = resolved
  logLine('skill', `media_play ROUTE platform=${platform} req=${requested} via=${reason} query="${query}"`)

  if (platform === 'spotify') {
    const res = await runSpotifySearchAndPlay(browser, {
      query: query || undefined,
      index: args.index
    })
    if (res.ok) lastMediaPlatform = 'spotify'
    return res
  }

  if (!query) {
    return { ok: false, message: 'media_play requires "query" for YouTube and YouTube Music.' }
  }

  const res = await runYoutubeSearchAndPlay(
    browser,
    {
      query,
      service: platform === 'youtube_music' ? 'music' : 'youtube',
      index: args.index,
      start_seconds: args.start_seconds
    },
    userCommand
  )
  if (res.ok) lastMediaPlatform = platform
  return res
}

export async function runMediaControl(
  browser: BrowserDriver,
  args: {
    action: MediaControlAction
    platform?: MediaPlatformArg
    seconds?: number
    timestamp?: string
  },
  userCommand = ''
): Promise<SkillResult> {
  const requested: MediaPlatformArg = args.platform ?? 'auto'
  const resolved = await resolveMediaPlatform(browser, requested, userCommand, 'control')
  if (!resolved.platform) {
    logLine('skill', `media_control NO_TARGET req=${requested} action=${args.action}`)
    return { ok: false, message: resolved.error }
  }

  const { platform, targetTabId, reason } = resolved
  logLine(
    'skill',
    `media_control ROUTE platform=${platform} req=${requested} via=${reason} action=${args.action}`
  )

  if (platform === 'spotify') {
    if (args.action === 'seek') {
      return {
        ok: false,
        message: 'Seeking to a timestamp is only supported on YouTube and YouTube Music right now.'
      }
    }
    const res = await runSpotifyPlayerControl(browser, args.action)
    if (res.ok) lastMediaPlatform = 'spotify'
    return res
  }

  // Ensure the target YouTube / YouTube Music tab is active before running player controls.
  const list = await browser.listTabs().catch(() => null)
  if (list) {
    const active = list.tabs.find((t) => t.id === list.active)
    const desiredId =
      targetTabId ?? (tabPlatform(active?.url) === platform ? active?.id : findTabForPlatform(list.tabs, platform)?.id)
    if (desiredId === undefined) {
      const label = platform === 'youtube_music' ? 'YouTube Music' : 'YouTube'
      return { ok: false, message: `No open ${label} tab found.` }
    }
    if (desiredId !== list.active) {
      await browser.switchTab(desiredId)
    }
  }

  const seconds =
    typeof args.seconds === 'number'
      ? args.seconds
      : typeof args.timestamp === 'string'
        ? (parseTimestampSeconds(args.timestamp) ?? undefined)
        : undefined
  const outcome = await runYoutubePlayerControl(browser, args.action as YoutubePlayerAction, seconds)
  if (outcome.result.ok) lastMediaPlatform = platform
  return outcome.result
}

export const mediaSkills: Record<string, SkillDefinition> = {
  media_play: {
    name: 'media_play',
    description:
      'Search and play a song/video on YouTube, YouTube Music, or Spotify (verifies playback). Omit query to play the top result of an already-open Spotify search. Args: { query?, platform?: "auto"|"youtube"|"youtube_music"|"spotify", index?, start_seconds? }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200).optional(),
      platform: z.enum(['auto', 'youtube', 'youtube_music', 'spotify']).optional(),
      index: z.number().int().min(1).max(8).optional(),
      start_seconds: z.number().int().min(0).max(86400).optional()
    }),
    run: async (args, ctx) => {
      return await runMediaPlay(
        ctx.browser,
        {
          query: typeof args.query === 'string' ? args.query : undefined,
          platform: args.platform as MediaPlatformArg | undefined,
          index: typeof args.index === 'number' ? args.index : undefined,
          start_seconds: typeof args.start_seconds === 'number' ? args.start_seconds : undefined
        },
        ctx.userCommand
      )
    }
  },
  media_control: {
    name: 'media_control',
    description:
      'Control active media player (play, pause, seek, next, previous, mute, unmute) on YouTube, YouTube Music, or Spotify without accidental toggles. Args: { action, platform?: "auto"|"youtube"|"youtube_music"|"spotify", seconds?, timestamp? }.',
    argsSchema: z.object({
      action: z.enum(['play', 'pause', 'seek', 'next', 'previous', 'mute', 'unmute']),
      platform: z.enum(['auto', 'youtube', 'youtube_music', 'spotify']).optional(),
      seconds: z.number().min(0).max(86400).optional(),
      timestamp: z.string().trim().min(1).max(32).optional()
    }),
    run: async (args, ctx) => {
      return await runMediaControl(
        ctx.browser,
        {
          action: args.action as MediaControlAction,
          platform: args.platform as MediaPlatformArg | undefined,
          seconds: typeof args.seconds === 'number' ? args.seconds : undefined,
          timestamp: typeof args.timestamp === 'string' ? args.timestamp : undefined
        },
        ctx.userCommand
      )
    }
  }
}
