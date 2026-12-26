import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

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

const doer = {
  getStatus: (): Promise<{ hasApiKey: boolean; sessionCalls: number; sessionTokens: number }> =>
    ipcRenderer.invoke('doer:status'),
  run: (
    command: string
  ): Promise<{ ok: boolean; text: string; sessionCalls?: number; sessionTokens?: number }> =>
    ipcRenderer.invoke('doer:run', command),
  stop: (): Promise<{ stopped: boolean }> => ipcRenderer.invoke('doer:stop'),
  transcribe: (audioBytes: Uint8Array, mimeType: string): Promise<{ transcript: string }> =>
    ipcRenderer.invoke('doer:stt', audioBytes, mimeType),
  speak: (text: string): Promise<{ audioBase64: string }> =>
    ipcRenderer.invoke('doer:tts', text),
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
