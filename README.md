# Doer

**A Linux-first, Hinglish-friendly, voice-controlled desktop agent** powered by **Sarvam AI**.

Speak in **Hindi, English, or Hinglish**, and **Doer** gets everyday tasks done across your **Brave/Chrome browser** and **Linux desktop** in seconds.

---

## Powered by Sarvam AI

- **Saaras v4** — Hindi, English, and Hinglish speech-to-text (`codemix` mode)
- **Sarvam 105B** — reasoning and task execution across browser and desktop apps
- **Bulbul v4 Flash** — natural, concise spoken replies

---

## How It Works

```mermaid
flowchart LR
  user(["You (Voice or Text)"])
  stt["Saaras v4<br/>Speech to Text"]
  doer["Doer<br/>(Sarvam 105B)"]
  browser["Brave / Chrome<br/>(Doer Bridge)"]
  desktop["Linux Desktop<br/>(Apps & Accessibility)"]
  tts["Bulbul v4 Flash<br/>Text to Speech"]

  user -->|speak| stt --> doer
  user -->|type| doer
  doer <-->|tabs · click · type · scroll| browser
  doer <-->|launch · control| desktop
  doer --> tts --> user
```

---

## What Doer Can Do

- **Voice & text commands** in Hindi, English, or Hinglish
- **Real browser control** right inside your logged-in Brave or Chrome tabs (open sites, switch tabs, search, click, type, go back/forward, smooth auto-scroll)
- **Desktop app launching & control** on Linux (KDE Plasma / Wayland)
- **Built-in safety** — asks for confirmation before risky commands or sensitive actions, refuses password fields, and supports instant **Stop**

---

## Quick Setup

### Requirements
- Linux (tested on **CachyOS · KDE Plasma Wayland**)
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
- *"YouTube kholo aur React hooks tutorial search karo"*
- *"continue scrolling"* → *"slow scroll"* → *"stop"*
- *"go back"* / *"go forward"* / *"list tabs"*
- *"open wikipedia.org in a new tab, type Sarvam AI and press enter"*
- *"is page ka short summary batao"*
- *"open terminal"* / *"open vs code"* / *"list open windows"*

---

## Scripts
```bash
pnpm dev        # Run in development mode
pnpm typecheck  # Type-check project
pnpm lint       # Run ESLint
pnpm build      # Build for production
```

## Support

If you find Doer useful, consider giving this repo a ⭐ **star** — it really helps!

## License

Originally started during the Sarvam Year-End Hackathon 2026.
