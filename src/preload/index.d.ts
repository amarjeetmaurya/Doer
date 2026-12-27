import { ElectronAPI } from '@electron-toolkit/preload'
import type { LanguagePreference, SupportedLanguageCode } from '../shared/languages'
import type { ApprovalRequest, DoerEvent, DoerStatus } from '../shared/ipc'

export type { ApprovalRequest, DoerEvent, DoerStatus }

export interface DoerApi {
  getStatus: () => Promise<DoerStatus>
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
