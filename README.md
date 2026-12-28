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
[![Tests](https://img.shields.io/badge/tests-46_passing-16a34a?style=flat-square)](#scripts)

</div>

---

## Powered by Sarvam AI

- **Saaras v4** — code-mix speech-to-text across English, Hinglish, and 10 Indian languages (auto-detect or manual selection)
- **Sarvam 105B** — reasoning and structured tool calling across browser skills and desktop actions
- **Bulbul v4 Flash** — natural, concise spoken replies matching your active or detected language

---

## What Doer Can Do

- **Media control** — play, pause, skip, seek, and mute across Spotify, YouTube Music, and YouTube (with background-tab detection)
- **Files & docs** — search, open, and read Google Drive folders, text files, Google Docs, and videos
- **Messaging** — read, open, and send messages on Discord and WhatsApp Web with approval prompts
- **Fast local actions** — instant 0-token handling for everyday commands (scroll, back/forward, tabs, skip ad, open apps)
- **Browser & desktop** — works inside your logged-in Brave/Chrome (with a subtle edge glow) and controls native Linux apps via AT-SPI2
- **Floating mic pill** — compact draggable voice pill with live waveform, `Ctrl+Alt+Space` toggle, tray menu, and a Settings switch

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

---

## Safety First

- **Approval guardrails on by default** — prompts before sending messages, destructive/chained shell commands, irreversible clicks (`send`, `delete`, `pay`, `buy`, `submit`), and auth/OAuth actions.
- **Secret path protection** — flags commands touching `.env`, `.ssh`, `id_rsa`, `credentials.json`, `Login Data`, `Cookies`, and `*.pem`/`*.key` (even with spaces/quotes like `cat .env`).
- **Anti-hallucination guards** — rejects invented YouTube `/watch?v=...` and Google Drive/Docs `/d/<filename>` URLs and routes to deterministic skills instead.
- **Password refusal & instant stop** — refuses to type into password fields, cancels repeat-click loops, and supports instant abort via **Stop** or `Ctrl+Alt+X`.
- **Local-only bridge** — Doer Bridge listens on `127.0.0.1` only, accepts connections strictly from the extension origin, and auto-detaches `chrome.debugger` after 5 seconds of idle time.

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

*(Optional on KDE Plasma 6 Wayland: run `./scripts/setup-kde-orb-rule.sh` once to keep the floating **Doer Orb** pinned on top across all virtual desktops until the native `gtk4-layer-shell` sidecar lands.)*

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

## Scripts

```bash
pnpm dev        # Run in development mode
pnpm test       # Run 46 zero-dependency unit tests (node --test)
pnpm typecheck  # Type-check main, preload, and renderer
pnpm lint       # Run ESLint
pnpm build      # Type-check and build production bundles
```

---

## License

Originally started during the Sarvam Year-End Hackathon 2026. If you find Doer useful, consider giving it a ⭐ **star**.
