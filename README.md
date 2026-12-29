<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="resources/wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="resources/wordmark-light.svg" />
  <img src="resources/wordmark-light.svg" height="58" alt="Doer" />
</picture>

<br />

**A Linux-first, multilingual, voice-controlled desktop agent powered by Sarvam AI.**

Speak or type in **English, Hinglish, or 10 Indian languages**, and Doer operates your real logged-in **Brave/Chrome browser** and **Linux desktop** using compact DOM/accessibility trees and deterministic site skills — not slow screenshot loops.

[![Sarvam AI](https://img.shields.io/badge/Powered_by-Sarvam_AI-bf5a2b?style=flat-square)](https://www.sarvam.ai/)
[![Linux Wayland](https://img.shields.io/badge/OS-Linux_%C2%B7_KDE_Wayland-2e6650?style=flat-square)](#quick-setup)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square)](tsconfig.node.json)
[![Electron](https://img.shields.io/badge/Electron-44-47848f?style=flat-square)](package.json)
[![Tests](https://img.shields.io/badge/tests-59_passing-16a34a?style=flat-square)](#scripts)
[![Demo Video](https://img.shields.io/badge/Demo-Watch_Video-e07645?style=flat-square)](https://drive.google.com/file/d/1MbedYquu7_IXxusj5jjLzCj1-HlplbNC/view?usp=sharing)

</div>

---

## Demo Video

Watch Doer live — problem statement, architecture, and real actions across Discord, Google Drive, YouTube, and Excalidraw (built for **Resolution 05 — Stop Procrastinating**):

> **[Watch the Demo Video (Google Drive)](https://drive.google.com/file/d/1MbedYquu7_IXxusj5jjLzCj1-HlplbNC/view?usp=sharing)**

---

## Powered by Sarvam AI

- **Saaras v4** — code-mix speech-to-text across English, Hinglish, and 10 Indian languages (auto-detect or manual selection)
- **Sarvam 105B** — reasoning and structured tool calling across browser skills and desktop actions
- **Bulbul v4 Flash** — natural, concise spoken replies matching your active or detected language

---

## What Doer Can Do

- **Native Wayland floating bot** — GTK4 layer-shell overlay (`worker/floating_pill.py`) with live mic waveform morph, combined voice + typed input, right-side speech bubble, speaking mouth animation, and inline approval cards
- **Excalidraw live canvas** — camera-aware (`localStorage` + viewport zoom/scroll) Mermaid-to-Excalidraw diagrams, styled text, color/stroke/fill restyling, and 1-step clear
- **Media control** — play, pause, skip, seek, and mute across Spotify, YouTube Music, and YouTube (with background-tab detection)
- **Files & docs** — search, open, and read Google Drive folders, text files, Google Docs, and videos
- **Messaging** — switch channels, extract announcement links, react, reply, and delete on Discord & WhatsApp Web (with server/channel approval prompts)
- **Fast local actions** — instant 0-token handling for everyday commands (scroll, back/forward, tabs, skip ad, open apps)
- **Browser & desktop** — works inside your logged-in Brave/Chrome (with a Doer ghost cursor, optional *Follow working window* focus jump, and edge glow) and controls native Linux apps via AT-SPI2

---

## How It Works

```mermaid
flowchart LR
  user(["You (Voice or Text)"])
  stt["Saaras v4<br/>Speech to Text"]
  fast["0-Token Fast-Path<br/>& Site Skills"]
  llm["Doer Agent<br/>(Sarvam 105B)"]
  browser["Brave / Chrome<br/>(Doer Bridge CDP)"]
  desktop["Linux Desktop<br/>(AT-SPI2 Helper)"]
  tts["Bulbul v4 Flash<br/>Text to Speech"]

  user -->|speak| stt --> fast
  user -->|type| fast
  fast -->|direct match| browser
  fast -->|complex task| llm
  llm <-->|tabs · click · type · skills| browser
  llm <-->|launch · windows| desktop
  fast --> tts --> user
  llm --> tts
```

<details open>
<summary><strong>Command Routing Flow</strong></summary>

```mermaid
flowchart TD
  in(["Voice / Text Command"])
  fp{"Matches 0-Token<br/>Fast-Path?"}
  exec_fp["Run Directly<br/>(scroll · media · tabs · open)"]
  skill{"Has Deterministic<br/>Site Skill?"}
  exec_sk["Run Site Skill<br/>(Spotify · YT · GDrive · Discord · WhatsApp)"]
  agent["Sarvam 105B Agent Loop<br/>(compact DOM snapshot + guards)"]
  done(["Verify & Speak Reply"])

  in --> fp
  fp -->|Yes| exec_fp --> done
  fp -->|No| skill
  skill -->|Yes| exec_sk --> done
  skill -->|No| agent --> done
```

</details>

---

## Why DOM Trees Instead of Screenshots?

| Approach | Speed | Token Cost | Reliability on Logged-in Apps |
| :--- | :--- | :--- | :--- |
| **Doer (DOM / AT-SPI2 + Fast-Path)** | Instant for local actions; 1–3 steps for web tasks | **0 tokens** on fast-paths; compact element trees otherwise | Uses your real Chrome/Brave profile with deterministic selectors |
| Screenshot-loop agents | Slow (capture → upload → guess coordinates) | High (image tokens every step) | Easily breaks on small icons, dark themes, and dynamic layouts |

---

## Live Preview & Interface

- **Logs | Preview toggle** — switch between real-time tool/token logs and a live in-memory browser preview (RAM-only, nothing written to disk) with zoom, pan, and a corner minimap.
- **Transparent metrics** — every command displays step count, tool calls, and token usage (including `0 tokens (local fast-path)`).
- **Subtle browser glow** — highlights corners and side borders of the active tab while Doer is acting on it.

---

## Safety First

- **Approval guardrails on by default** — prompts before sending messages, destructive/chained shell commands, irreversible clicks (`send`, `delete`, `pay`, `buy`, `submit`), and auth/OAuth actions.
- **Secret path protection** — flags commands touching `.env`, `.ssh`, `id_rsa`, `credentials.json`, `Login Data`, `Cookies`, and `*.pem`/`*.key` (even with spaces/quotes like `cat .env`).
- **Anti-hallucination guards** — rejects invented YouTube `/watch?v=...` and Google Drive/Docs `/d/<filename>` URLs and routes to deterministic skills instead.
- **Password refusal & instant stop** — refuses to type into password fields, cancels repeat-click loops, and supports instant abort via **Stop** or `Ctrl+Alt+X`.
- **Local-only bridge** — Doer Bridge listens on `127.0.0.1` only, accepts connections strictly from the extension origin, and auto-detaches `chrome.debugger` after 5 seconds of idle time.

```mermaid
sequenceDiagram
  participant U as User
  participant A as Doer Agent
  participant G as Safety Guard
  participant B as Doer Bridge (Browser)

  U->>A: "Send 'Good Night' to #general on Sarvam"
  A->>G: Check action (messaging / shell / secrets)
  G-->>U: Request approval (server, channel, message)
  alt Approved
    U-->>G: Approve
    G-->>A: Proceed
    A->>B: Execute action on real tab
    B-->>A: Verified result
    A-->>U: Confirm & speak reply
  else Denied
    U-->>G: Deny
    G-->>A: Abort
    A-->>U: Cancelled safely (no action taken)
  end
```

---

## Supported Languages

Pick a language from the header **Globe** dropdown — or leave it on **Auto-detect** (spoken commands use Saaras detection; typed Indic-script commands automatically match the script's language for Bulbul TTS).

| Language | Native | Code |
| :--- | :--- | :--- |
| Auto-detect | Auto | `auto` |
| English | English | `en-IN` |
| Hindi | हिन्दी | `hi-IN` |
| Bengali | বাংলা | `bn-IN` |
| Gujarati | ગુજરાતી | `gu-IN` |
| Kannada | ಕನ್ನಡ | `kn-IN` |
| Malayalam | മലയാളം | `ml-IN` |
| Marathi | मराठी | `mr-IN` |
| Odia | ଓଡ଼ିଆ | `od-IN` *(normalizes `or-IN`)* |
| Punjabi | ਪੰਜਾਬੀ | `pa-IN` |
| Tamil | தமிழ் | `ta-IN` |
| Telugu | తెలుగు | `te-IN` |

---

## Quick Setup

### Requirements
- Linux (tested on **CachyOS · KDE Plasma 6 Wayland**)
- **Node.js** + **pnpm**
- **Python 3** with PyGObject (`Atspi` 2.0) and **uv**
- **Brave** or **Google Chrome**
- A **Sarvam AI API key**

### 1. Install & configure
```bash
cd doer
pnpm install
cp .env.example .env
# Add your SARVAM_API_KEY inside .env
```

### 2. Set up the Python accessibility helper
```bash
uv venv worker/.venv --python /usr/bin/python3 --system-site-packages
worker/.venv/bin/python worker/check_atspi.py
```

### 3. Load the **Doer Bridge** browser extension
1. Open `brave://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select `doer/chrome-extension/`.

### 4. Start Doer
```bash
pnpm dev
```

---

## Example Commands

- *"play death bed song on spotify"* · *"play aasa kooda on youtube music"*
- *"play next song"* · *"pause"* · *"resume"* · *"skip youtube ad"*
- *"open google drive"* · *"open SarvamHackathon folder and tell me what is inside"*
- *"open read.txt and tell me what is inside"*
- *"discord pe sarvam ke server me 'Good Night' likh kar aao"*
- *"continue scrolling"* → *"scroll up"* → *"continue scrolling up"* → *"stop"*
- *"YouTube kholo aur React hooks tutorial search karo"*
- *"டார்க் தீம் ஆன் பண்ணு"* / *"নতুন ট্যাব খোলো"* *(Tamil, Bengali & 8 more Indian languages)*
- *"open terminal"* · *"open vs code"* · *"list open windows"*

---

## Project Structure

```text
doer/
├── chrome-extension/        # MV3 Doer Bridge extension (127.0.0.1 CDP relay)
├── resources/               # App icon and light/dark SVG wordmarks
├── scripts/                 # Helper scripts (KDE Plasma floating orb rule)
├── src/
│   ├── main/
│   │   ├── agent/           # Agent runner, prompt, fast-path, tools, safety
│   │   │   └── skills/      # Media (Spotify/YT/YT Music), GDrive, Discord, WhatsApp, Excalidraw
│   │   ├── browser/         # ChromeBridge, Playwright fallback, snapshot, edge glow
│   │   ├── core/            # Logger, safety guardrails, config
│   │   ├── desktop/         # AT-SPI2 client & GTK4 floating pill worker
│   │   └── index.ts         # Electron main process, tray, hotkeys, IPC
│   ├── preload/             # Context-isolated IPC bridge
│   ├── renderer/src/        # React UI (App, Live Preview, Settings, FloatingOrb)
│   └── shared/              # Shared IPC types
├── tests/                   # 59 zero-dependency unit tests (node --test)
└── worker/                  # Python AT-SPI2 helper & GTK4 Wayland floating bot
```

---

## Scripts

```bash
pnpm dev        # Run in development mode
pnpm test       # Run 59 zero-dependency unit tests (node --test)
pnpm typecheck  # Type-check main, preload, and renderer
pnpm lint       # Run ESLint
pnpm build      # Type-check and build production bundles
```

---

## Troubleshooting & Limitations

- **Extension not connecting:** Make sure **Doer Bridge** is loaded and enabled in `brave://extensions` or `chrome://extensions`, and click **Reload (↻)** after pulling extension changes.
- **Preview looks paused on another workspace:** On KDE Wayland, KWin pauses compositor frame callbacks for browser windows on inactive virtual desktops. Switch to the browser workspace to refresh the live preview.
- **Main-process changes not taking effect:** Restart `pnpm dev` after editing files under `src/main/`.

---

## License

Built for the **Sarvam Year-End Hackathon 2026 — Resolution 05 (Stop Procrastinating)**. If you find Doer useful, consider giving it a ⭐ **star**.
