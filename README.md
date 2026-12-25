# Voice Desktop Assistant (Linux)

A Linux-first desktop assistant built for the **Sarvam Year-End Hackathon 2026** (**Resolution 05: Stop Procrastinating**).

Designed to help stay focused and handle everyday browser and desktop tasks using natural **Hindi, English, and Hinglish** commands — powered by **Sarvam AI**.

## Current Status (Day 1)
- Core Electron + React + TypeScript desktop app working locally on KDE Plasma (Wayland)
- Browser bridge extension for Brave / Chrome (tab actions, navigation, typing, clicking, smooth auto-scroll)
- Instant local fast-path for common commands + **Sarvam 105B** for multi-step tasks
- Guardrails & approval prompts for risky commands
- Next up: refining core actions and adding voice (**Saaras** STT + **Bulbul** TTS)

## Stack
- **App:** Electron, React, TypeScript, Vite
- **Browser:** Brave / Chrome Bridge extension (with Playwright fallback)
- **Desktop:** Python AT-SPI2 worker
- **AI:** Sarvam AI (`sarvam-105b`, with Saaras & Bulbul planned next)

## Local Setup

```bash
pnpm install
cp .env.example .env    # add your SARVAM_API_KEY
```

Python worker (Linux / system PyGObject):
```bash
uv venv worker/.venv --python /usr/bin/python3 --system-site-packages
```

Load the browser extension (optional, recommended for Brave/Chrome):
1. Open `brave://extensions` or `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `chrome-extension/`

Run:
```bash
pnpm dev
```

## Notes
- Local API keys (`.env`), logs (`logs/`), and cache files (`.skydive-cache.json`) are excluded from Git.
# sarvam-hackathon
