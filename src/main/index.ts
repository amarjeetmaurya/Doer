import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  screen,
  Tray,
  Menu,
  nativeImage,
  globalShortcut
} from 'electron'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { DoerAgent, type AgentEvent } from './agent/agent'
import { PillWorker } from './desktop/pill-worker'
import {
  isLanguagePreference,
  normalizeLanguageCode,
  type LanguagePreference
} from '../shared/languages'

const FLOATING_IDLE_W = 126
const FLOATING_IDLE_H = 110
const FLOATING_EXPANDED_W = 392
const FLOATING_EXPANDED_H = 136

const agent = new DoerAgent()
let mainWindow: BrowserWindow | null = null
let floatingWindow: BrowserWindow | null = null
let pillWorker: PillWorker | null = null
let pillResetTimer: NodeJS.Timeout | null = null

function setPillModeState(mode: Parameters<PillWorker['setMode']>[0], resetAfterMs?: number): void {
  if (pillResetTimer) {
    clearTimeout(pillResetTimer)
    pillResetTimer = null
  }
  pillWorker?.setMode(mode)
  if (resetAfterMs && resetAfterMs > 0) {
    pillResetTimer = setTimeout(() => {
      pillResetTimer = null
      pillWorker?.setMode('idle')
    }, resetAfterMs)
  }
}
let tray: Tray | null = null
let isQuitting = false
let floatingExpanded = false
let floatingEnabled = true
let followWorkWindow = false
let approvalCounter = 1
const pendingApprovals = new Map<number, (approved: boolean) => void>()

function uiSettingsPath(): string {
  return join(app.getPath('userData'), 'doer-ui-settings.json')
}

function loadUiSettings(): { floatingOrbEnabled: boolean; followWorkWindow: boolean } {
  try {
    const file = uiSettingsPath()
    if (!existsSync(file)) return { floatingOrbEnabled: true, followWorkWindow: false }
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as {
      floatingOrbEnabled?: unknown
      followWorkWindow?: unknown
    }
    return {
      floatingOrbEnabled: typeof parsed.floatingOrbEnabled === 'boolean' ? parsed.floatingOrbEnabled : true,
      followWorkWindow: typeof parsed.followWorkWindow === 'boolean' ? parsed.followWorkWindow : false
    }
  } catch {
    return { floatingOrbEnabled: true, followWorkWindow: false }
  }
}

function loadFloatingEnabled(): boolean {
  const s = loadUiSettings()
  followWorkWindow = s.followWorkWindow
  agent.setFollowWorkWindow(s.followWorkWindow)
  return s.floatingOrbEnabled
}

function saveUiSettings(): void {
  try {
    writeFileSync(
      uiSettingsPath(),
      JSON.stringify({ floatingOrbEnabled: floatingEnabled, followWorkWindow }, null, 2),
      'utf-8'
    )
  } catch {
    // Non-fatal: runtime state still updates.
  }
}

function saveFloatingEnabled(_enabled: boolean): void {
  saveUiSettings()
}

