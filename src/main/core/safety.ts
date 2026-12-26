// Safety guards inspired by Vani (vani/desktop.py & vani/agent.py), adapted for Linux.

export const RISKY_COMMAND_RE =
  /\b(rm|rmdir|shred|dd|mkfs|fdisk|parted|wipefs|sudo|su|doas|shutdown|reboot|poweroff|systemctl\s+(stop|disable|mask)|kill|pkill|killall|chmod|chown|pacman\s+-R|yay\s+-R|paru\s+-R|pip\s+uninstall|npm\s+(un)?install\s+-g|pnpm\s+(add|remove)\s+-g|git\s+(push|reset\s+--hard|clean)|curl|wget|eval|mktemp)\b/i

export const SECRET_PATH_RE =
  /(^|[\\/])(\.env(\..*)?|\.ssh|id_rsa|id_ed25519|\.aws|\.gnupg|credentials\.json|secrets?\.)/i

export const IRREVERSIBLE_LABEL_RE =
  /\b(send|submit|post|publish|pay|buy|purchase|order|book|checkout|delete|remove|trash|unsubscribe|confirm)\b/i

export interface SafetyCheck {
  needsApproval: boolean
  reason?: string
}

export function checkShellCommand(command: string): SafetyCheck {
  const trimmed = command.trim()
  if (!trimmed) return { needsApproval: false }
  if (SECRET_PATH_RE.test(trimmed)) {
    return {
      needsApproval: true,
      reason: 'Command references a sensitive/secret file path.'
    }
  }
  const match = trimmed.match(RISKY_COMMAND_RE)
  if (match) {
    return {
      needsApproval: true,
      reason: `Risky command keyword detected: "${match[0]}".`
    }
  }
  return { needsApproval: false }
}

export function checkIrreversibleAction(label: string): SafetyCheck {
  const match = label.match(IRREVERSIBLE_LABEL_RE)
  if (match) {
    return {
      needsApproval: true,
      reason: `Action appears irreversible ("${match[0]}").`
    }
  }
  return { needsApproval: false }
}
