import { discordSkills } from './discord'
import { excalidrawSkills } from './excalidraw'
import { gdriveSkills } from './gdrive'
import type { SkillContext, SkillDefinition, SkillResult } from './helpers'
import { mediaSkills } from './media'
import { sarvamSkills } from './sarvam'
import { whatsappSkills } from './whatsapp'

export type { SkillContext, SkillDefinition, SkillResult }

export const SKILLS: Record<string, SkillDefinition> = {
  ...discordSkills,
  ...excalidrawSkills,
  ...gdriveSkills,
  ...mediaSkills,
  ...sarvamSkills,
  ...whatsappSkills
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
  if (skill.argsSchema) {
    const parsed = skill.argsSchema.safeParse(args)
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
        .join('; ')
      return { ok: false, message: `Invalid arguments for ${name} — ${detail}.` }
    }
    return await skill.run(parsed.data, ctx)
  }
  return await skill.run(args, ctx)
}

export function listSkillSummaries(): string {
  return Object.values(SKILLS)
    .map((s) => `${s.name}: ${s.description}`)
    .join(' | ')
}
