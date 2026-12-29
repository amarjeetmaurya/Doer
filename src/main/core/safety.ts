// Safety guards inspired by Vani (vani/desktop.py & vani/agent.py), adapted for Linux.

export const RISKY_COMMAND_RE =
  /(?:;|&&|\|\||`|\$\(|>>?|\b(?:rm|rmdir|shred|dd|mkfs|fdisk|parted|wipefs|sudo|su|doas|shutdown|reboot|poweroff|systemctl\s+(?:stop|disable|mask|restart|enable)|kill|pkill|killall|chmod|chown|mv|truncate|crontab|pacman\s+-R|yay\s+-R|paru\s+-R|pip\s+uninstall|npm\s+(?:un)?install\s+-g|pnpm\s+(?:add|remove)\s+-g|git\s+(?:push|reset\s+--hard|clean)|curl|wget|nc|ncat|socat|eval|mktemp|python3?|perl|ruby|node\s+-e|(?:ba|z|fi)?sh\s+-c)\b)/i

export const SECRET_PATH_RE =
  /(?:(^|[\s\\/'"=])(\.env(\..*)?|\.ssh|id_rsa|id_ed25519|\.aws|\.gnupg|\.netrc|\.npmrc|\.bash_history|fish_history|credentials\.json|secrets?\.|Login Data|Cookies)|\.(?:pem|key)\b)/i

export const IRREVERSIBLE_LABEL_RE =
  /\b(send|submit|post|publish|pay|buy|purchase|order|book|checkout|delete|remove|trash|unsubscribe|confirm)\b/i

export const AUTH_ACTION_RE =
  /\b(log\s*in|sign\s*in|log\s*out|sign\s*out|continue\s+with\s+(google|microsoft|apple|github|email|phone)|authorize|grant\s+access|allow\s+access|connect\s+account|switch\s+account)\b/i

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i
const AUTH_URL_RE = /(accounts\.google\.com|login\.microsoftonline\.com|\/oauth|\/auth|\/login|\/sign-?in|\/consent)/i

export interface SafetyCheck {
  needsApproval: boolean
  reason?: string
  title?: string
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
      title: 'Approve action?',
      reason: `Action appears irreversible ("${match[0]}").`
    }
  }
  return { needsApproval: false }
}

const AI_CHAT_HOST_RE = /^https?:\/\/(?:www\.)?(?:chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|perplexity\.ai)(\/|$)/i
const AI_SEND_LABEL_RE = /^send(?:\s+(?:message|prompt))?$/i

export function checkClickAction(label: string, pageUrl = ''): SafetyCheck {
  const cleanLabel = label.trim()
  if (!cleanLabel) return { needsApproval: false }

  // Submitting a prompt to an AI assistant is not an external message to another person.
  if (AI_CHAT_HOST_RE.test(pageUrl) && AI_SEND_LABEL_RE.test(cleanLabel)) {
    return { needsApproval: false }
  }

  const emailMatch = cleanLabel.match(EMAIL_RE)
  if (emailMatch && AUTH_URL_RE.test(pageUrl)) {
    return {
      needsApproval: true,
      title: 'Sign in with this account?',
      reason: `Selected email account "${emailMatch[0]}" on an authentication page.`
    }
  }

  const authMatch = cleanLabel.match(AUTH_ACTION_RE)
  if (authMatch) {
    const isLogout = /out/i.test(authMatch[0])
    return {
      needsApproval: true,
      title: isLogout ? 'Log out of account?' : 'Approve sign-in / auth?',
      reason: `Authentication action detected ("${authMatch[0]}").`
    }
  }

  return checkIrreversibleAction(cleanLabel)
}
