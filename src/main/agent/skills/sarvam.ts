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
    run: async (args, ctx) => {
      const section = String(args.section ?? '').trim()
      if (!section) {
        return { ok: false, message: 'sarvam_open_section requires "section".' }
      }

      await ensureSiteTab(ctx.browser, 'indus.sarvam.ai', 'https://indus.sarvam.ai')
      const res = await waitForMatch(
        ctx.browser,
        (items) => findElementIdByText(items, section),
        6000,
        500
      )
      if (!res.match) {
        return { ok: false, message: `Opened Sarvam dashboard, but could not find "${section}".` }
      }

      await ctx.browser.click(res.match.id)
      logLine('skill', `sarvam_open_section OPENED="${res.match.label}"`)
      return { ok: true, message: `Opened "${res.match.label}" in Sarvam dashboard.` }
    }
  },

  sarvam_get_credits: {
    name: 'sarvam_get_credits',
    description: 'Read remaining API credits from the Sarvam dashboard.',
    run: async (_args, ctx) => {
      await ensureSiteTab(ctx.browser, 'indus.sarvam.ai', 'https://indus.sarvam.ai')
      const res = await waitForMatch(
        ctx.browser,
        (items) => findElementIdByText(items, 'Credits'),
        6000,
        500
      )
      if (res.match) {
        logLine('skill', `sarvam_get_credits FOUND="${res.match.label}"`)
        return { ok: true, message: `Sarvam balance shows: ${res.match.label}.` }
      }
      const text = await ctx.browser.readText()
      const m = text.match(/([\d,]+\s*credits?|₹\s*[\d,]+(?:\.\d+)?)/i)
      if (m) {
        return { ok: true, message: `Sarvam balance: ${m[1]}.` }
      }
      return { ok: false, message: 'Could not read Sarvam credits on screen.' }
    }
  }
}
