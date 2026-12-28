import { useCallback, useEffect, useRef, useState } from 'react'
import { isLanguagePreference, type LanguagePreference } from '../../shared/languages'
import type { ApprovalRequest } from '../../shared/ipc'

type OrbMode = 'idle' | 'listening' | 'transcribing' | 'running' | 'approval' | 'done' | 'error'

const THEME_STORAGE_KEY = 'doer:theme'
const LANGUAGE_STORAGE_KEY = 'doer:language'

function readTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light') return 'light'
    if (saved === 'dark') return 'dark'
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function readLanguage(): LanguagePreference {
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return isLanguagePreference(saved) ? saved : 'auto'
  } catch {
    return 'auto'
  }
}

function GripGlyph(): React.JSX.Element {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
      <circle cx="2.5" cy="2.5" r="1.2" />
      <circle cx="7.5" cy="2.5" r="1.2" />
      <circle cx="2.5" cy="7" r="1.2" />
      <circle cx="7.5" cy="7" r="1.2" />
      <circle cx="2.5" cy="11.5" r="1.2" />
      <circle cx="7.5" cy="11.5" r="1.2" />
    </svg>
  )
}

function MicGlyph(): React.JSX.Element {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <line x1="12" y1="18" x2="12" y2="21" />
    </svg>
  )
}

function StopGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  )
}

function ExpandGlyph(): React.JSX.Element {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 5h5v5" />
      <path d="M19 5l-7 7" />
      <path d="M10 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3" />
    </svg>
  )
}

