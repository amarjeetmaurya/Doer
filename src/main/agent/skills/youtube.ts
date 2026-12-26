import { logLine } from '../../core/logger'
import type { SkillDefinition } from './helpers'

interface VideoCandidate {
  href: string
  title: string
}

function buildFindVideoExpr(queryWords: string[]): string {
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
      candidates.push({ href, title });
      if (candidates.length >= 6) break;
    }
    if (candidates.length === 0) return { ready: true, video: null };
    const preferred = words.length
      ? candidates.find((c) => words.some((w) => c.title.toLowerCase().includes(w)))
      : null;
    return { ready: true, video: preferred || candidates[0] };
  })()`
}

export const youtubeSkills: Record<string, SkillDefinition> = {
  youtube_search_and_play: {
    name: 'youtube_search_and_play',
    description: 'Search YouTube for a query and play the first matching video. Args: { query }.',
    run: async (args, ctx) => {
      const query = String(args.query ?? '').trim()
      if (!query) {
        return { ok: false, message: 'youtube_search_and_play requires "query".' }
      }

      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      await ctx.browser.newTab(searchUrl)

      const queryWords = query
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9]/g, ''))
        .filter((w) => w.length >= 3)
      const findExpr = buildFindVideoExpr(queryWords)

      const deadline = Date.now() + 10000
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
