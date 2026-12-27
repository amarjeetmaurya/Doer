import { config as loadEnv } from 'dotenv'
import { resolve } from 'node:path'
import { logLine } from '../core/logger'
import {
  normalizeLanguageCode,
  type LanguagePreference,
  type SupportedLanguageCode
} from '../../shared/languages'

loadEnv({ path: resolve(process.cwd(), '.env') })

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface SarvamUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
}

export interface ChatCompletionResult {
  message: ChatMessage
  finishReason?: string
  usage?: SarvamUsage
}

const DEFAULT_BASE_URL = 'https://api.sarvam.ai/v2'
const DEFAULT_MODEL = 'sarvam-105b-conversations'
const REQUEST_TIMEOUT_MS = 30000

function withTimeout(signal?: AbortSignal, timeoutMs = REQUEST_TIMEOUT_MS): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export class SarvamClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly model: string
  private readonly maxSessionCalls: number
  public sessionCalls = 0
  public sessionTokens = 0

  constructor(options?: {
    apiKey?: string
    baseUrl?: string
    model?: string
    maxSessionCalls?: number
  }) {
    this.apiKey = options?.apiKey ?? process.env.SARVAM_API_KEY ?? ''
    this.baseUrl = (options?.baseUrl ?? process.env.SARVAM_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/$/, '')
    this.model = options?.model ?? process.env.SARVAM_LLM_MODEL ?? DEFAULT_MODEL
    this.maxSessionCalls = options?.maxSessionCalls ?? 120
  }

  hasApiKey(): boolean {
    return Boolean(this.apiKey && this.apiKey !== 'your_api_key_here')
  }

  async chatCompletions(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    signal?: AbortSignal
  ): Promise<ChatCompletionResult> {
    if (!this.hasApiKey()) {
      throw new Error('SARVAM_API_KEY is missing or still set to the placeholder in .env.')
    }
    if (this.sessionCalls >= this.maxSessionCalls) {
      throw new Error(
        `Session API call guard reached (${this.maxSessionCalls} calls). Restart app to reset.`
      )
    }

    this.sessionCalls++

    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      temperature: 0.2,
      max_tokens: 1024,
      stream: false
    }
    if (this.model === 'sarvam-105b' && process.env.SARVAM_REASONING_EFFORT) {
      body.reasoning_effort = process.env.SARVAM_REASONING_EFFORT
    }
    if (tools && tools.length > 0) {
      body.tools = tools
      body.tool_choice = 'auto'
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: withTimeout(signal)
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Sarvam API ${res.status}: ${errText.slice(0, 300)}`)
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: ChatMessage & { reasoning_content?: string | null }
        finish_reason?: string
      }>
      usage?: SarvamUsage
    }

    const choice = data.choices?.[0]
    const message = choice?.message
    if (!message) {
      throw new Error('Sarvam API returned no message choice.')
    }
    const finishReason = choice?.finish_reason ?? ''
    const hasTools = Boolean(message.tool_calls?.length)
    const reasoningLen = message.reasoning_content?.length ?? 0
    if (data.usage?.total_tokens) {
      this.sessionTokens += data.usage.total_tokens
    }
    logLine(
      'llm',
      `finish=${finishReason} tools=${hasTools ? message.tool_calls!.length : 0} contentLen=${(message.content ?? '').length} reasoningLen=${reasoningLen} outTok=${data.usage?.completion_tokens ?? 0} totalTok=${data.usage?.total_tokens ?? 0}`
    )
    return { message, finishReason, usage: data.usage }
  }

  /**
   * Saaras v4 Speech-to-Text (REST, supports Hindi/English/Hinglish code-mix up to 30s).
   */
  async transcribeAudio(
    audioBytes: Uint8Array,
    mimeType = 'audio/webm',
    languageCode: LanguagePreference = 'auto',
    signal?: AbortSignal
  ): Promise<{ transcript: string; languageCode: SupportedLanguageCode | null }> {
    if (!this.hasApiKey()) {
      throw new Error('SARVAM_API_KEY is missing or still set to the placeholder in .env.')
    }

    const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm'
    const ext = cleanMime.includes('ogg') ? 'ogg' : cleanMime.includes('wav') ? 'wav' : 'webm'
    const form = new FormData()
    const blob = new Blob([Buffer.from(audioBytes)], { type: cleanMime })
    form.append('file', blob, `command.${ext}`)
    form.append('model', process.env.SARVAM_STT_MODEL ?? 'saaras:v4')
    form.append('mode', process.env.SARVAM_STT_MODE ?? 'codemix')
    if (languageCode && languageCode !== 'auto') {
      form.append('language_code', languageCode)
    }
    form.append(
      'keyterms',
      JSON.stringify([
        'Doer',
        'YouTube',
        'Discord',
        'Sarvam',
        'Sarvam AI',
        'general-chat',
        'general chat',
        'lofi',
        'lofi hip hop',
        'Hi',
        'Hello',
        'DM',
        'We write code',
        'Chai aur Code',
        'GitHub',
        'VS Code',
        'Ghostty',
        'scroll',
        'fast scroll',
        'slow scroll'
      ])
    )

    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: {
        'api-subscription-key': this.apiKey
      },
      body: form,
      signal: withTimeout(signal)
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Saaras STT ${res.status}: ${errText.slice(0, 300)}`)
    }

    const data = (await res.json()) as { transcript?: string; language_code?: string }
    const transcript = String(data.transcript ?? '').trim()
    const detected = normalizeLanguageCode(data.language_code)
    logLine(
      'stt',
      `mime=${cleanMime} bytes=${audioBytes.byteLength} reqLang=${languageCode} detected=${detected ?? 'none'} transcript="${transcript}"`
    )
    return { transcript, languageCode: detected }
  }

  /**
   * Bulbul v4 Flash Text-to-Speech (REST, returns base64-encoded audio).
   */
  async synthesizeSpeech(
    text: string,
    languageCode?: SupportedLanguageCode | null,
    signal?: AbortSignal
  ): Promise<string> {
    if (!this.hasApiKey()) {
      throw new Error('SARVAM_API_KEY is missing or still set to the placeholder in .env.')
    }

    const clean = text.replace(/[*_`#]/g, '').trim().slice(0, 220)
    if (!clean) return ''

    const targetLang =
      normalizeLanguageCode(languageCode) ??
      normalizeLanguageCode(process.env.SARVAM_TTS_LANG) ??
      'hi-IN'

    const res = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: {
        'api-subscription-key': this.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        text: clean,
        target_language_code: targetLang,
        model: process.env.SARVAM_TTS_MODEL ?? 'bulbul:v4-flash',
        speaker: process.env.SARVAM_TTS_SPEAKER ?? 'shubh_enhi_ads',
        speech_sample_rate: 22050,
        output_audio_codec: 'mp3',
        pace: 1.05,
        enable_preprocessing: true
      }),
      signal: withTimeout(signal)
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Bulbul TTS ${res.status}: ${errText.slice(0, 300)}`)
    }

    const data = (await res.json()) as { audios?: string[] }
    const b64 = data.audios?.[0] ?? ''
    logLine('tts', `lang=${targetLang} len=${b64.length} prefix="${b64.slice(0, 12)}"`)
    return b64
  }
}
