import { ElectronAPI } from '@electron-toolkit/preload'

export type DoerEvent =
  | { type: 'status'; text: string }
  | { type: 'step'; step: number; tool: string; summary: string }
  | { type: 'result'; text: string; steps: number; calls: number; tokens: number }
  | { type: 'error'; text: string }

export interface ApprovalRequest {
  id: number
  title: string
  detail: string
}

export interface DoerApi {
  getStatus: () => Promise<{ hasApiKey: boolean; sessionCalls: number; sessionTokens: number }>
  run: (
    command: string
  ) => Promise<{ ok: boolean; text: string; sessionCalls?: number; sessionTokens?: number }>
  stop: () => Promise<{ stopped: boolean }>
  transcribe: (audioBytes: Uint8Array, mimeType: string) => Promise<{ transcript: string }>
  speak: (text: string) => Promise<{ audioBase64: string }>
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
