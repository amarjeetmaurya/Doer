export const SITE_HINTS: Record<string, string> = {
  discord:
    'Discord: Use discord_open_channel / discord_send_channel / discord_read_latest / discord_open_settings / discord_reply / discord_react / discord_delete_message. Never type server names into Discord\'s "Search ..." combobox, and never navigate to discord.com/settings/* (settings opens as a popup via discord_open_settings). If the user names a server before reacting/replying/deleting, open that server/channel first.',
  gdrive:
    'Google Drive: Use gdrive_list_files and gdrive_open_file. Never invent drive.google.com/file/d/<name> or docs.google.com/document/d/<name> URLs.',
  whatsapp:
    'WhatsApp Web: Use whatsapp_read_latest / whatsapp_send_message when available.',
  media:
    'Media (YouTube / YouTube Music / Spotify): Never invent YouTube /watch?v=... URLs. For playing songs/videos, ALWAYS call run_skill("media_play", { query?, platform: "youtube"|"youtube_music"|"spotify"|"auto", index?, start_seconds? }). For play/pause/seek/next/previous/mute/unmute, ALWAYS call run_skill("media_control", { action, platform?, seconds?, timestamp? }). Never substitute YouTube for another requested platform.',
  sarvam:
    'Sarvam / Indus: Use sarvam_open_section / sarvam_get_credits when relevant, or read the page text after navigating.'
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

  return matched.length > 0 ? `\n[Site hints]\n${matched.map((h) => `- ${h}`).join('\n')}` : ''
}