function broadcast(channel: string, payload?: unknown): void {
  for (const win of [mainWindow, floatingWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

function sendEvent(event: AgentEvent): void {
  broadcast('doer:event', event)
}

function resolveApproval(id: number, approved: boolean): void {
  const resolve = pendingApprovals.get(id)
  if (!resolve) return
  pendingApprovals.delete(id)
  broadcast('doer:approval-resolved', id)
  pillWorker?.clearApproval(id)
  resolve(Boolean(approved))
}

function requestApproval(title: string, detail: string): Promise<boolean> {
  const hasAny =
    (mainWindow && !mainWindow.isDestroyed()) ||
    (floatingWindow && !floatingWindow.isDestroyed()) ||
    Boolean(pillWorker?.isRunning())
  if (!hasAny) return Promise.resolve(false)
  const id = approvalCounter++
  broadcast('doer:approval', { id, title, detail })
  pillWorker?.showApproval(id, title, detail)
  setPillModeState('approval')
  return new Promise<boolean>((resolve) => {
    pendingApprovals.set(id, resolve)
  })
}

function openMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function toggleMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide()
  } else {
    openMainWindow()
  }
}

function applyFloatingPin(win: BrowserWindow): void {
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setAlwaysOnTop(true, 'screen-saver')
}

function startFloatingOrb(): void {
  if (!pillWorker) {
    pillWorker = new PillWorker((ev) => {
      if (ev.action === 'toggle_main' || ev.action === 'open_main') {
        toggleMainWindow()
      } else if (ev.action === 'toggle_voice') {
        mainWindow?.webContents.send('doer:toggle-voice')
      } else if (ev.action === 'submit_voice') {
        setPillModeState('transcribing')
        mainWindow?.webContents.send('doer:submit-voice', ev.text ?? '')
      } else if (ev.action === 'cancel_voice') {
        mainWindow?.webContents.send('doer:cancel-voice')
        agent.stop()
        setPillModeState('idle')
        pillWorker?.setText('')
      } else if (ev.action === 'approval_response' && typeof ev.id === 'number') {
        resolveApproval(ev.id, Boolean(ev.approved))
      } else if (ev.action === 'run_text' && ev.text?.trim()) {
        const text = ev.text.trim()
        setPillModeState('running')
        pillWorker?.setText('Thinking…')
        void agent
          .run(
            text,
            (event: AgentEvent) => {
              broadcast('doer:event', event)
              if (event.type === 'result') {
                setPillModeState('done', 3500)
                pillWorker?.setText(event.text, 6500)
              } else if (event.type === 'error') {
                setPillModeState('error', 4000)
                pillWorker?.setText(event.text, 5000)
              } else if (event.type === 'status') {
                setPillModeState('running')
                pillWorker?.setText(event.text)
              } else if (event.type === 'step') {
                setPillModeState('running')
                pillWorker?.setText(event.tool)
              }
            },
            requestApproval
          )
          .catch((err) => {
            setPillModeState('error', 4000)
            pillWorker?.setText(err instanceof Error ? err.message : String(err), 5000)
          })
      } else if (ev.action === 'stop') {
        agent.stop()
        setPillModeState('idle')
        pillWorker?.setText('')
      }
    })
  }
  if (pillWorker.start()) {
    return
  }
  if (!floatingWindow || floatingWindow.isDestroyed()) {
    createFloatingWindow()
  } else {
    floatingWindow.show()
    applyFloatingPin(floatingWindow)
  }
}

function setFloatingEnabled(enabled: boolean): void {
  floatingEnabled = enabled
  saveFloatingEnabled(enabled)
  if (enabled) {
    startFloatingOrb()
  } else {
    pillWorker?.stop()
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingExpanded = false
      floatingWindow.destroy()
      floatingWindow = null
    }
  }
  broadcast('doer:floating-enabled', enabled)
  rebuildTrayMenu()
}

function triggerVoiceToggle(): void {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    if (!floatingWindow.isVisible()) {
      floatingWindow.show()
    }
    applyFloatingPin(floatingWindow)
    floatingWindow.webContents.send('doer:toggle-voice')
    return
  }
  openMainWindow()
  mainWindow?.webContents.send('doer:toggle-voice')
}

function setFloatingExpanded(expanded: boolean): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return
  if (floatingExpanded === expanded) return
  floatingExpanded = expanded
  const bounds = floatingWindow.getBounds()
  const centerX = bounds.x + bounds.width / 2
  const topY = bounds.y
  const targetW = expanded ? FLOATING_EXPANDED_W : FLOATING_IDLE_W
  const targetH = expanded ? FLOATING_EXPANDED_H : FLOATING_IDLE_H
  const display = screen.getDisplayMatching(bounds).workArea
  const nextX = Math.max(
    display.x + 6,
    Math.min(Math.round(centerX - targetW / 2), display.x + display.width - targetW - 6)
  )
  const nextY = Math.max(display.y + 4, Math.min(topY, display.y + display.height - targetH - 6))
  floatingWindow.setBounds({ x: nextX, y: nextY, width: targetW, height: targetH })
  applyFloatingPin(floatingWindow)
}

