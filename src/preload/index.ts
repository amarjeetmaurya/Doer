import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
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

const doer = {
  getStatus: (): Promise<{ hasApiKey: boolean; sessionCalls: number; sessionTokens: number }> =>
    ipcRenderer.invoke('doer:status'),
  run: (
    command: string,
    language?: LanguagePreference
  ): Promise<{ ok: boolean; text: string; sessionCalls?: number; sessionTokens?: number }> =>
    ipcRenderer.invoke('doer:run', command, language),
  stop: (): Promise<{ stopped: boolean }> => ipcRenderer.invoke('doer:stop'),
  transcribe: (
    audioBytes: Uint8Array,
    mimeType: string,
    language?: LanguagePreference
  ): Promise<{ transcript: string; languageCode: SupportedLanguageCode | null }> =>
    ipcRenderer.invoke('doer:stt', audioBytes, mimeType, language),
  speak: (
    text: string,
    languageCode?: SupportedLanguageCode | null
  ): Promise<{ audioBase64: string }> =>
    ipcRenderer.invoke('doer:tts', text, languageCode),
  respondApproval: (id: number, approved: boolean): Promise<void> =>
    ipcRenderer.invoke('doer:approval-response', id, approved),
  onEvent: (callback: (event: DoerEvent) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, data: DoerEvent): void => callback(data)
    ipcRenderer.on('doer:event', listener)
    return () => ipcRenderer.removeListener('doer:event', listener)
  },
  onApproval: (callback: (req: ApprovalRequest) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, data: ApprovalRequest): void => callback(data)
    ipcRenderer.on('doer:approval', listener)
    return () => ipcRenderer.removeListener('doer:approval', listener)
  }
}

const api = { doer }

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
