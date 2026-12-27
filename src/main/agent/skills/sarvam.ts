import { z } from 'zod'
import { logLine } from '../../core/logger'
import {
  ensureSiteTab,
  findElementIdByText,
  waitForMatch,
  type SkillDefinition
} from './helpers'

export const sarvamSkills: Record<string, SkillDefinition> = {
  sarvam_open_section: {
    name: 'sarvam_open_section',
    description: 'Open a sidebar section in Sarvam dashboard (Usage, Logs, Billing, Text to Speech, Voice Cloning, API Keys). Args: { section }.',
    argsSchema: z.object({
      section: z.string().trim().min(1).max(80)
    }),
    run: async (args, ctx) => {
      const section = String(args.section ?? '').trim()
      if (!section) {
        return { ok: false, message: 'sarvam_open_section requires "section".' }
      }

      await ensureSiteTab(ctx.browser, 'indus.sarvam.ai', 'https://indus.sarvam.ai')
      const res = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.toLowerCase().includes('/login')) return { kind: 'login' as const }
          const hit = findElementIdByText(items, section)
          return hit ? { kind: 'hit' as const, hit } : null
        },
        6000,
        500
      )
      if (!res.match) {
        return { ok: false, message: `Opened Sarvam dashboard, but could not find "${section}". Check the page snapshot instead of retrying.` }
      }
      if (res.match.kind === 'login') {
        logLine('skill', 'sarvam_open_section LOGIN_REQUIRED')
        return { ok: false, message: 'Login required — Sarvam is on the login page. Please sign in first.' }
      }

      await ctx.browser.click(res.match.hit.id)
      logLine('skill', `sarvam_open_section OPENED="${res.match.hit.label}"`)
      return { ok: true, message: `Opened "${res.match.hit.label}" in Sarvam dashboard.` }
    }
  },

  sarvam_get_credits: {
    name: 'sarvam_get_credits',
    description: 'Read remaining API credits from the current Sarvam dashboard page.',
    argsSchema: z.object({}),
    run: async (_args, ctx) => {
      await ensureSiteTab(ctx.browser, 'indus.sarvam.ai', 'https://indus.sarvam.ai')
      const res = await waitForMatch(
        ctx.browser,
        (items, url) => {
          if (url.toLowerCase().includes('/login')) return { kind: 'login' as const }
          const hit =
            findElementIdByText(items, 'Credits') ??
            findElementIdByText(items, 'Plan') ??
            findElementIdByText(items, 'Billing')
          return hit ? { kind: 'hit' as const, hit } : null
        },
        4000,
        500
      )
      if (res.match?.kind === 'login') {
        logLine('skill', 'sarvam_get_credits LOGIN_REQUIRED')
        return { ok: false, message: 'Login required — Sarvam is on the login page. Please sign in first.' }
      }
      if (res.match?.kind === 'hit' && /credits|₹/i.test(res.match.hit.label)) {
        logLine('skill', `sarvam_get_credits FOUND="${res.match.hit.label}"`)
        return { ok: true, message: `Sarvam balance shows: ${res.match.hit.label}.` }
      }
      const text = await ctx.browser.readText()
      const m =
        text.match(/([\d,]+\s*credits?)/i) ?? text.match(/(₹\s*[\d,]+(?:\.\d+)?)/)
      if (m) {
        logLine('skill', `sarvam_get_credits TEXT_MATCH="${m[1]}"`)
        return { ok: true, message: `Sarvam balance: ${m[1]}.` }
      }
      const hint =
        res.match?.kind === 'hit'
          ? ` Try clicking [${res.match.hit.id}] "${res.match.hit.label}" from the snapshot.`
          : ' Check the snapshot for a Credits, Plans, or Billing button.'
      return { ok: false, message: `Credits are not visible on the current Sarvam page.${hint}` }
    }
  }
}