export default function FloatingOrb(): React.JSX.Element {
  const [mode, setMode] = useState<OrbMode>('idle')
  const [caption, setCaption] = useState<string>('')
  const [approval, setApproval] = useState<ApprovalRequest | null>(null)
  const [hovered, setHovered] = useState(false)
  const [bars, setBars] = useState<number[]>([0.25, 0.35, 0.5, 0.35, 0.25])

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number>(0)
  const collapseTimerRef = useRef<number | null>(null)
  const busyRef = useRef(false)
  const hoveredRef = useRef(false)

  const clearCollapse = useCallback(() => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current)
      collapseTimerRef.current = null
    }
  }, [])

  const scheduleCollapse = useCallback(
    (delayMs = 3600) => {
      clearCollapse()
      collapseTimerRef.current = window.setTimeout(() => {
        if (hoveredRef.current || busyRef.current || recorderRef.current) return
        setMode('idle')
        setCaption('')
      }, delayMs)
    },
    [clearCollapse]
  )

  useEffect(() => {
    hoveredRef.current = hovered
    if (!hovered && (mode === 'done' || mode === 'error')) {
      scheduleCollapse(1800)
    }
  }, [hovered, mode, scheduleCollapse])

  useEffect(() => {
    document.title = 'Doer Orb'
    const applyTheme = (): void => {
      document.documentElement.dataset.theme = readTheme()
    }
    applyTheme()
    const onStorage = (e: StorageEvent): void => {
      if (e.key === THEME_STORAGE_KEY) applyTheme()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const expanded = mode !== 'idle'
  useEffect(() => {
    void window.api.doer.setFloatingExpanded(expanded)
  }, [expanded])

  const stopMeter = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
  }, [])

  const startMeter = useCallback(
    (stream: MediaStream) => {
      stopMeter()
      try {
        const ctx = new AudioContext()
        const src = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 32
        src.connect(analyser)
        audioCtxRef.current = ctx
        const data = new Uint8Array(analyser.frequencyBinCount)
        const tick = (): void => {
          analyser.getByteFrequencyData(data)
          const next = [1, 2, 3, 4, 5].map((i) => {
            const v = (data[i] ?? 0) / 255
            return Math.max(0.18, Math.min(1, v * 1.35))
          })
          setBars(next)
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      } catch {
        // Fallback CSS animation still shows listening state.
      }
    },
    [stopMeter]
  )

  const runTranscript = useCallback(
    async (audioBlob: Blob) => {
      const lang = readLanguage()
      setMode('transcribing')
      setCaption('Transcribing…')
      busyRef.current = true
      try {
        const bytes = new Uint8Array(await audioBlob.arrayBuffer())
        const { transcript, languageCode } = await window.api.doer.transcribe(
          bytes,
          audioBlob.type || 'audio/webm',
          lang
        )
        const clean = transcript.trim()
        if (!clean) {
          setMode('error')
          setCaption("Didn't catch that.")
          busyRef.current = false
          scheduleCollapse(2600)
          return
        }
        setMode('running')
        setCaption(clean.slice(0, 44))
        const pref = languageCode ?? lang
        const res = await window.api.doer.run(clean, pref)
        busyRef.current = false
        setMode(res.ok ? 'done' : 'error')
        setCaption((res.text || 'Done.').replace(/\s+/g, ' ').trim().slice(0, 56))
        scheduleCollapse(3800)
      } catch (err) {
        busyRef.current = false
        setMode('error')
        setCaption((err instanceof Error ? err.message : String(err)).slice(0, 56))
        scheduleCollapse(4000)
      }
    },
    [scheduleCollapse]
  )

  const toggleRecording = useCallback(async () => {
    clearCollapse()
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop()
      return
    }
    if (busyRef.current) {
      await window.api.doer.stop()
      busyRef.current = false
      setMode('idle')
      setCaption('')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm'
      const recorder = new MediaRecorder(stream, { mimeType: mime })
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        stopMeter()
        stream.getTracks().forEach((t) => t.stop())
        streamRef.current = null
        recorderRef.current = null
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        chunksRef.current = []
        if (blob.size > 200) {
          void runTranscript(blob)
        } else {
          setMode('idle')
          setCaption('')
        }
      }
      recorderRef.current = recorder
      recorder.start()
      startMeter(stream)
      setMode('listening')
      setCaption('Listening…')
    } catch {
      setMode('error')
      setCaption('Mic unavailable.')
      scheduleCollapse(3000)
    }
  }, [clearCollapse, runTranscript, scheduleCollapse, startMeter, stopMeter])

  useEffect(() => {
    const offEvent = window.api.doer.onEvent((event) => {
      if (recorderRef.current) return
      clearCollapse()
      if (event.type === 'status') {
        if (!busyRef.current && event.text === 'Stopped.') {
          setMode('idle')
          setCaption('')
          return
        }
        busyRef.current = true
        setMode('running')
        setCaption(event.text.replace(/^↳\s*/, '').slice(0, 48))
      } else if (event.type === 'step') {
        busyRef.current = true
        setMode('running')
        setCaption(event.tool)
      } else if (event.type === 'result') {
        busyRef.current = false
        setMode('done')
        setCaption(event.text.replace(/\s+/g, ' ').trim().slice(0, 56))
        scheduleCollapse(4000)
      } else if (event.type === 'error') {
        busyRef.current = false
        setMode('error')
        setCaption(event.text.replace(/\s+/g, ' ').trim().slice(0, 56))
        scheduleCollapse(4400)
      }
    })

    const offApproval = window.api.doer.onApproval((req) => {
      clearCollapse()
      setApproval(req)
      setMode('approval')
      setCaption(req.title.slice(0, 42))
    })

    const offResolved = window.api.doer.onApprovalResolved((id) => {
      setApproval((cur) => {
        if (cur?.id === id) {
          setMode(busyRef.current ? 'running' : 'idle')
          setCaption(busyRef.current ? 'Working…' : '')
          return null
        }
        return cur
      })
    })

    const offToggleVoice = window.api.doer.onToggleVoice(() => {
      void toggleRecording()
    })

    return () => {
      offEvent()
      offApproval()
      offResolved()
      offToggleVoice()
      clearCollapse()
      stopMeter()
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }
  }, [clearCollapse, scheduleCollapse, stopMeter, toggleRecording])

  const handleStop = (): void => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop()
      return
    }
    void window.api.doer.stop()
    busyRef.current = false
    setApproval(null)
    setMode('idle')
    setCaption('')
  }

  return (
    <div
      className={`fo-stage fo-mode-${mode}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onContextMenu={(e) => {
        e.preventDefault()
        void window.api.doer.toggleMainWindow()
      }}
    >
      <div className={`fo-dock ${expanded ? 'fo-dock--expanded' : 'fo-dock--idle'}`}>
        {/* Native Wayland compositor drag handle (-webkit-app-region: drag) */}
        <div className="fo-grip" title="Drag to move Doer pill" aria-label="Drag handle">
          <GripGlyph />
        </div>

        {/* Dedicated clickable mic button (-webkit-app-region: no-drag) */}
        <button
          type="button"
          className="fo-orb"
          onClick={() => {
            if (!approval) void toggleRecording()
          }}
          title="Click to speak (Ctrl+Alt+Space)"
          aria-label="Speak command"
        >
          <span className="fo-orb-ring" aria-hidden="true" />
          <span className="fo-orb-glyph">
            {mode === 'running' || mode === 'transcribing' ? (
              <span className="fo-spinner" />
            ) : (
              <MicGlyph />
            )}
          </span>
        </button>

        {expanded && (
          <div className="fo-panel">
            {mode === 'listening' && (
              <div className="fo-wave" aria-hidden="true">
                {bars.map((h, i) => (
                  <span
                    key={i}
                    className="fo-wave-bar"
                    style={{ height: `${Math.round(h * 18)}px` }}
                  />
                ))}
              </div>
            )}
            <span className="fo-caption">{caption || 'Doer'}</span>

            {mode === 'approval' && approval ? (
              <div className="fo-actions">
                <button
                  type="button"
                  className="fo-mini-btn fo-mini-btn--allow"
                  onClick={() => void window.api.doer.respondApproval(approval.id, true)}
                >
                  OK
                </button>
                <button
                  type="button"
                  className="fo-mini-btn fo-mini-btn--deny"
                  onClick={() => void window.api.doer.respondApproval(approval.id, false)}
                >
                  No
                </button>
              </div>
            ) : mode === 'listening' || mode === 'running' || mode === 'transcribing' ? (
              <button
                type="button"
                className="fo-stop-btn"
                onClick={handleStop}
                title="Stop (Ctrl+Alt+X)"
                aria-label="Stop"
              >
                <StopGlyph />
              </button>
            ) : null}
          </div>
        )}

        <button
          type="button"
          className="fo-open-btn"
          onClick={() => void window.api.doer.openMainWindow()}
          title="Open Doer Console"
          aria-label="Open Doer Console"
        >
          <ExpandGlyph />
        </button>
      </div>
    </div>
  )
}
