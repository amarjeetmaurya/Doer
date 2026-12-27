import { z } from 'zod'
import { logLine } from '../../core/logger'
import type { SkillDefinition } from './helpers'

interface VideoCandidate {
  href: string
  title: string
}

function buildFindVideoExpr(queryWords: string[], targetIndex: number, preferLive: boolean): string {
  const wordsJson = JSON.stringify(queryWords)
  return `(() => {
    if (!location.href.includes('youtube.com/results')) return { ready: false, video: null };
    const words = ${wordsJson};
    const adSel = 'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer, [is-promoted]';
    const anchors = Array.from(document.querySelectorAll('ytd-video-renderer a#video-title[href^="/watch?"]'));
    const candidates = [];
    for (const a of anchors) {
      if (a.closest(adSel)) continue;
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/watch?')) continue;
      const title = (a.getAttribute('title') || a.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!title) continue;
      const card = a.closest('ytd-video-renderer');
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

export const youtubeSkills: Record<string, SkillDefinition> = {
  youtube_search_and_play: {
    name: 'youtube_search_and_play',
    description: 'Search YouTube and play the matching video or livestream (1-based index, default 1). Args: { query, index? }.',
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200),
      index: z.number().int().min(1).max(8).optional()
    }),
    run: async (args, ctx) => {
      const query = String(args.query ?? '').trim()
      if (!query) {
        return { ok: false, message: 'youtube_search_and_play requires "query".' }
      }
      const rawIdx = Number(args.index ?? 1)
      const targetIndex = Number.isFinite(rawIdx) && rawIdx >= 1 ? Math.min(Math.floor(rawIdx), 8) : 1
      const preferLive = /\blive\b/i.test(query)

      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      const tabs = await ctx.browser.listTabs().catch(() => null)
      const active = tabs?.tabs.find((t) => t.id === tabs.active)
      if ((active?.url ?? '').toLowerCase().includes('youtube.com')) {
        await ctx.browser.open(searchUrl)
      } else {
        await ctx.browser.newTab(searchUrl)
      }

      const queryWords = query
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9]/g, ''))
        .filter((w) => w.length >= 3 && w !== 'live')
      const findExpr = buildFindVideoExpr(queryWords, targetIndex, preferLive)

      const deadline = Date.now() + 12000
      let video: VideoCandidate | null = null
      while (Date.now() < deadline) {
        const res = await ctx.browser
          .evalInPage<{ ready: boolean; video: VideoCandidate | null }>(findExpr)
          .catch(() => null)
        if (res?.video) {
          video = res.video
          break
        }
        await new Promise((r) => setTimeout(r, 500))
      }

      if (!video) {
        logLine('skill', `youtube_search_and_play NOT_FOUND query="${query}"`)
        return {
          ok: false,
          message: `Opened YouTube search for "${query}", but could not find an organic video result to play.`
        }
      }

      const watchUrl = new URL(video.href, 'https://www.youtube.com').toString()
      logLine('skill', `youtube_search_and_play MATCH title="${video.title}" url="${watchUrl}"`)
      const snap = await ctx.browser.open(watchUrl)
      if (!snap.url.includes('/watch')) {
        logLine('skill', `youtube_search_and_play OPEN_FAILED url="${snap.url}"`)
        return {
          ok: false,
          message: `Tried to open "${video.title}", but ended up on ${snap.url} instead of a video page.`
        }
      }

      const playState = await ctx.browser
        .evalInPage<{ hasVideo: boolean; paused: boolean }>(`(async () => {
          const v = document.querySelector('video');
          if (!v) return { hasVideo: false, paused: true };
          if (v.paused) {
            try { await v.play(); } catch {}
          }
          return { hasVideo: true, paused: v.paused };
        })()`)
        .catch(() => ({ hasVideo: false, paused: true }))

      logLine('skill', `youtube_search_and_play OPENED url="${snap.url}" hasVideo=${playState.hasVideo} paused=${playState.paused}`)
      const shortTitle = video.title.slice(0, 60)
      if (playState.hasVideo && playState.paused) {
        return {
          ok: true,
          message: `Opened "${shortTitle}" on YouTube (click Play if autoplay was blocked).`
        }
      }
      return { ok: true, message: `Playing "${shortTitle}" on YouTube.` }
    }
  }
}
