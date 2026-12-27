import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { DoerAgent, type AgentEvent } from './agent/agent'
import {
  isLanguagePreference,
  normalizeLanguageCode,
  type LanguagePreference
} from '../shared/languages'

const agent = new DoerAgent()
let mainWindow: BrowserWindow | null = null
let approvalCounter = 1
const pendingApprovals = new Map<number, (approved: boolean) => void>()

function sendEvent(event: AgentEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('doer:event', event)
  }
}

function requestApproval(title: string, detail: string): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve(false)
  const id = approvalCounter++
  mainWindow.webContents.send('doer:approval', { id, title, detail })
  return new Promise<boolean>((resolve) => {
    pendingApprovals.set(id, resolve)
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 540,
    height: 600,
    alwaysOnTop: true,
    show: false,
    autoHideMenuBar: true,
    title: 'Doer',
    backgroundColor: '#0f172a',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
    const allowedDev = devUrl && targetUrl.startsWith(devUrl)
    const allowedFile = targetUrl.startsWith('file://')
    if (!allowedDev && !allowedFile) {
      event.preventDefault()
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('ai.doer.agent')
  agent.bridge.start()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.handle('doer:status', () => ({
    hasApiKey: agent.sarvam.hasApiKey(),
    sessionCalls: agent.sarvam.sessionCalls,
    sessionTokens: agent.sarvam.sessionTokens
  }))

  ipcMain.handle('doer:run', async (_event, command: string, languagePref?: string) => {
    const trimmed = String(command ?? '').trim()
    if (!trimmed) return { ok: false, text: 'Please enter a command.' }
    if (trimmed.length > 2000) return { ok: false, text: 'Command is too long (max 2,000 characters).' }
    const lang: LanguagePreference = isLanguagePreference(languagePref) ? languagePref : 'auto'
    const text = await agent.run(trimmed, sendEvent, requestApproval, lang)
    return {
      ok: true,
      text,
      sessionCalls: agent.sarvam.sessionCalls,
      sessionTokens: agent.sarvam.sessionTokens
    }
  })

  ipcMain.handle('doer:stop', () => {
    agent.stop()
    for (const [id, resolve] of pendingApprovals) {
      resolve(false)
      pendingApprovals.delete(id)
    }
    return { stopped: true }
  })

  ipcMain.handle(
    'doer:stt',
    async (_event, audioBytes: Uint8Array, mimeType: string, languagePref?: string) => {
      if (!(audioBytes instanceof Uint8Array) || audioBytes.byteLength === 0) {
        throw new Error('Empty audio payload.')
      }
      if (audioBytes.byteLength > 25 * 1024 * 1024) {
        throw new Error('Audio clip exceeds 25 MB limit.')
      }
      const lang: LanguagePreference = isLanguagePreference(languagePref) ? languagePref : 'auto'
      return await agent.sarvam.transcribeAudio(audioBytes, mimeType, lang)
    }
  )

  ipcMain.handle('doer:tts', async (_event, text: string, languageCode?: string) => {
    const lang = normalizeLanguageCode(languageCode)
    const audioBase64 = await agent.sarvam.synthesizeSpeech(text, lang)
    return { audioBase64 }
  })

  ipcMain.handle('doer:approval-response', (_event, id: number, approved: boolean) => {
    const resolve = pendingApprovals.get(id)
    if (resolve) {
      pendingApprovals.delete(id)
      resolve(Boolean(approved))
    }
  })

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', async () => {
  await agent.shutdown()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
