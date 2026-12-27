# Doer

**A Linux-first, multilingual, voice-controlled desktop agent** powered by **Sarvam AI**.

Speak or type in **English, Hinglish, or 10 Indian languages** (with **Auto-detect** or manual selection right from the header), and **Doer** gets everyday tasks done across your **Brave/Chrome browser** and **Linux desktop** in seconds.

---

## Powered by Sarvam AI

- **Saaras v4** — speech-to-text across English, Hinglish, and 10 Indian languages (auto-detect or manual `language_code`)
- **Sarvam 105B** — reasoning and task execution across browser and desktop apps, replying in your active/detected language while keeping tool arguments clean
- **Bulbul v4 Flash** — natural, concise spoken replies matching your selected or detected language

---

## Supported Languages

Pick any language from the borderless **Globe** dropdown in the header — or leave it on **Auto-detect** (spoken commands use Saaras detection, and typed Indic-script commands automatically match the script's language for Bulbul TTS). Your choice is saved locally.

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

- **Voice & text commands** in English, Hinglish, and 10 Indian languages (with Auto-detect + header language dropdown)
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
- *"டார்க் தீம் ஆன் பண்ணு"* / *"নতুন ট্যাব খোলো"* *(Tamil, Bengali & 8 more Indian languages)*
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