function moveFloatingBy(dx: number, dy: number): void {
  if (!floatingWindow || floatingWindow.isDestroyed()) return
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
  const bounds = floatingWindow.getBounds()
  const display = screen.getDisplayMatching(bounds).workArea
  const nextX = Math.max(
    display.x - 10,
    Math.min(Math.round(bounds.x + dx), display.x + display.width - bounds.width + 10)
  )
  const nextY = Math.max(
    display.y - 10,
    Math.min(Math.round(bounds.y + dy), display.y + display.height - bounds.height + 10)
  )
  floatingWindow.setPosition(nextX, nextY)
}

function hardenWebContents(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
    const allowedDev = devUrl && targetUrl.startsWith(devUrl)
    const allowedFile = targetUrl.startsWith('file://')
    if (!allowedDev && !allowedFile) {
      event.preventDefault()
    }
  })
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 540,
    height: 600,
    alwaysOnTop: true,
    show: false,
    autoHideMenuBar: true,
    title: 'Doer',
    backgroundColor: '#000000',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting && floatingWindow && !floatingWindow.isDestroyed()) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  hardenWebContents(mainWindow)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createFloatingWindow(): void {
  const workArea = screen.getPrimaryDisplay().workArea
  const startX = Math.round(workArea.x + (workArea.width - FLOATING_IDLE_W) / 2)
  const startY = Math.round(workArea.y + 10)

  floatingWindow = new BrowserWindow({
    width: FLOATING_IDLE_W,
    height: FLOATING_IDLE_H,
    x: startX,
    y: startY,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    show: false,
    title: 'Doer Orb',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  applyFloatingPin(floatingWindow)
  floatingWindow.setTitle('Doer Orb')

  // Prevent index.html <title>Doer</title> from overwriting the title KWin rules match against.
  floatingWindow.on('page-title-updated', (event) => {
    event.preventDefault()
  })

  const showFloating = (reason: string): void => {
    if (!floatingWindow || floatingWindow.isDestroyed()) return
    floatingWindow.setTitle('Doer Orb')
    floatingWindow.setPosition(startX, startY)
    if (!floatingWindow.isVisible()) {
      floatingWindow.show()
    }
    applyFloatingPin(floatingWindow)
    console.log(
      `[doer-orb] ${reason} visible=${floatingWindow.isVisible()} bounds=${JSON.stringify(floatingWindow.getBounds())}`
    )
  }

  floatingWindow.on('ready-to-show', () => showFloating('ready-to-show'))
  floatingWindow.webContents.on('did-finish-load', () => {
    setTimeout(() => {
      if (floatingWindow && !floatingWindow.isDestroyed() && !floatingWindow.isVisible()) {
        showFloating('did-finish-load-fallback')
      }
    }, 300)
  })
  floatingWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[doer-orb] did-fail-load code=${code} desc="${desc}" url="${url}"`)
  })

  floatingWindow.on('show', () => {
    if (floatingWindow) applyFloatingPin(floatingWindow)
  })

  floatingWindow.on('closed', () => {
    floatingWindow = null
  })

  hardenWebContents(floatingWindow)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    floatingWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#floating`)
  } else {
    floatingWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'floating' })
  }
}

