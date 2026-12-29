import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { LanguagePreference, SupportedLanguageCode } from '../shared/languages'
import type { ApprovalRequest, DoerEvent, DoerStatus, PreviewFrameResult } from '../shared/ipc'

export type { ApprovalRequest, DoerEvent, DoerStatus, PreviewFrameResult }

const doer = {
  getStatus: (): Promise<DoerStatus> =>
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
  toggleMainWindow: (): Promise<void> => ipcRenderer.invoke('doer:toggle-main'),
  openMainWindow: (): Promise<void> => ipcRenderer.invoke('doer:open-main'),
  getFloatingEnabled: (): Promise<boolean> => ipcRenderer.invoke('doer:get-floating-enabled'),
  setFloatingEnabled: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('doer:set-floating-enabled', enabled),
  getFollowWindow: (): Promise<boolean> => ipcRenderer.invoke('doer:get-follow-window'),
  setFollowWindow: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('doer:set-follow-window', enabled),
  setFloatingExpanded: (expanded: boolean): Promise<void> =>
    ipcRenderer.invoke('doer:floating-expand', expanded),
  moveFloatingBy: (dx: number, dy: number): Promise<void> =>
    ipcRenderer.invoke('doer:floating-move', dx, dy),
  getPreviewFrame: (): Promise<PreviewFrameResult> => ipcRenderer.invoke('doer:preview-frame'),
  onFloatingEnabled: (callback: (enabled: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, enabled: boolean): void => callback(enabled)
    ipcRenderer.on('doer:floating-enabled', listener)
    return () => ipcRenderer.removeListener('doer:floating-enabled', listener)
  },
  onEvent: (callback: (event: DoerEvent) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, data: DoerEvent): void => callback(data)
    ipcRenderer.on('doer:event', listener)
    return () => ipcRenderer.removeListener('doer:event', listener)
  },
  onApproval: (callback: (req: ApprovalRequest) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, data: ApprovalRequest): void => callback(data)
    ipcRenderer.on('doer:approval', listener)
    return () => ipcRenderer.removeListener('doer:approval', listener)
  },
  onApprovalResolved: (callback: (id: number) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: number): void => callback(id)
    ipcRenderer.on('doer:approval-resolved', listener)
    return () => ipcRenderer.removeListener('doer:approval-resolved', listener)
  },
  onToggleVoice: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('doer:toggle-voice', listener)
    return () => ipcRenderer.removeListener('doer:toggle-voice', listener)
  },
  onCancelVoice: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('doer:cancel-voice', listener)
    return () => ipcRenderer.removeListener('doer:cancel-voice', listener)
  },
  onSubmitVoice: (callback: (text?: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, text?: string): void => callback(text)
    ipcRenderer.on('doer:submit-voice', listener)
    return () => ipcRenderer.removeListener('doer:submit-voice', listener)
  },
  setPillMode: (mode: string): void => ipcRenderer.send('doer:pill-mode', mode),
  setPillLevel: (level: number): void => ipcRenderer.send('doer:pill-level', level),
  setPillText: (text: string, autoHideMs?: number): void =>
    ipcRenderer.send('doer:pill-text', { text, autoHideMs })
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
  // @ts-expect-error (define in dts)
  window.electron = electronAPI
  // @ts-expect-error (define in dts)
  window.api = api
}
