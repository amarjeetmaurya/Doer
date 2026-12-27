import { ElectronAPI } from '@electron-toolkit/preload'
import type { LanguagePreference, SupportedLanguageCode } from '../shared/languages'

export type DoerEvent =
  | { type: 'status'; text: string }
  | { type: 'step'; step: number; tool: string; summary: string }
  | {
      type: 'result'
      text: string
      steps: number
      calls: number
      tokens: number
      lang?: SupportedLanguageCode
    }
  | { type: 'error'; text: string }

export interface ApprovalRequest {
  id: number
  title: string
  detail: string
}

export interface DoerApi {
  getStatus: () => Promise<{ hasApiKey: boolean; sessionCalls: number; sessionTokens: number }>
  run: (
    command: string,
    language?: LanguagePreference
  ) => Promise<{ ok: boolean; text: string; sessionCalls?: number; sessionTokens?: number }>
  stop: () => Promise<{ stopped: boolean }>
  transcribe: (
    audioBytes: Uint8Array,
    mimeType: string,
    language?: LanguagePreference
  ) => Promise<{ transcript: string; languageCode: SupportedLanguageCode | null }>
  speak: (
    text: string,
    languageCode?: SupportedLanguageCode | null
  ) => Promise<{ audioBase64: string }>
  respondApproval: (id: number, approved: boolean) => Promise<void>
  onEvent: (callback: (event: DoerEvent) => void) => () => void
  onApproval: (callback: (req: ApprovalRequest) => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      doer: DoerApi
    }
  }
}