function rebuildTrayMenu(): void {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    { label: 'Open Doer Console', click: () => openMainWindow() },
    { label: 'Speak / Stop (Ctrl+Alt+Space)', click: () => triggerVoiceToggle() },
    {
      label: 'Floating Mic Pill',
      type: 'checkbox',
      checked: floatingEnabled,
      click: () => setFloatingEnabled(!floatingEnabled)
    },
    { type: 'separator' },
    {
      label: 'Quit Doer',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
}

function createTray(): void {
  try {
    const img = nativeImage.createFromPath(icon).resize({ width: 22, height: 22 })
    tray = new Tray(img)
    tray.setToolTip('Doer — Voice Desktop Agent')
    rebuildTrayMenu()
    tray.on('click', () => toggleMainWindow())
  } catch (err) {
    console.warn('[doer] Tray unavailable:', err instanceof Error ? err.message : String(err))
  }
}

function registerShortcuts(): void {
  try {
    globalShortcut.register('CommandOrControl+Alt+Space', () => {
      triggerVoiceToggle()
    })
    globalShortcut.register('CommandOrControl+Alt+X', () => {
      agent.stop()
      for (const [id] of pendingApprovals) {
        resolveApproval(id, false)
      }
    })
  } catch (err) {
    console.warn('[doer] Global shortcut failed:', err instanceof Error ? err.message : String(err))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('ai.doer.agent')
  agent.bridge.start()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.on('doer:pill-mode', (_ev, mode: string) => {
    if (
      mode === 'idle' ||
      mode === 'listening' ||
      mode === 'transcribing' ||
      mode === 'running' ||
      mode === 'approval' ||
      mode === 'done' ||
      mode === 'error'
    ) {
      setPillModeState(mode)
    }
  })

  ipcMain.on('doer:pill-level', (_ev, level: number) => {
    if (typeof level === 'number' && Number.isFinite(level)) {
      pillWorker?.send({ type: 'level', level: Math.max(0, Math.min(1, level)) })
    }
  })

  ipcMain.on('doer:pill-text', (_ev, payload: { text?: string; autoHideMs?: number }) => {
    if (payload && typeof payload.text === 'string') {
      pillWorker?.setText(payload.text, typeof payload.autoHideMs === 'number' ? payload.autoHideMs : 0)
    }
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
    for (const [id] of pendingApprovals) {
      resolveApproval(id, false)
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
    resolveApproval(id, Boolean(approved))
  })

  ipcMain.handle('doer:toggle-main', () => toggleMainWindow())
  ipcMain.handle('doer:open-main', () => openMainWindow())
  ipcMain.handle('doer:get-floating-enabled', () => floatingEnabled)
  ipcMain.handle('doer:set-floating-enabled', (_event, enabled: boolean) => {
    setFloatingEnabled(Boolean(enabled))
    return floatingEnabled
  })
  ipcMain.handle('doer:get-follow-window', () => followWorkWindow)
  ipcMain.handle('doer:set-follow-window', (_event, enabled: boolean) => {
    followWorkWindow = Boolean(enabled)
    agent.setFollowWorkWindow(followWorkWindow)
    saveUiSettings()
    return followWorkWindow
  })
  ipcMain.handle('doer:floating-expand', (_event, expanded: boolean) => {
    setFloatingExpanded(Boolean(expanded))
  })
  ipcMain.handle('doer:floating-move', (_event, dx: number, dy: number) => {
    moveFloatingBy(Number(dx), Number(dy))
  })

  ipcMain.handle('doer:preview-frame', async () => {
    if (!agent.bridge.isConnected()) {
      return { ok: false, reason: 'Doer Bridge extension is not connected.' }
    }
    try {
      const frame = await agent.bridge.captureScreenshot(undefined, 45)
      if (!frame.dataUrl) {
        return { ok: false, reason: 'No frame returned from active tab.' }
      }
      return { ok: true, ...frame }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  })

  floatingEnabled = loadFloatingEnabled()
  createMainWindow()
  if (floatingEnabled) {
    startFloatingOrb()
  }
  createTray()
  registerShortcuts()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
      if (floatingEnabled) startFloatingOrb()
    } else {
      openMainWindow()
    }
  })
})

app.on('before-quit', async () => {
  isQuitting = true
  globalShortcut.unregisterAll()
  pillWorker?.stop()
  tray?.destroy()
  tray = null
  await agent.shutdown()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
