export const SITE_HINTS: Record<string, string> = {
  discord:
    'Discord: Call skills via run_skill (never as top-level tools): run_skill("discord_open_channel", { channel, server? }), run_skill("discord_send_channel", { server, channel, message }), run_skill("discord_read_latest", { server?, channel?, person? }), run_skill("discord_open_settings", { section? }), run_skill("discord_reply", { message, match? }), run_skill("discord_react", { emoji, match? }), run_skill("discord_delete_message", { match? }). IMPORTANT: If the user names ANY channel, server, or DM person (e.g. "announcement", "general", "Sarvam server"), ALWAYS pass it in args — e.g. run_skill("discord_read_latest", { server: "Sarvam", channel: "general" }) or run_skill("discord_read_latest", { channel: "announcement" }). ONLY pass {} when reading the ALREADY-open chat without switching. To find or open a link from a Discord message, call run_skill("discord_read_latest", { channel?, server? }) (it includes exact Links: URLs), then open the exact URL with browser_new_tab when asked for a new tab — do NOT invent URLs, click "Image" elements, or scroll blindly. Never type server names into Discord\'s "Search ..." combobox, and never navigate to discord.com/settings/* (settings opens as a popup via run_skill("discord_open_settings", {})). If the user names a server before reacting/replying/deleting, open that server/channel first.',
  gdrive:
    'Google Drive: Call skills via run_skill (never as top-level tools): run_skill("gdrive_list_files", { query?, view?: "current"|"home"|"my-drive" }) and run_skill("gdrive_open_file", { query, play? }). To open a folder or read a file inside Drive, ALWAYS use run_skill("gdrive_open_file", { query }) — do NOT click "me", "More actions", or "Download". Never invent drive.google.com/file/d/<name> or docs.google.com/document/d/<name> URLs.',
  whatsapp:
    'WhatsApp Web: Call skills via run_skill (never as top-level tools): run_skill("whatsapp_read_latest", { person? }), run_skill("whatsapp_open_chat", { person }), or run_skill("whatsapp_send_message", { person, message }).',
  media:
    'Media (YouTube / YouTube Music / Spotify): Never invent YouTube /watch?v=... URLs. For playing songs/videos, ALWAYS call run_skill("media_play", { query?, platform: "youtube"|"youtube_music"|"spotify"|"auto", index?, start_seconds? }). For play/pause/seek/next/previous/mute/unmute, ALWAYS call run_skill("media_control", { action, platform?, seconds?, timestamp? }). Never substitute YouTube for another requested platform.',
  sarvam:
    'Sarvam / Indus: Call skills via run_skill (never as top-level tools): run_skill("sarvam_open_section", { section }) / run_skill("sarvam_get_credits", {}) when relevant, or read the page text after navigating.',
  chatgpt:
    'ChatGPT: You can ask questions directly on https://chatgpt.com/ without logging in — type into the visible "Chat with ChatGPT" / "Ask ChatGPT" textbox with browser_type (press_enter: true), then read the reply with browser_read_text. Never navigate to r.jina.ai/*, /api/auth/*, or invented /c/* URLs. When combining with another open site (like Excalidraw), open ChatGPT with browser_new_tab so you do not overwrite the existing tab.',
  excalidraw:
    'Excalidraw (web app at https://excalidraw.com/ — NEVER call open_app for it; skills open the tab automatically): Live canvas elements are listed in context (call run_skill("excalidraw_list_shapes", {}) to refresh). To clear/empty/remove EVERYTHING from the canvas, ALWAYS call run_skill("excalidraw_clear", {}) in 1 step (NEVER set color="transparent" or delete elements one by one). To delete one specific shape, call run_skill("excalidraw_style", { target, action: "delete" }). If the user asks a question about what is ALREADY on the canvas (e.g. "what is this?", "explain this", "ye kya hai?", "iska use kahan karte hain?"), DO NOT redraw or call excalidraw_mermaid — answer directly from the canvas context (only call excalidraw_write if they ask to write notes on the canvas). Only call run_skill("excalidraw_mermaid", { mermaid }) when explicitly asked to draw/create a new diagram (and add excalidraw_write position="below" only if they also ask for notes on the canvas). For single shapes, call run_skill("excalidraw_draw", { shape, label?, position?: "center"|"right"|"left"|"below"|"above" }) — omit position when drawing multiple shapes so they auto-layout side by side (never pass "center" for multiple shapes). For arrows between drawn shapes, call run_skill("excalidraw_connect", { from, to, label? }). For styled text in 1 step, call run_skill("excalidraw_write", { text, inside?, position?: "above"|"below"|"left"|"right"|"center", color?, fontSize?: "S"|"M"|"L"|"XL", fontFamily?: "hand"|"normal"|"code", align? }). To restyle an existing element, call run_skill("excalidraw_style", { target?, color?: "black"|"red"|"green"|"blue"|"orange", background?: "transparent"|"red"|"green"|"blue"|"yellow", strokeStyle?, strokeWidth?, fillStyle?, sloppiness?, edges?, fontSize?, fontFamily?, align?, action? }). Never redraw shapes or use action="duplicate" if styling fails.'
}

export function getSiteHints(activeUrl: string, command: string): string {
  const url = activeUrl.toLowerCase()
  const cmd = command.toLowerCase()
  const matched: string[] = []

  if (url.includes('discord.com') || /\bdiscord\b/.test(cmd)) {
    matched.push(SITE_HINTS.discord)
  }
  if (url.includes('drive.google.com') || url.includes('docs.google.com') || /\b(?:google\s*drive|gdrive|drive)\b/.test(cmd)) {
    matched.push(SITE_HINTS.gdrive)
  }
  if (url.includes('web.whatsapp.com') || /\bwhatsapp\b/.test(cmd)) {
    matched.push(SITE_HINTS.whatsapp)
  }
  if (
    url.includes('youtube.com') ||
    url.includes('spotify.com') ||
    /\b(?:youtube|yt\s*music|spotify|soptify|song|music|play|pause|resume|next|previous|mute|unmute|seek|skip\s+ad)\b/.test(cmd)
  ) {
    matched.push(SITE_HINTS.media)
  }
  if (url.includes('sarvam.ai') || /\b(?:sarvam|indus|credits?|billing)\b/.test(cmd)) {
    matched.push(SITE_HINTS.sarvam)
  }
  if (url.includes('chatgpt.com') || url.includes('chat.openai.com') || /\bchat\s*gpt\b/i.test(cmd)) {
    matched.push(SITE_HINTS.chatgpt)
  }
  if (
    url.includes('excalidraw.com') ||
    /\b(?:excalidraw|excali\s*draw|excali|xcalidraw|xcal|xcalor|scali\s*draw|scaly\s*draw|escare\s*draw|scalemodeler|whiteboard|draw|sketch)\b/.test(cmd)
  ) {
    matched.push(SITE_HINTS.excalidraw)
  }

  return matched.length > 0 ? `\n[Site hints]\n${matched.map((h) => `- ${h}`).join('\n')}` : ''
}
