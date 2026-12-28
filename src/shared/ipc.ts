import type { SupportedLanguageCode } from './languages'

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

export interface DoerStatus {
  hasApiKey: boolean
  sessionCalls: number
  sessionTokens: number
}

export interface FloatingBoundsState {
  expanded: boolean
}

export interface PreviewFrameResult {
  ok: boolean
  dataUrl?: string
  url?: string
  title?: string
  reason?: string
}
