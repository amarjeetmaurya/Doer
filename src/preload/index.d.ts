import { ElectronAPI } from '@electron-toolkit/preload'
import type { LanguagePreference, SupportedLanguageCode } from '../shared/languages'
import type { ApprovalRequest, DoerEvent, DoerStatus, PreviewFrameResult } from '../shared/ipc'

export type { ApprovalRequest, DoerEvent, DoerStatus, PreviewFrameResult }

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
  toggleMainWindow: () => Promise<void>
  openMainWindow: () => Promise<void>
  getFloatingEnabled: () => Promise<boolean>
  setFloatingEnabled: (enabled: boolean) => Promise<boolean>
  getFollowWindow: () => Promise<boolean>
  setFollowWindow: (enabled: boolean) => Promise<boolean>
  setFloatingExpanded: (expanded: boolean) => Promise<void>
  moveFloatingBy: (dx: number, dy: number) => Promise<void>
  getPreviewFrame: () => Promise<PreviewFrameResult>
  onFloatingEnabled: (callback: (enabled: boolean) => void) => () => void
  onEvent: (callback: (event: DoerEvent) => void) => () => void
  onApproval: (callback: (req: ApprovalRequest) => void) => () => void
  onApprovalResolved: (callback: (id: number) => void) => () => void
  onToggleVoice: (callback: () => void) => () => void
  onCancelVoice: (callback: () => void) => () => void
  onSubmitVoice: (callback: (text?: string) => void) => () => void
  setPillMode: (mode: string) => void
  setPillLevel: (level: number) => void
  setPillText: (text: string, autoHideMs?: number) => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      doer: DoerApi
    }
  }
}
