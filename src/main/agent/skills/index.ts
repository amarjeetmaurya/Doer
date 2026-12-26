import { discordSkills } from './discord'
import type { SkillContext, SkillDefinition, SkillResult } from './helpers'
import { sarvamSkills } from './sarvam'
import { youtubeSkills } from './youtube'

export type { SkillContext, SkillDefinition, SkillResult }

export const SKILLS: Record<string, SkillDefinition> = {
  ...discordSkills,
  ...sarvamSkills,
  ...youtubeSkills
}

export async function runSkill(
  name: string,
  args: Record<string, unknown>,
  ctx: SkillContext
): Promise<SkillResult> {
  const skill = SKILLS[name]
  if (!skill) {
    return {
      ok: false,
      message: `Unknown skill "${name}". Available: ${Object.keys(SKILLS).join(', ')}.`
    }
  }
  return await skill.run(args, ctx)
}

export function listSkillSummaries(): string {
  return Object.values(SKILLS)
    .map((s) => `${s.name}: ${s.description}`)
    .join(' | ')
}
