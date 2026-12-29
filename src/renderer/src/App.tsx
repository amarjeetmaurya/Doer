import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  LANGUAGE_OPTIONS,
  detectScriptLanguage,
  getLanguageOption,
  isLanguagePreference,
  type LanguagePreference,
  type SupportedLanguageCode
} from '../../shared/languages'

interface LogEntry {
  id: number
  kind: 'user' | 'status' | 'step' | 'result' | 'error'
  text: string
  meta?: string
}

interface ApprovalState {
  id: number
  title: string
  detail: string
}

type ThemeMode = 'system' | 'light' | 'dark'

const THEME_STORAGE_KEY = 'doer:theme'
const LANGUAGE_STORAGE_KEY = 'doer:language'

function readStoredTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  } catch {
    // Ignore storage access errors
  }
  return 'system'
}

function readStoredLanguage(): LanguagePreference {
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (isLanguagePreference(saved)) return saved
  } catch {
    // Ignore storage access errors
  }
  return 'auto'
}

const QUICK_EXAMPLES = [
  'Open pricing and compare plans',
  'Check disk space',
  'YouTube kholo aur lofi search karo'
]

function DoerWordmark(): React.JSX.Element {
  return (
    <span className="doer-wordmark" aria-label="Doer">
      <svg
        className="doer-wordmark-d"
        viewBox="10 10 118 116"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 12 H70 C103 12 126 35 126 68 C126 101 103 124 70 124 H12 L22 109 H70 C94 109 111 92 111 68 C111 44 94 27 70 27 H12 Z" />
        <path d="M12 34 H70 C91 34 104 48 104 68 C104 88 91 102 70 102 H23 L33 87 H70 C82 87 89 80 89 68 C89 56 82 49 70 49 H12 Z" />
        <path d="M12 56 H70 C82 56 91 64 91 75 C91 84 86 91 77 94 C84 85 82 76 77 70 C74 67 70 65 64 65 H12 Z" />
      </svg>
      <span className="doer-wordmark-rest">oer</span>
    </span>
  )
}

function MicIcon(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  )
}

function StopIcon(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  )
}

function VolumeIcon({ muted }: { muted: boolean }): React.JSX.Element {
  if (muted) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4V5z" />
        <path d="m22 9-6 6" />
        <path d="m16 9 6 6" />
      </svg>
    )
  }
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  )
}

function ShieldAlertIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </svg>
  )
}

function GlobeIcon(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18" />
      <path d="M12 3a14 14 0 0 0 0 18" />
    </svg>
  )
}

