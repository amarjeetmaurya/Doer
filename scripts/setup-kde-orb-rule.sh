#!/usr/bin/env bash
set -euo pipefail

# Safely adds/updates a KWin 6 Window Rule strictly for "Doer Orb"
# (always on top, all virtual desktops, top-center start, draggable, no focus steal).

RULE_GROUP="doer-orb"
CONFIG_FILE="kwinrulesrc"

if ! command -v kwriteconfig6 >/dev/null 2>&1; then
  echo "kwriteconfig6 not found — this script is for KDE Plasma 6."
  exit 1
fi

EXISTING_RULES="$(kreadconfig6 --file "$CONFIG_FILE" --group General --key rules 2>/dev/null || true)"
if [[ -z "$EXISTING_RULES" ]]; then
  NEW_RULES="$RULE_GROUP"
  NEW_COUNT=1
elif [[ ",$EXISTING_RULES," == *",$RULE_GROUP,"* ]]; then
  NEW_RULES="$EXISTING_RULES"
  NEW_COUNT="$(awk -F',' '{print NF}' <<< "$NEW_RULES")"
else
  NEW_RULES="${EXISTING_RULES},${RULE_GROUP}"
  NEW_COUNT="$(awk -F',' '{print NF}' <<< "$NEW_RULES")"
fi

kwriteconfig6 --file "$CONFIG_FILE" --group General --key count "$NEW_COUNT"
kwriteconfig6 --file "$CONFIG_FILE" --group General --key rules "$NEW_RULES"

# Exact title match: ONLY affects the Doer Orb floating pill.
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key Description "Doer Orb (Top-Center, Always on Top, All Desktops)"
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key title "Doer Orb"
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key titlematch 1
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key types 4294967295

# Force always on top of every window.
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key above --type bool true
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key aboverule 2

# Force visible on all virtual desktops / workspaces.
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key desktops '\0'
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key desktopsrule 2

# Keep out of taskbar, pager, and Alt+Tab switcher.
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skiptaskbar --type bool true
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skiptaskbarrule 2
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skippager --type bool true
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skippagerrule 2
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skipswitcher --type bool true
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key skipswitcherrule 2

# Don't steal keyboard focus when clicking the orb.
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key acceptfocus --type bool false
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key acceptfocusrule 2

# Start top-center ("Apply Initially" = 3 so you can drag it freely anywhere).
POS_X="${1:-899}"
POS_Y="${2:-10}"
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key position "${POS_X},${POS_Y}"
kwriteconfig6 --file "$CONFIG_FILE" --group "$RULE_GROUP" --key positionrule 3

if command -v qdbus6 >/dev/null 2>&1; then
  qdbus6 org.kde.KWin /KWin reconfigure || true
fi

echo "Installed KWin rule '$RULE_GROUP' (start position=${POS_X},${POS_Y}, always-on-top, all desktops)."
