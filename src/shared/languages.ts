export type SupportedLanguageCode =
  | 'hi-IN'
  | 'bn-IN'
  | 'gu-IN'
  | 'kn-IN'
  | 'ml-IN'
  | 'mr-IN'
  | 'od-IN'
  | 'pa-IN'
  | 'ta-IN'
  | 'te-IN'
  | 'en-IN'

export type LanguagePreference = 'auto' | SupportedLanguageCode

export interface LanguageOption {
  code: LanguagePreference
  label: string
  nativeLabel: string
  shortLabel: string
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { code: 'auto', label: 'Auto-detect', nativeLabel: 'Auto', shortLabel: 'Auto' },
  { code: 'en-IN', label: 'English', nativeLabel: 'English', shortLabel: 'English' },
  { code: 'hi-IN', label: 'Hindi', nativeLabel: 'हिन्दी', shortLabel: 'हिन्दी' },
  { code: 'bn-IN', label: 'Bengali', nativeLabel: 'বাংলা', shortLabel: 'বাংলা' },
  { code: 'gu-IN', label: 'Gujarati', nativeLabel: 'ગુજરાતી', shortLabel: 'ગુજરાતી' },
  { code: 'kn-IN', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', shortLabel: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'Malayalam', nativeLabel: 'മലയാളം', shortLabel: 'മലയാളം' },
  { code: 'mr-IN', label: 'Marathi', nativeLabel: 'मराठी', shortLabel: 'मराठी' },
  { code: 'od-IN', label: 'Odia', nativeLabel: 'ଓଡ଼ିଆ', shortLabel: 'ଓଡ଼ିଆ' },
  { code: 'pa-IN', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', shortLabel: 'ਪੰਜਾਬੀ' },
  { code: 'ta-IN', label: 'Tamil', nativeLabel: 'தமிழ்', shortLabel: 'தமிழ்' },
  { code: 'te-IN', label: 'Telugu', nativeLabel: 'తెలుగు', shortLabel: 'తెలుగు' }
] as const

const SUPPORTED_SET = new Set<string>(
  LANGUAGE_OPTIONS.filter((l) => l.code !== 'auto').map((l) => l.code)
)

const OPTION_BY_CODE = new Map<LanguagePreference, LanguageOption>(
  LANGUAGE_OPTIONS.map((l) => [l.code, l])
)

export function getLanguageOption(code: LanguagePreference): LanguageOption {
  return OPTION_BY_CODE.get(code) ?? LANGUAGE_OPTIONS[0]
}

export function normalizeLanguageCode(raw?: string | null): SupportedLanguageCode | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed === 'or-IN') return 'od-IN'
  if (SUPPORTED_SET.has(trimmed)) return trimmed as SupportedLanguageCode
  return null
}

export function isLanguagePreference(raw?: string | null): raw is LanguagePreference {
  return raw === 'auto' || normalizeLanguageCode(raw) !== null
}

/**
 * Lightweight Unicode script detector so typed Indic-script commands
 * automatically speak back in the matching Bulbul TTS language when set to Auto.
 * Note: Devanagari is shared by Hindi and Marathi; Auto defaults to hi-IN.
 */
export function detectScriptLanguage(text: string): SupportedLanguageCode | null {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN'
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa-IN'
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu-IN'
  if (/[\u0B00-\u0B7F]/.test(text)) return 'od-IN'
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN'
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN'
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn-IN'
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml-IN'
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN'
  return null
}