function ChevronDownIcon(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function SettingsIcon(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function App(): React.JSX.Element {
  const [input, setInput] = useState('')
  const [running, setRunning] = useState(false)
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [calls, setCalls] = useState(0)
  const [tokens, setTokens] = useState(0)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [approval, setApproval] = useState<ApprovalState | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [floatingEnabled, setFloatingEnabled] = useState(true)
  const [followWindow, setFollowWindow] = useState(false)
  const [feedView, setFeedView] = useState<'logs' | 'preview'>('logs')
  const [previewFrame, setPreviewFrame] = useState<{
    dataUrl: string
    url: string
    title: string
  } | null>(null)
  const [previewError, setPreviewError] = useState<string>('')
  const [previewStale, setPreviewStale] = useState<boolean>(false)
  const [previewZoom, setPreviewZoom] = useState<number>(1)
  const [previewPan, setPreviewPan] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 })
  const previewDragRef = useRef<{
    active: boolean
    startX: number
    startY: number
    startPanX: number
    startPanY: number
  }>({ active: false, startX: 0, startY: 0, startPanX: 0.5, startPanY: 0.5 })
  const previewStageRef = useRef<HTMLDivElement | null>(null)
  const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))
  const setZoomClamped = (next: number): void => {
    const z = Math.max(1, Math.min(4, Number(next.toFixed(2))))
    setPreviewZoom(z)
    if (z <= 1) setPreviewPan({ x: 0.5, y: 0.5 })
  }
  const [langMenuOpen, setLangMenuOpen] = useState(false)
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme)
  const [language, setLanguage] = useState<LanguagePreference>(readStoredLanguage)

  const logEndRef = useRef<HTMLDivElement | null>(null)
  const settingsRef = useRef<HTMLDivElement | null>(null)
  const langMenuRef = useRef<HTMLDivElement | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const cancelVoiceRef = useRef(false)
  const pendingExtraTextRef = useRef('')
  const clearMainInputAfterVoiceRef = useRef(false)
  const inputRef = useRef(input)
  inputRef.current = input
  const chunksRef = useRef<Blob[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const levelTimerRef = useRef<number | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const voiceEnabledRef = useRef(true)
  const languageRef = useRef<LanguagePreference>(language)
  const activeLangRef = useRef<SupportedLanguageCode>(language === 'auto' ? 'hi-IN' : language)

  const pushLog = (entry: Omit<LogEntry, 'id'>): void => {
    setLogs((prev) => [...prev.slice(-40), { ...entry, id: Date.now() + Math.random() }])
  }

  const stopAudio = useCallback((): void => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ''
      audioRef.current = null
    }
  }, [])

  const detectAudioMime = (b64: string): string => {
    if (b64.startsWith('UklGR')) return 'audio/wav'   // "RIFF"
    if (b64.startsWith('SUQz') || b64.startsWith('//') || b64.startsWith('/+')) return 'audio/mpeg' // ID3 / MP3
    if (b64.startsWith('T2dnUw')) return 'audio/ogg'  // "OggS"
    if (b64.startsWith('ZkxhQw')) return 'audio/flac' // "fLaC"
    return 'audio/mpeg'
  }

  const speakText = useCallback(
    async (text: string, langOverride?: SupportedLanguageCode): Promise<void> => {
      if (!voiceEnabledRef.current || !text.trim()) return
      stopAudio()
      try {
        const { audioBase64 } = await window.api.doer.speak(
          text,
          langOverride ?? activeLangRef.current
        )
        if (!audioBase64 || !voiceEnabledRef.current) return
        const mime = detectAudioMime(audioBase64)
        const audio = new Audio(`data:${mime};base64,${audioBase64}`)
        audioRef.current = audio
        audio.onplay = () => {
          window.api.doer.setPillMode('done')
        }
        audio.onended = () => {
          if (audioRef.current === audio) audioRef.current = null
          window.api.doer.setPillMode('idle')
          window.api.doer.setPillText('', 4500)
        }
        audio.onerror = () => {
          if (audioRef.current === audio) audioRef.current = null
          window.api.doer.setPillMode('idle')
          window.api.doer.setPillText('', 4500)
        }
        await audio.play()
      } catch (err) {
        pushLog({
          kind: 'error',
          text: `Bulbul TTS: ${err instanceof Error ? err.message : String(err)}`
        })
      }
    },
    [stopAudio]
  )

  const runCommand = async (rawCmd: string, detectedLang?: SupportedLanguageCode | null): Promise<void> => {
    const cmd = rawCmd.trim()
    if (!cmd || running) return
    const pref = languageRef.current
    activeLangRef.current =
      pref !== 'auto' ? pref : (detectedLang ?? detectScriptLanguage(cmd) ?? 'hi-IN')
    stopAudio()
    setInput('')
    setRunning(true)
    pushLog({ kind: 'user', text: cmd })
    try {
      const res = await window.api.doer.run(cmd, pref)
      if (res.sessionCalls !== undefined) setCalls(res.sessionCalls)
      if (res.sessionTokens !== undefined) setTokens(res.sessionTokens)
    } finally {
      setRunning(false)
      setApproval(null)
    }
  }

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyTheme = (): void => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
      document.documentElement.dataset.theme = resolved
    }
    applyTheme()
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Ignore storage access errors
    }
    if (theme === 'system') {
      media.addEventListener('change', applyTheme)
      return () => media.removeEventListener('change', applyTheme)
    }
    return undefined
  }, [theme])

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled
  }, [voiceEnabled])

  useEffect(() => {
    languageRef.current = language
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
    } catch {
      // Ignore storage access errors
    }
    if (language !== 'auto') activeLangRef.current = language
  }, [language])

  useEffect(() => {
    if (!settingsOpen) return
    const handleClickOutside = (ev: MouseEvent): void => {
      if (
        settingsRef.current &&
        ev.target instanceof Node &&
        !settingsRef.current.contains(ev.target)
      ) {
        setSettingsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [settingsOpen])

  useEffect(() => {
    if (!langMenuOpen) return
    const handleClickOutside = (ev: MouseEvent): void => {
      if (
        langMenuRef.current &&
        ev.target instanceof Node &&
        !langMenuRef.current.contains(ev.target)
      ) {
        setLangMenuOpen(false)
      }
    }
    const handleKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setLangMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [langMenuOpen])

  useEffect(() => {
    window.api.doer.getStatus().then((s) => {
      setHasKey(s.hasApiKey)
      setCalls(s.sessionCalls)
      setTokens(s.sessionTokens)
    })

    const offEvent = window.api.doer.onEvent((event) => {
      if (event.type === 'status') {
        pushLog({ kind: 'status', text: event.text })
        window.api.doer.setPillText(event.text)
      } else if (event.type === 'step') {
        pushLog({ kind: 'step', text: event.tool, meta: `step ${event.step} · ${event.summary}` })
        window.api.doer.setPillText(`${event.tool}`)
      } else if (event.type === 'result') {
        pushLog({
          kind: 'result',
          text: event.text,
          meta: `${event.steps} step(s) · ${event.calls} call(s)`
        })
        window.api.doer.setPillText(event.text, voiceEnabledRef.current ? 0 : 6500)
        void window.api.doer.getStatus().then((s) => {
          setCalls(s.sessionCalls)
          setTokens(s.sessionTokens)
        })
        void speakText(event.text, event.lang)
      } else if (event.type === 'error') {
        pushLog({ kind: 'error', text: event.text })
        window.api.doer.setPillText(event.text, 5000)
        void window.api.doer.getStatus().then((s) => {
          setCalls(s.sessionCalls)
          setTokens(s.sessionTokens)
        })
      }
    })

    const offApproval = window.api.doer.onApproval((req) => {
      setApproval(req)
      void speakText(`${req.title} Please approve or deny.`)
    })

    const offApprovalResolved = window.api.doer.onApprovalResolved((id) => {
      setApproval((cur) => (cur?.id === id ? null : cur))
    })

    const offFloatingEnabled = window.api.doer.onFloatingEnabled((enabled) => {
      setFloatingEnabled(enabled)
    })

    void window.api.doer.getFloatingEnabled().then((enabled) => {
      setFloatingEnabled(enabled)
    })

    void window.api.doer.getFollowWindow().then((enabled) => {
      setFollowWindow(enabled)
    })

    return () => {
      offEvent()
      offApproval()
      offApprovalResolved()
      offFloatingEnabled()
      stopAudio()
    }
  }, [speakText, stopAudio])

  useEffect(() => {
    if (feedView !== 'preview') {
      // Immediately release the in-memory JPEG frame when leaving Preview.
      setPreviewFrame(null)
      setPreviewError('')
      setPreviewStale(false)
      setPreviewZoom(1)
      setPreviewPan({ x: 0.5, y: 0.5 })
      return
    }
    let cancelled = false
    let inFlight = false
    const poll = async (): Promise<void> => {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        const res = await window.api.doer.getPreviewFrame()
        if (cancelled) return
        if (res.ok && res.dataUrl) {
          setPreviewFrame({
            dataUrl: res.dataUrl,
            url: res.url ?? '',
            title: res.title ?? ''
          })
          setPreviewError('')
          setPreviewStale(false)
        } else {
          setPreviewError(res.reason || 'Preview unavailable.')
          setPreviewStale(true)
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : String(err))
          setPreviewStale(true)
        }
      } finally {
        inFlight = false
      }
    }
    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, 900)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      setPreviewFrame(null)
    }
  }, [feedView])

  const combineVoiceAndText = (voiceText: string, extraText: string): string => {
    const voice = voiceText.trim()
    const extra = extraText.trim()
    if (voice && extra) return `${voice}\n\n${extra}`
    return voice || extra
  }

  const submitVoiceRecording = (extraText?: string): void => {
    const fromPill = (extraText ?? '').trim()
    const fromMain = inputRef.current.trim()
    const chosen = fromPill || fromMain
    pendingExtraTextRef.current = chosen
    clearMainInputAfterVoiceRef.current = !fromPill && Boolean(fromMain)

    if (recorderRef.current && recorderRef.current.state === 'recording') {
      cancelVoiceRef.current = false
      window.api.doer.setPillMode('transcribing')
      recorderRef.current.stop()
      return
    }
    if (chosen) {
      pendingExtraTextRef.current = ''
      if (clearMainInputAfterVoiceRef.current) {
        clearMainInputAfterVoiceRef.current = false
        setInput('')
      }
      void runCommand(chosen)
    }
  }

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (recording) {
      submitVoiceRecording(input)
      return
    }
    await runCommand(input)
  }

  const handleMicToggle = async (): Promise<void> => {
    if (recording) {
      // Mic button mutes & cancels the buffer without sending. Only Send/Run sends voice + text.
      cancelVoiceRef.current = true
      pendingExtraTextRef.current = ''
      clearMainInputAfterVoiceRef.current = false
      recorderRef.current?.stop()
      return
    }
    if (running || transcribing) return
    stopAudio()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm'
      const recorder = new MediaRecorder(stream, { mimeType })
      chunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }

      recorder.onstop = async () => {
        if (levelTimerRef.current !== null) {
          window.clearInterval(levelTimerRef.current)
          levelTimerRef.current = null
        }
        if (audioCtxRef.current) {
          void audioCtxRef.current.close().catch(() => {})
          audioCtxRef.current = null
        }
        window.api.doer.setPillLevel(0)
        stream.getTracks().forEach((t) => t.stop())
        recorderRef.current = null
        setRecording(false)
        if (cancelVoiceRef.current) {
          cancelVoiceRef.current = false
          pendingExtraTextRef.current = ''
          clearMainInputAfterVoiceRef.current = false
          chunksRef.current = []
          window.api.doer.setPillMode('idle')
          pushLog({ kind: 'status', text: 'Recording cancelled.' })
          return
        }
        const extraText = pendingExtraTextRef.current
        const clearMainInput = clearMainInputAfterVoiceRef.current
        pendingExtraTextRef.current = ''
        clearMainInputAfterVoiceRef.current = false
        const blob = new Blob(chunksRef.current, { type: mimeType })
        if (blob.size < 500) {
          if (extraText.trim()) {
            if (clearMainInput) setInput('')
            await runCommand(extraText.trim())
          } else {
            window.api.doer.setPillMode('idle')
          }
          return
        }

        setTranscribing(true)
        window.api.doer.setPillMode('transcribing')
        pushLog({ kind: 'status', text: 'Transcribing with Saaras v4...' })
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer())
          const { transcript, languageCode } = await window.api.doer.transcribe(
            bytes,
            mimeType,
            languageRef.current
          )
          const combined = combineVoiceAndText(transcript ?? '', extraText)
          if (!combined) {
            window.api.doer.setPillMode('idle')
            pushLog({ kind: 'status', text: 'Could not hear a command. Try again.' })
            return
          }
          if (clearMainInput) setInput('')
          await runCommand(combined, languageCode)
        } catch (err) {
          window.api.doer.setPillMode('error')
          window.setTimeout(() => {
            if (!audioRef.current) window.api.doer.setPillMode('idle')
          }, 3000)
          pushLog({
            kind: 'error',
            text: `Saaras STT: ${err instanceof Error ? err.message : String(err)}`
          })
        } finally {
          setTranscribing(false)
        }
      }

      recorderRef.current = recorder
      recorder.start()
      try {
        const audioCtx = new AudioContext()
        const src = audioCtx.createMediaStreamSource(stream)
        const analyser = audioCtx.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser)
        const buf = new Uint8Array(analyser.frequencyBinCount)
        audioCtxRef.current = audioCtx
        levelTimerRef.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128
            sum += v * v
          }
          const rms = Math.sqrt(sum / buf.length)
          window.api.doer.setPillLevel(Math.min(1, rms * 3.8))
        }, 70)
      } catch {
        // Optional live amplitude — ambient waveform still runs.
      }
      setRecording(true)
      window.api.doer.setPillMode('listening')
      pushLog({
        kind: 'status',
        text: 'Listening... click Send/Run to send (voice + any text below), or Mic to cancel.'
      })
    } catch (err) {
      window.api.doer.setPillMode('error')
      window.setTimeout(() => window.api.doer.setPillMode('idle'), 3000)
      pushLog({
        kind: 'error',
        text: `Microphone error: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  const handleMicToggleRef = useRef<() => Promise<void>>(handleMicToggle)
  handleMicToggleRef.current = handleMicToggle
  const submitVoiceRef = useRef<(extraText?: string) => void>(submitVoiceRecording)
  submitVoiceRef.current = submitVoiceRecording

  // Keep floating Doer Bot colors synchronized with every live app state.
  useEffect(() => {
    if (recording) {
      window.api.doer.setPillMode('listening')
      window.api.doer.setPillText('Listening…')
    } else if (transcribing) {
      window.api.doer.setPillMode('transcribing')
      window.api.doer.setPillText('Transcribing…')
    } else if (approval) {
      window.api.doer.setPillMode('approval')
      window.api.doer.setPillText(`Approval needed: ${approval.title}`)
    } else if (running) {
      window.api.doer.setPillMode('running')
    } else if (!audioRef.current) {
      window.api.doer.setPillMode('idle')
    }
  }, [recording, transcribing, running, approval])

  useEffect(() => {
    const offToggle = window.api.doer.onToggleVoice(() => {
      void handleMicToggleRef.current()
    })
    const offCancel = window.api.doer.onCancelVoice(() => {
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        cancelVoiceRef.current = true
        pendingExtraTextRef.current = ''
        clearMainInputAfterVoiceRef.current = false
        recorderRef.current.stop()
      } else {
        window.api.doer.setPillMode('idle')
      }
    })
    const offSubmit = window.api.doer.onSubmitVoice((text?: string) => {
      submitVoiceRef.current(text)
    })
    return () => {
      offToggle()
      offCancel()
      offSubmit()
    }
  }, [])

  const handleStop = async (): Promise<void> => {
    stopAudio()
    if (recording) recorderRef.current?.stop()
    await window.api.doer.stop()
    setApproval(null)
  }

  const handleApproval = async (approved: boolean): Promise<void> => {
    if (!approval) return
    const id = approval.id
    setApproval(null)
    stopAudio()
    await window.api.doer.respondApproval(id, approved)
    pushLog({ kind: 'status', text: approved ? 'Approved action.' : 'Denied action.' })
  }

  return (
    <div className="doer-shell">
      <header className="doer-header">
        <div className="doer-brand">
          <DoerWordmark />
        </div>

        <div className="doer-header-actions">
          <div className="doer-lang-wrap" ref={langMenuRef}>
            <button
              type="button"
              className={`doer-lang-trigger ${langMenuOpen ? 'doer-lang-trigger--open' : ''}`}
              onClick={() => {
                setSettingsOpen(false)
                setLangMenuOpen((open) => !open)
              }}
              title="Voice & reply language"
              aria-label="Select language"
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
            >
              <GlobeIcon />
              <span>{getLanguageOption(language).shortLabel}</span>
              <ChevronDownIcon />
            </button>

            {langMenuOpen && (
              <div className="doer-lang-menu" role="listbox" aria-label="Language">
                {LANGUAGE_OPTIONS.map((opt) => {
                  const active = opt.code === language
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`doer-lang-opt ${active ? 'doer-lang-opt--active' : ''}`}
                      onClick={() => {
                        setLanguage(opt.code)
                        setLangMenuOpen(false)
                      }}
                    >
                      <span className="doer-lang-opt-native">{opt.nativeLabel}</span>
                      <span className="doer-lang-opt-sub">
                        {opt.code === 'auto' ? 'Detect' : opt.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <span
            className={`doer-stat-badge ${hasKey === false ? 'doer-stat-badge--err' : ''}`}
            title={hasKey ? `${calls} API calls · ${tokens} tokens used this session` : undefined}
          >
            {hasKey === false && <span className="doer-stat-dot" aria-hidden="true" />}
            {hasKey === null
              ? 'checking…'
              : hasKey
                ? `${calls} · ${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tok`
                : 'No API key'}
          </span>

          <button
            type="button"
            className={`doer-tts-btn ${voiceEnabled ? 'doer-tts-btn--on' : ''}`}
            onClick={() => {
              if (voiceEnabled) stopAudio()
              setVoiceEnabled((v) => !v)
            }}
            title={voiceEnabled ? 'Mute spoken replies' : 'Unmute spoken replies'}
          >
            <VolumeIcon muted={!voiceEnabled} />
            <span>{voiceEnabled ? 'TTS On' : 'Muted'}</span>
          </button>

          <div className="doer-settings-wrap" ref={settingsRef}>
            <button
              type="button"
              className={`doer-icon-btn ${settingsOpen ? 'doer-icon-btn--open' : ''}`}
              onClick={() => {
                setLangMenuOpen(false)
                setSettingsOpen((open) => !open)
              }}
              title="Settings"
              aria-label="Open settings"
              aria-expanded={settingsOpen}
            >
              <SettingsIcon />
            </button>

            {settingsOpen && (
              <div className="doer-settings-panel" role="dialog" aria-label="Settings">
                <div className="doer-settings-head">
                  <span>Settings</span>
                </div>
                <div>
                  <div className="doer-settings-label">Appearance</div>
                  <div className="doer-theme-group" role="radiogroup" aria-label="Theme">
                    {(['system', 'dark', 'light'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={theme === mode}
                        className={`doer-theme-opt ${
                          theme === mode ? 'doer-theme-opt--active' : ''
                        }`}
                        onClick={() => setTheme(mode)}
                      >
                        {mode === 'system' ? 'System' : mode === 'dark' ? 'Dark' : 'Light'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="doer-setting-row">
                  <div className="doer-setting-copy">
                    <div className="doer-settings-label">Floating mic pill</div>
                    <div className="doer-setting-hint">Stay on top across workspaces</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={floatingEnabled}
                    aria-label="Toggle floating mic pill"
                    className={`doer-switch ${floatingEnabled ? 'doer-switch--on' : ''}`}
                    onClick={() => {
                      const next = !floatingEnabled
                      setFloatingEnabled(next)
                      void window.api.doer.setFloatingEnabled(next)
                    }}
                  >
                    <span className="doer-switch-thumb" />
                  </button>
                </div>

                <div className="doer-settings-row">
                  <div>
                    <div className="doer-settings-label">Follow working window</div>
                    <div className="doer-setting-hint">Jump to active tab/workspace once per task</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={followWindow}
                    aria-label="Toggle follow working window"
                    className={`doer-switch ${followWindow ? 'doer-switch--on' : ''}`}
                    onClick={() => {
                      const next = !followWindow
                      setFollowWindow(next)
                      void window.api.doer.setFollowWindow(next)
                    }}
                  >
                    <span className="doer-switch-thumb" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <form className="doer-form" onSubmit={handleSubmit}>
        <button
          type="button"
          className={`doer-btn doer-btn-mic ${
            recording
              ? 'doer-btn-mic--recording'
              : transcribing
                ? 'doer-btn-mic--busy'
                : ''
          }`}
          onClick={handleMicToggle}
          disabled={running || transcribing}
          title={recording ? 'Cancel recording (do not send)' : 'Speak command (Saaras v4)'}
          aria-label={recording ? 'Cancel recording' : 'Start voice command'}
        >
          {recording ? <StopIcon /> : transcribing ? '…' : <MicIcon />}
        </button>

        <input
          className="doer-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            recording
              ? 'Optional text/paste to send below voice...'
              : 'Speak or type: "Check disk space" or Hinglish...'
          }
          disabled={running || transcribing}
        />

        {running ? (
          <button
            type="button"
            className="doer-btn doer-btn-stop"
            onClick={handleStop}
          >
            <StopIcon />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            className="doer-btn doer-btn-run"
            disabled={(!input.trim() && !recording) || transcribing}
            title={recording ? 'Send voice input + any text below it' : 'Run command'}
          >
            {recording ? 'Send' : 'Run'}
          </button>
        )}
      </form>

      {(recording || transcribing) && (
        <div
          className={`doer-live-bar ${transcribing ? 'doer-live-bar--busy' : ''}`}
          aria-live="polite"
        >
          <span className="doer-live-left">
            <span className="doer-wave" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>
              {recording ? 'Listening… click mic to finish' : 'Transcribing with Saaras v4…'}
            </span>
          </span>
        </div>
      )}

      {approval && (
        <div className="doer-approval" role="alertdialog" aria-label={approval.title}>
          <div className="doer-approval-head">
            <ShieldAlertIcon />
            <span>{approval.title}</span>
          </div>
          <pre className="doer-approval-detail">{approval.detail}</pre>
          <div className="doer-approval-actions">
            <button
              type="button"
              className="doer-btn doer-btn-approve"
              onClick={() => handleApproval(true)}
            >
              Approve
            </button>
            <button
              type="button"
              className="doer-btn doer-btn-deny"
              onClick={() => handleApproval(false)}
            >
              Deny
            </button>
          </div>
        </div>
      )}

      <div className="doer-view-bar">
        <div className="doer-view-tabs" role="tablist" aria-label="Workspace view">
          <button
            type="button"
            role="tab"
            aria-selected={feedView === 'logs'}
            className={`doer-view-tab ${feedView === 'logs' ? 'doer-view-tab--active' : ''}`}
            onClick={() => setFeedView('logs')}
          >
            Logs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={feedView === 'preview'}
            className={`doer-view-tab ${feedView === 'preview' ? 'doer-view-tab--active' : ''}`}
            onClick={() => setFeedView('preview')}
          >
            Preview
          </button>
        </div>
        {feedView === 'preview' && (
          <span className="doer-preview-live">
            <span className="doer-preview-dot" aria-hidden="true" />
            Live · ~3 FPS · RAM only
          </span>
        )}
      </div>

      {feedView === 'preview' ? (
        <div className="doer-preview-pane">
          {previewFrame ? (
            <>
              <div
                ref={previewStageRef}
                className={`doer-preview-stage ${previewZoom > 1 ? 'doer-preview-stage--zoomed' : ''}`}
                onWheel={(e) => {
                  e.preventDefault()
                  const delta = e.deltaY < 0 ? 0.25 : -0.25
                  setZoomClamped(previewZoom + delta)
                }}
                onDoubleClick={() => {
                  setZoomClamped(previewZoom > 1 ? 1 : 2)
                }}
                onPointerDown={(e) => {
                  if (previewZoom <= 1) return
                  if ((e.target as HTMLElement).closest('.doer-preview-hud')) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  previewDragRef.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    startPanX: previewPan.x,
                    startPanY: previewPan.y
                  }
                }}
                onPointerMove={(e) => {
                  const d = previewDragRef.current
                  if (!d.active || !previewStageRef.current) return
                  const rect = previewStageRef.current.getBoundingClientRect()
                  const dx = (e.clientX - d.startX) / (rect.width * previewZoom)
                  const dy = (e.clientY - d.startY) / (rect.height * previewZoom)
                  setPreviewPan({
                    x: clamp01(d.startPanX - dx),
                    y: clamp01(d.startPanY - dy)
                  })
                }}
                onPointerUp={() => {
                  previewDragRef.current.active = false
                }}
                onPointerCancel={() => {
                  previewDragRef.current.active = false
                }}
              >
                <img
                  className="doer-preview-img"
                  src={previewFrame.dataUrl}
                  alt={previewFrame.title || 'Live browser preview'}
                  draggable={false}
                  style={{
                    transform: `scale(${previewZoom})`,
                    transformOrigin: `${previewPan.x * 100}% ${previewPan.y * 100}%`
                  }}
                />

                {previewStale && (
                  <div className="doer-preview-stale">
                    Browser hidden on another workspace — switch to it to refresh
                  </div>
                )}

                <div className="doer-preview-hud">
                  {previewZoom > 1 && (
                    <div
                      className="doer-preview-minimap"
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        const r = e.currentTarget.getBoundingClientRect()
                        setPreviewPan({
                          x: clamp01((e.clientX - r.left) / r.width),
                          y: clamp01((e.clientY - r.top) / r.height)
                        })
                      }}
                    >
                      <img src={previewFrame.dataUrl} alt="" draggable={false} />
                      <div
                        className="doer-preview-minimap-box"
                        style={{
                          width: `${100 / previewZoom}%`,
                          height: `${100 / previewZoom}%`,
                          left: `${Math.max(0, Math.min(100 - 100 / previewZoom, previewPan.x * 100 - 50 / previewZoom))}%`,
                          top: `${Math.max(0, Math.min(100 - 100 / previewZoom, previewPan.y * 100 - 50 / previewZoom))}%`
                        }}
                      />
                    </div>
                  )}

                  <div className="doer-zoom-bar">
                    {previewZoom > 1 && (
                      <>
                        <button
                          type="button"
                          className="doer-zoom-btn"
                          title="Zoom out"
                          aria-label="Zoom out"
                          onClick={() => setZoomClamped(previewZoom - 0.5)}
                        >
                          −
                        </button>
                        <input
                          type="range"
                          className="doer-zoom-slider"
                          min={1}
                          max={4}
                          step={0.1}
                          value={previewZoom}
                          aria-label="Preview zoom level"
                          onChange={(e) => setZoomClamped(Number(e.target.value))}
                        />
                      </>
                    )}
                    <button
                      type="button"
                      className="doer-zoom-btn"
                      title={previewZoom >= 4 ? 'Reset zoom' : 'Zoom in'}
                      aria-label={previewZoom >= 4 ? 'Reset zoom' : 'Zoom in'}
                      onClick={() =>
                        setZoomClamped(previewZoom >= 4 ? 1 : previewZoom + 0.5)
                      }
                    >
                      {previewZoom >= 4 ? '1×' : '+'}
                    </button>
                  </div>
                </div>
              </div>
              <div className="doer-preview-bar">
                <span className="doer-preview-url">
                  {previewFrame.title || previewFrame.url || 'Active tab'}
                </span>
                {logs.length > 0 && (
                  <span className="doer-preview-status">
                    {logs[logs.length - 1].text.replace(/\s+/g, ' ').slice(0, 64)}
                  </span>
                )}
              </div>
            </>
          ) : (
            <div className="doer-preview-empty">
              {previewError || 'Connecting to Doer Bridge preview…'}
            </div>
          )}
        </div>
      ) : (
        <div className="doer-feed">
          {logs.length === 0 && (
            <div className="doer-empty">
              <div className="doer-empty-title">Ready when you are.</div>
              <div className="doer-empty-copy">
                Tap the mic to speak in Hindi, English, or Hinglish — or try a command below.
              </div>
              <div className="doer-empty-chips">
                {QUICK_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    className="doer-example-chip"
                    disabled={running || recording || transcribing}
                    onClick={() => setInput(example)}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          )}

          {logs.map((item) => (
            <div key={item.id} className={`doer-log doer-log--${item.kind}`}>
              <span className="doer-log-rail" aria-hidden="true">
                {item.kind === 'user' ? (
                  '›'
                ) : item.kind === 'result' ? (
                  '✓'
                ) : (
                  <span className="doer-log-dot" />
                )}
              </span>
              <div className="doer-log-content">
                <div className="doer-log-text">{item.text}</div>
                {item.meta && <div className="doer-log-meta">{item.meta}</div>}
              </div>
            </div>
          ))}
          <div ref={logEndRef} />
        </div>
      )}

      <footer className="doer-footer-hint">
        <span>{running ? 'Running task…' : 'Local-first · Approval guarded'}</span>
        <span>{voiceEnabled ? 'Voice feedback on' : 'Voice muted'}</span>
      </footer>
    </div>
  )
}

export default App
