#!/usr/bin/env python3
"""Native Linux Wayland overlay for the Doer Bot using gtk4-layer-shell.

Stays above every window across all virtual desktops/workspaces without
stealing keyboard focus. Communicates with Electron main via JSON lines
on stdin/stdout.
"""
import ctypes
import json
import math
import os
import sys
import threading

# gtk4-layer-shell MUST be loaded before libwayland-client / GTK initializes,
# otherwise Wayland treats the window as a regular xdg-shell window.
if not os.environ.get("LD_PRELOAD", "").count("libgtk4-layer-shell"):
    for _lib in ("/usr/lib/libgtk4-layer-shell.so", "/usr/lib64/libgtk4-layer-shell.so"):
        if os.path.exists(_lib):
            try:
                ctypes.CDLL(_lib)
            except Exception:
                pass
            break

import gi

gi.require_version("Gdk", "4.0")
gi.require_version("Gtk", "4.0")
gi.require_version("Gtk4LayerShell", "1.0")
from gi.repository import Gdk, GLib, Gtk, Gtk4LayerShell  # noqa: E402


# Brand palette matching DoerAi landing page (DoerAi/src/styles/globals.css):
# Deep Ink #1a1715 · Cream #faf7f2 · Terracotta #e07645 / #bf5a2b
# Sun Gold #f5d364 · Sage #5fd19f / #2e6650 · Danger #f08074
STATE_COLORS = {
    "idle": (0.980, 0.969, 0.949),          # #faf7f2 warm cream
    "listening": (0.878, 0.463, 0.271),     # #e07645 terracotta accent
    "transcribing": (0.961, 0.827, 0.392),  # #f5d364 sun gold
    "running": (0.961, 0.827, 0.392),       # #f5d364 sun gold
    "approval": (0.961, 0.827, 0.392),      # #f5d364 sun gold
    "done": (0.373, 0.820, 0.624),          # #5fd19f sage
    "error": (0.941, 0.502, 0.455),         # #f08074 warm coral
}

CSS = b"""
window, window.background {
  background: transparent;
}
.bar {
  background: rgba(26, 23, 21, 0.92);
  border: 1.5px solid rgba(250, 247, 242, 0.16);
  border-radius: 999px;
  padding: 2px 3px;
  transition: border-color 180ms ease, box-shadow 180ms ease;
}
.bar.state-listening {
  border-color: rgba(224, 118, 69, 0.88);
  box-shadow: 0 0 14px rgba(191, 90, 43, 0.36);
}
.bar.state-busy {
  border-color: rgba(245, 211, 100, 0.82);
  box-shadow: 0 0 12px rgba(245, 211, 100, 0.26);
}
.bar.state-done {
  border-color: rgba(95, 209, 159, 0.80);
  box-shadow: 0 0 12px rgba(46, 102, 80, 0.34);
}
.bar.state-error {
  border-color: rgba(240, 128, 116, 0.90);
  box-shadow: 0 0 14px rgba(180, 60, 47, 0.38);
}
.pill-btn {
  background: transparent;
  color: #faf7f2;
  border: none;
  border-radius: 999px;
  padding: 2px 4px;
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  min-height: 22px;
  min-width: 24px;
}
.pill-btn:hover {
  background: rgba(250, 247, 242, 0.12);
  color: #ffffff;
}
.pill-btn.mic-active {
  background: rgba(191, 90, 43, 0.34);
  color: #f8ebe4;
}
.pill-btn.mic-active:hover {
  background: rgba(224, 118, 69, 0.44);
}
.pill-btn.send-btn {
  background: transparent;
  color: #faf7f2;
}
.pill-btn.send-btn:hover {
  background: rgba(250, 247, 242, 0.12);
  color: #ffffff;
}
.pill-btn.send-btn.send-busy {
  background: rgba(154, 118, 56, 0.42);
  color: #f5d364;
}
.cmd-entry {
  background: rgba(26, 23, 21, 0.95);
  color: #faf7f2;
  border: 1.5px solid rgba(250, 247, 242, 0.22);
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  min-width: 184px;
  min-height: 28px;
}
.cmd-entry.state-listening {
  border-color: rgba(224, 118, 69, 0.85);
}
.cmd-entry.state-busy {
  border-color: rgba(245, 211, 100, 0.82);
}
.cmd-entry.state-error {
  border-color: rgba(240, 128, 116, 0.90);
}
.bubble {
  background: rgba(26, 23, 21, 0.94);
  color: #faf7f2;
  border: 1.5px solid rgba(250, 247, 242, 0.16);
  border-radius: 16px;
  padding: 8px 10px 8px 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
}
.bubble.state-listening {
  border-color: rgba(224, 118, 69, 0.85);
  box-shadow: 0 8px 24px rgba(191, 90, 43, 0.28);
}
.bubble.state-busy {
  border-color: rgba(245, 211, 100, 0.82);
  box-shadow: 0 8px 24px rgba(245, 211, 100, 0.18);
}
.bubble.state-done {
  border-color: rgba(95, 209, 159, 0.80);
  box-shadow: 0 8px 24px rgba(46, 102, 80, 0.26);
}
.bubble.state-error {
  border-color: rgba(240, 128, 116, 0.88);
  box-shadow: 0 8px 24px rgba(180, 60, 47, 0.28);
}
.bubble-label {
  color: #faf7f2;
  font-size: 12px;
  line-height: 1.38;
}
.bubble-close {
  background: transparent;
  color: #b8aea3;
  border: none;
  border-radius: 999px;
  padding: 0 4px;
  min-width: 18px;
  min-height: 18px;
  font-size: 12px;
}
.bubble-close:hover {
  background: rgba(250, 247, 242, 0.14);
  color: #faf7f2;
}
.approval-card {
  background: rgba(26, 23, 21, 0.96);
  color: #faf7f2;
  border: 1.5px solid rgba(245, 211, 100, 0.85);
  border-radius: 16px;
  padding: 10px 12px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48);
}
.approval-title {
  color: #f5d364;
  font-size: 12px;
  font-weight: 700;
}
.approval-detail {
  color: #e8e3dc;
  font-size: 11px;
  line-height: 1.35;
}
.approval-btn {
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid transparent;
  min-height: 24px;
}
.approval-approve {
  background: rgba(46, 102, 80, 0.65);
  border-color: rgba(95, 209, 159, 0.65);
  color: #e6f1ec;
}
.approval-approve:hover {
  background: rgba(46, 102, 80, 0.9);
}
.approval-deny {
  background: rgba(180, 60, 47, 0.25);
  border-color: rgba(240, 128, 116, 0.55);
  color: #f08074;
}
.approval-deny:hover {
  background: rgba(180, 60, 47, 0.45);
  color: #faf7f2;
}
"""


def emit(payload: dict) -> None:
    try:
        sys.stdout.write(json.dumps(payload) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


class DoerPillApp(Gtk.Application):
    def __init__(self) -> None:
        super().__init__(application_id="ai.sarvam.doer.pill")
        self.mode = "idle"
        self.audio_level = 0.0
        self.parent_pid = os.getppid()
        self.t = 0.0
        self.d_stretch = 0.0
        self.hovered = False
        self.drag_start_x = 0.0
        self.drag_start_y = 0.0
        self.margin_left = 120
        self.margin_top = 14
        self.win: Gtk.ApplicationWindow | None = None
        self.area: Gtk.DrawingArea | None = None
        self.bar: Gtk.Box | None = None
        self.mic_btn: Gtk.Button | None = None
        self.mic_stack: Gtk.Stack | None = None
        self.wave_area: Gtk.DrawingArea | None = None
        self.cancel_btn: Gtk.Button | None = None
        self.type_btn: Gtk.Button | None = None
        self.entry: Gtk.Entry | None = None
        self.typing = False
        self.bubble_win: Gtk.Window | None = None
        self.bubble_box: Gtk.Box | None = None
        self.bubble_label: Gtk.Label | None = None
        self.bubble_hide_source: int | None = None
        self.approval_win: Gtk.Window | None = None
        self.approval_title: Gtk.Label | None = None
        self.approval_detail: Gtk.Label | None = None
        self.approval_id: int | None = None

    def do_activate(self) -> None:
        provider = Gtk.CssProvider()
        provider.load_from_data(CSS)
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(),
            provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
        )

        win = Gtk.ApplicationWindow(application=self)
        win.set_decorated(False)
        win.set_resizable(False)
        win.set_default_size(248, 140)
        self.win = win

        Gtk4LayerShell.init_for_window(win)
        Gtk4LayerShell.set_namespace(win, "doer-pill")
        Gtk4LayerShell.set_layer(win, Gtk4LayerShell.Layer.OVERLAY)
        Gtk4LayerShell.set_keyboard_mode(win, Gtk4LayerShell.KeyboardMode.NONE)
        Gtk4LayerShell.set_exclusive_zone(win, 0)
        Gtk4LayerShell.set_anchor(win, Gtk4LayerShell.Edge.TOP, True)
        Gtk4LayerShell.set_anchor(win, Gtk4LayerShell.Edge.LEFT, True)

        # Center horizontally near the top of the primary monitor initially.
        display = Gdk.Display.get_default()
        if display:
            monitors = display.get_monitors()
            if monitors.get_n_items() > 0:
                geom = monitors.get_item(0).get_geometry()
                self.margin_left = max(12, int((geom.width - 248) / 2))
        Gtk4LayerShell.set_margin(win, Gtk4LayerShell.Edge.LEFT, self.margin_left)
        Gtk4LayerShell.set_margin(win, Gtk4LayerShell.Edge.TOP, self.margin_top)

        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
        root.set_halign(Gtk.Align.CENTER)
        root.set_valign(Gtk.Align.START)
        root.set_size_request(248, 140)

        area = Gtk.DrawingArea()
        area.set_content_width(104)
        area.set_content_height(72)
        area.set_draw_func(self._draw)
        self.area = area

        bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=0)
        bar.add_css_class("bar")
        bar.set_halign(Gtk.Align.CENTER)
        bar.set_visible(True)
        self.bar = bar

        mic_btn = Gtk.Button()
        mic_btn.set_tooltip_text("Start mic recording")
        mic_btn.add_css_class("pill-btn")
        mic_stack = Gtk.Stack()
        mic_stack.set_transition_type(Gtk.StackTransitionType.CROSSFADE)
        mic_stack.set_transition_duration(120)
        mic_icon = Gtk.Image.new_from_icon_name("audio-input-microphone-symbolic")
        mic_icon.set_pixel_size(15)
        wave_area = Gtk.DrawingArea()
        wave_area.set_content_width(22)
        wave_area.set_content_height(15)
        wave_area.set_draw_func(self._draw_waveform)
        mic_stack.add_named(mic_icon, "mic")
        mic_stack.add_named(wave_area, "wave")
        mic_stack.set_visible_child_name("mic")
        mic_btn.set_child(mic_stack)
        mic_btn.connect("clicked", self._on_mic_click)
        self.mic_btn = mic_btn
        self.mic_stack = mic_stack
        self.wave_area = wave_area

        send_btn = Gtk.Button()
        send_btn.set_icon_name("document-send-symbolic")
        send_btn.set_tooltip_text("Send audio or text")
        send_btn.add_css_class("pill-btn")
        send_btn.add_css_class("send-btn")
        send_btn.connect("clicked", self._on_send_click)
        self.cancel_btn = send_btn

        type_btn = Gtk.Button()
        type_btn.set_icon_name("input-keyboard-symbolic")
        type_btn.set_tooltip_text("Type command")
        type_btn.add_css_class("pill-btn")
        type_btn.connect("clicked", self._toggle_typing)
        self.type_btn = type_btn

        open_btn = Gtk.Button()
        icon_theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default())
        open_icon_name = (
            "configure-symbolic"
            if icon_theme.has_icon("configure-symbolic")
            else "preferences-other-symbolic"
        )
        open_icon = Gtk.Image.new_from_icon_name(open_icon_name)
        open_icon.set_pixel_size(15)
        open_btn.set_child(open_icon)
        open_btn.set_tooltip_text("Open Doer window")
        open_btn.add_css_class("pill-btn")
        open_btn.connect("clicked", lambda _b: emit({"action": "toggle_main"}))

        bar.append(mic_btn)
        bar.append(type_btn)
        bar.append(open_btn)
        bar.append(send_btn)

        entry = Gtk.Entry()
        entry.add_css_class("cmd-entry")
        entry.set_halign(Gtk.Align.CENTER)
        entry.set_size_request(220, -1)
        entry.set_placeholder_text("Ask Doer…")
        entry.set_visible(False)
        entry.connect("activate", self._on_entry_submit)
        key_ctrl = Gtk.EventControllerKey()
        key_ctrl.connect("key-pressed", self._on_entry_key)
        entry.add_controller(key_ctrl)
        self.entry = entry

        root.append(area)
        root.append(bar)
        root.append(entry)
        win.set_child(root)

        # Hover reveals the compact "Open" button below the bot.
        motion = Gtk.EventControllerMotion()
        motion.connect("enter", self._on_enter)
        motion.connect("leave", self._on_leave)
        win.add_controller(motion)

        # Drag anywhere on the bot to reposition across the screen.
        drag = Gtk.GestureDrag()
        drag.connect("drag-begin", self._on_drag_begin)
        drag.connect("drag-update", self._on_drag_update)
        drag.connect("drag-end", self._on_drag_end)
        area.add_controller(drag)

        # Click to toggle voice recording.
        click = Gtk.GestureClick()
        click.connect("released", self._on_click)
        area.add_controller(click)

        self._drag_moved = False

        win.present()
        self._build_bubble()
        self._build_approval()
        GLib.timeout_add(33, self._tick)  # ~30fps smooth breathing animation
        threading.Thread(target=self._stdin_loop, daemon=True).start()

    def _build_approval(self) -> None:
        aw = Gtk.Window()
        aw.set_decorated(False)
        aw.set_resizable(False)
        aw.set_default_size(270, 84)
        self.approval_win = aw

        Gtk4LayerShell.init_for_window(aw)
        Gtk4LayerShell.set_namespace(aw, "doer-approval")
        Gtk4LayerShell.set_layer(aw, Gtk4LayerShell.Layer.OVERLAY)
        Gtk4LayerShell.set_keyboard_mode(aw, Gtk4LayerShell.KeyboardMode.NONE)
        Gtk4LayerShell.set_exclusive_zone(aw, 0)
        Gtk4LayerShell.set_anchor(aw, Gtk4LayerShell.Edge.TOP, True)
        Gtk4LayerShell.set_anchor(aw, Gtk4LayerShell.Edge.LEFT, True)

        card = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        card.add_css_class("approval-card")
        card.set_size_request(258, -1)

        title = Gtk.Label(label="Approve action?")
        title.add_css_class("approval-title")
        title.set_xalign(0.0)
        title.set_wrap(True)
        title.set_max_width_chars(32)
        self.approval_title = title

        detail = Gtk.Label(label="")
        detail.add_css_class("approval-detail")
        detail.set_xalign(0.0)
        detail.set_wrap(True)
        detail.set_max_width_chars(34)
        self.approval_detail = detail

        actions = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        actions.set_halign(Gtk.Align.END)

        deny_btn = Gtk.Button(label="Deny")
        deny_btn.add_css_class("approval-btn")
        deny_btn.add_css_class("approval-deny")
        deny_btn.connect("clicked", lambda _b: self._respond_approval(False))

        approve_btn = Gtk.Button(label="Approve")
        approve_btn.add_css_class("approval-btn")
        approve_btn.add_css_class("approval-approve")
        approve_btn.connect("clicked", lambda _b: self._respond_approval(True))

        actions.append(deny_btn)
        actions.append(approve_btn)

        card.append(title)
        card.append(detail)
        card.append(actions)
        aw.set_child(card)
        aw.set_visible(False)

    def _position_approval(self) -> None:
        if not self.approval_win:
            return
        display = Gdk.Display.get_default()
        mon_w = 1920
        if display:
            monitors = display.get_monitors()
            if monitors.get_n_items() > 0:
                mon_w = monitors.get_item(0).get_geometry().width
        card_w = 270
        bot_w = 248
        bx = int(self.margin_left + (bot_w - card_w) / 2)
        bx = max(8, min(mon_w - card_w - 8, bx))
        # Position cleanly below the 4-icon bar (and below the input box if open).
        by = int(self.margin_top + (146 if self.typing else 108))
        Gtk4LayerShell.set_margin(self.approval_win, Gtk4LayerShell.Edge.LEFT, bx)
        Gtk4LayerShell.set_margin(self.approval_win, Gtk4LayerShell.Edge.TOP, by)

    def _show_approval(self, req_id: int, title: str, detail: str) -> None:
        if not self.approval_win or not self.approval_title or not self.approval_detail:
            return
        self.approval_id = req_id
        self.approval_title.set_text(title.strip() or "Approve action?")
        clean_detail = detail.strip()
        if len(clean_detail) > 200:
            clean_detail = clean_detail[:197].rstrip() + "…"
        self.approval_detail.set_text(clean_detail)
        self.approval_detail.set_visible(bool(clean_detail))
        self._position_approval()
        self.approval_win.set_visible(True)

    def _hide_approval(self, req_id: int | None = None) -> None:
        if req_id is not None and self.approval_id is not None and req_id != self.approval_id:
            return
        self.approval_id = None
        if self.approval_win:
            self.approval_win.set_visible(False)

    def _respond_approval(self, approved: bool) -> None:
        req_id = self.approval_id
        self._hide_approval()
        if req_id is not None:
            emit({"action": "approval_response", "id": req_id, "approved": approved})

    def _build_bubble(self) -> None:
        bw = Gtk.Window()
        bw.set_decorated(False)
        bw.set_resizable(False)
        bw.set_default_size(260, 36)
        self.bubble_win = bw

        Gtk4LayerShell.init_for_window(bw)
        Gtk4LayerShell.set_namespace(bw, "doer-bubble")
        Gtk4LayerShell.set_layer(bw, Gtk4LayerShell.Layer.OVERLAY)
        Gtk4LayerShell.set_keyboard_mode(bw, Gtk4LayerShell.KeyboardMode.NONE)
        Gtk4LayerShell.set_exclusive_zone(bw, 0)
        Gtk4LayerShell.set_anchor(bw, Gtk4LayerShell.Edge.TOP, True)
        Gtk4LayerShell.set_anchor(bw, Gtk4LayerShell.Edge.LEFT, True)

        box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        box.add_css_class("bubble")
        box.set_valign(Gtk.Align.START)
        box.set_size_request(120, -1)
        self.bubble_box = box

        lbl = Gtk.Label(label="")
        lbl.add_css_class("bubble-label")
        lbl.set_wrap(True)
        lbl.set_xalign(0.0)
        lbl.set_max_width_chars(34)
        lbl.set_hexpand(True)
        lbl.set_selectable(False)
        # Click text to open full Doer window.
        lbl_click = Gtk.GestureClick()
        lbl_click.connect("released", lambda *_a: emit({"action": "toggle_main"}))
        lbl.add_controller(lbl_click)
        self.bubble_label = lbl

        close_btn = Gtk.Button(label="×")
        close_btn.add_css_class("bubble-close")
        close_btn.set_valign(Gtk.Align.START)
        close_btn.set_tooltip_text("Dismiss")
        close_btn.connect("clicked", lambda _b: self._hide_bubble())

        box.append(lbl)
        box.append(close_btn)
        bw.set_child(box)
        bw.set_visible(False)

    def _position_bubble(self) -> None:
        if not self.bubble_win:
            return
        display = Gdk.Display.get_default()
        mon_w = 1920
        if display:
            monitors = display.get_monitors()
            if monitors.get_n_items() > 0:
                mon_w = monitors.get_item(0).get_geometry().width
        bubble_w = 272
        bot_w = 248
        gap = 8
        # Default to right side of the pill; flip left automatically near the right edge.
        right_x = self.margin_left + bot_w + gap - 54
        if right_x + bubble_w <= mon_w - 10:
            bx = max(8, right_x)
        else:
            bx = max(8, self.margin_left - bubble_w + 54 - gap)
        by = max(8, self.margin_top + 12)
        Gtk4LayerShell.set_margin(self.bubble_win, Gtk4LayerShell.Edge.LEFT, int(bx))
        Gtk4LayerShell.set_margin(self.bubble_win, Gtk4LayerShell.Edge.TOP, int(by))

    def _sync_bubble_style(self) -> None:
        if not self.bubble_box:
            return
        for cls in ("state-listening", "state-busy", "state-done", "state-error"):
            self.bubble_box.remove_css_class(cls)
        if self.mode == "listening":
            self.bubble_box.add_css_class("state-listening")
        elif self.mode in ("transcribing", "running", "approval"):
            self.bubble_box.add_css_class("state-busy")
        elif self.mode == "done":
            self.bubble_box.add_css_class("state-done")
        elif self.mode == "error":
            self.bubble_box.add_css_class("state-error")

    def _show_bubble(self, text: str, auto_hide_ms: int = 0) -> None:
        if not self.bubble_win or not self.bubble_label:
            return
        if self.bubble_hide_source is not None:
            GLib.source_remove(self.bubble_hide_source)
            self.bubble_hide_source = None
        clean = text.strip()
        if not clean:
            if auto_hide_ms > 0 and self.bubble_win.get_visible():
                self.bubble_hide_source = GLib.timeout_add(auto_hide_ms, self._hide_bubble_timer)
            else:
                self.bubble_win.set_visible(False)
            return
        if len(clean) > 280:
            clean = clean[:277].rstrip() + "…"
        self.bubble_label.set_text(clean)
        self._sync_bubble_style()
        self._position_bubble()
        self.bubble_win.set_visible(True)
        if auto_hide_ms > 0:
            self.bubble_hide_source = GLib.timeout_add(auto_hide_ms, self._hide_bubble_timer)

    def _hide_bubble_timer(self) -> bool:
        self.bubble_hide_source = None
        if self.bubble_win:
            self.bubble_win.set_visible(False)
        return False

    def _hide_bubble(self) -> None:
        if self.bubble_hide_source is not None:
            GLib.source_remove(self.bubble_hide_source)
            self.bubble_hide_source = None
        if self.bubble_win:
            self.bubble_win.set_visible(False)

    def _on_mic_click(self, *_args) -> None:
        if self.mode == "listening":
            # Clicking Mic while open mutes & cancels the buffer (does NOT send).
            self.mode = "idle"
            emit({"action": "cancel_voice"})
        else:
            self.mode = "listening"
            emit({"action": "toggle_voice"})
        self._sync_bar()

    def _on_send_click(self, *_args) -> None:
        text = self.entry.get_text().strip() if self.entry else ""
        if self.mode == "listening":
            # Always send mic audio FIRST, with any typed/pasted text attached below it.
            self.mode = "transcribing"
            payload = {"action": "submit_voice"}
            if text:
                payload["text"] = text
            emit(payload)
            if self.typing:
                self._close_typing()
            self._sync_bar()
            return
        if text:
            self.mode = "running"
            emit({"action": "run_text", "text": text})
            if self.typing:
                self._close_typing()
            self._sync_bar()

    def _sync_bar(self) -> None:
        if not self.bar or not self.mic_btn:
            return
        m = self.mode
        recording = m == "listening"
        busy = m in ("transcribing", "running", "approval")
        self.bar.set_visible(True)

        for cls in ("state-listening", "state-busy", "state-done", "state-error"):
            self.bar.remove_css_class(cls)
        if recording:
            self.bar.add_css_class("state-listening")
        elif busy:
            self.bar.add_css_class("state-busy")
        elif m == "done":
            self.bar.add_css_class("state-done")
        elif m == "error":
            self.bar.add_css_class("state-error")

        if recording:
            self.mic_btn.add_css_class("mic-active")
            self.mic_btn.set_tooltip_text("Cancel recording (do not send)")
            if self.mic_stack:
                self.mic_stack.set_visible_child_name("wave")
        else:
            self.mic_btn.remove_css_class("mic-active")
            self.mic_btn.set_tooltip_text("Start mic recording")
            if self.mic_stack:
                self.mic_stack.set_visible_child_name("mic")
            self.audio_level = 0.0

        if self.cancel_btn:
            if busy:
                self.cancel_btn.add_css_class("send-busy")
                self.cancel_btn.set_tooltip_text("Processing...")
            else:
                self.cancel_btn.remove_css_class("send-busy")
                self.cancel_btn.set_tooltip_text(
                    "Send mic audio + text" if recording else "Send audio or text"
                )

        if self.entry:
            for cls in ("state-listening", "state-busy", "state-error"):
                self.entry.remove_css_class(cls)
            if recording:
                self.entry.add_css_class("state-listening")
                self.entry.set_placeholder_text("Optional text below voice…")
            elif busy:
                self.entry.add_css_class("state-busy")
                self.entry.set_placeholder_text("Processing…")
            elif m == "error":
                self.entry.add_css_class("state-error")
                self.entry.set_placeholder_text("Ask Doer…")
            else:
                self.entry.set_placeholder_text("Ask Doer…")
        self._sync_bubble_style()

    def _toggle_typing(self, *_args) -> None:
        self.typing = not self.typing
        if self.entry:
            self.entry.set_visible(self.typing)
        if self.win:
            Gtk4LayerShell.set_keyboard_mode(
                self.win,
                Gtk4LayerShell.KeyboardMode.ON_DEMAND if self.typing else Gtk4LayerShell.KeyboardMode.NONE,
            )
        if self.typing and self.entry:
            self.entry.grab_focus()
        self._sync_bar()
        if self.approval_win and self.approval_win.get_visible():
            self._position_approval()

    def _close_typing(self) -> None:
        if not self.typing:
            return
        self.typing = False
        if self.entry:
            self.entry.set_visible(False)
            self.entry.set_text("")
        if self.win:
            Gtk4LayerShell.set_keyboard_mode(self.win, Gtk4LayerShell.KeyboardMode.NONE)
        self._sync_bar()
        if self.approval_win and self.approval_win.get_visible():
            self._position_approval()

    def _on_entry_submit(self, _entry: Gtk.Entry) -> None:
        self._on_send_click()

    def _on_entry_key(self, _ctrl, keyval: int, _keycode: int, _state) -> bool:
        if keyval == Gdk.KEY_Escape:
            self._close_typing()
            return True
        return False

    def _on_enter(self, *_args) -> None:
        self.hovered = True
        self._sync_bar()

    def _on_leave(self, *_args) -> None:
        self.hovered = False
        self._sync_bar()

    def _on_drag_begin(self, _g, _x: float, _y: float) -> None:
        self.drag_start_x = self.margin_left
        self.drag_start_y = self.margin_top
        self._drag_moved = False

    def _on_drag_update(self, _g, dx: float, dy: float) -> None:
        if abs(dx) > 3 or abs(dy) > 3:
            self._drag_moved = True
        if not self.win:
            return
        nx = max(0, int(self.margin_left + dx))
        ny = max(0, int(self.margin_top + dy))
        self.margin_left = nx
        self.margin_top = ny
        Gtk4LayerShell.set_margin(self.win, Gtk4LayerShell.Edge.LEFT, nx)
        Gtk4LayerShell.set_margin(self.win, Gtk4LayerShell.Edge.TOP, ny)
        if self.bubble_win and self.bubble_win.get_visible():
            self._position_bubble()
        if self.approval_win and self.approval_win.get_visible():
            self._position_approval()

    def _on_drag_end(self, _g, _dx: float, _dy: float) -> None:
        if self._drag_moved:
            emit({"action": "position", "x": self.margin_left, "y": self.margin_top})

    def _on_click(self, _g, _n_press: int, _x: float, _y: float) -> None:
        if not self._drag_moved:
            self._on_mic_click()

    def _stdin_loop(self) -> None:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except Exception:
                continue
            GLib.idle_add(self._handle_msg, msg)
        # Electron closed stdin (quit or crash) — exit cleanly so the bot never orphans.
        GLib.idle_add(self.quit)

    def _handle_msg(self, msg: dict) -> bool:
        mtype = msg.get("type")
        if mtype == "state":
            self.mode = str(msg.get("mode") or "idle")
            self._sync_bar()
        elif mtype == "level":
            try:
                lvl = float(msg.get("level", 0.0))
                self.audio_level = max(0.0, min(1.0, lvl))
            except Exception:
                pass
        elif mtype == "text":
            txt = str(msg.get("text") or "")
            try:
                auto_hide = int(msg.get("autoHideMs") or 0)
            except Exception:
                auto_hide = 0
            self._show_bubble(txt, auto_hide)
        elif mtype == "approval":
            try:
                req_id = int(msg.get("id"))
            except Exception:
                req_id = 0
            self._show_approval(
                req_id,
                str(msg.get("title") or "Approve action?"),
                str(msg.get("detail") or ""),
            )
        elif mtype == "approval_clear":
            req_id = msg.get("id")
            self._hide_approval(int(req_id) if req_id is not None else None)
        elif mtype == "quit":
            self.quit()
        elif mtype == "position" and self.win:
            x = int(msg.get("x", self.margin_left))
            y = int(msg.get("y", self.margin_top))
            self.margin_left = max(0, x)
            self.margin_top = max(0, y)
            Gtk4LayerShell.set_margin(self.win, Gtk4LayerShell.Edge.LEFT, self.margin_left)
            Gtk4LayerShell.set_margin(self.win, Gtk4LayerShell.Edge.TOP, self.margin_top)
            if self.bubble_win and self.bubble_win.get_visible():
                self._position_bubble()
        return False

    def _tick(self) -> bool:
        # Exit immediately if the parent Electron process is gone (e.g. Ctrl+C / SIGKILL).
        if os.getppid() != self.parent_pid:
            self.quit()
            return False
        m = self.mode
        if m == "done":
            self.t += 0.22
            pulse = (math.sin(self.t) * 0.5 + 0.5) * 6.0 + 3.0
        elif m == "listening":
            self.t += 0.10
            pulse = (math.sin(self.t) * 0.5 + 0.5) * 3.5 + 1.5
        elif m in ("transcribing", "running", "approval"):
            self.t += 0.14
            pulse = (math.sin(self.t) * 0.5 + 0.5) * 2.5 + 1.0
        else:
            self.t += 0.04
            pulse = 0.0

        self.d_stretch += (pulse - self.d_stretch) * 0.14
        if self.area:
            self.area.queue_draw()
        if self.mode == "listening" and self.wave_area:
            self.wave_area.queue_draw()
        return True

    def _draw_waveform(self, _area, cr, width: int, height: int) -> None:
        cr.save()
        cr.set_operator(0)
        cr.paint()
        cr.restore()

        # 5 organic rounded bars reacting to real mic level + gentle ambient wave.
        bar_w = 2.4
        gap = 2.1
        n = 5
        total_w = n * bar_w + (n - 1) * gap
        start_x = (width - total_w) / 2.0
        mid_y = height / 2.0
        base_weights = (0.55, 0.90, 1.0, 0.85, 0.50)
        lvl = self.audio_level
        cr.set_source_rgba(0.973, 0.922, 0.894, 0.98)  # warm #f8ebe4 cream-peach
        for i in range(n):
            phase = self.t * 3.1 + i * 0.85
            wave = (math.sin(phase) * 0.5 + 0.5)
            amp = max(0.22, min(1.0, (0.28 + wave * 0.42 + lvl * 0.95) * base_weights[i]))
            bh = max(3.2, (height - 2.0) * amp)
            x = start_x + i * (bar_w + gap)
            y = mid_y - bh / 2.0
            self._draw_rounded_rect(cr, x, y, bar_w, bh, bar_w / 2.0)
            cr.fill()

    def _draw_outer_d(self, cr, s: float) -> None:
        top = 12.0 - s
        top_in = 27.0 - s
        bot = 124.0 + s
        bot_in = 109.0 + s
        cr.new_path()
        cr.move_to(12, top)
        cr.line_to(102, top)
        cr.curve_to(135, top, 158, 35 - s * 0.6, 158, 68)
        cr.curve_to(158, 101 + s * 0.6, 135, bot, 102, bot)
        cr.line_to(12, bot)
        cr.line_to(22, bot_in)
        cr.line_to(102, bot_in)
        cr.curve_to(126, bot_in, 143, 92 + s * 0.6, 143, 68)
        cr.curve_to(143, 44 - s * 0.6, 126, top_in, 102, top_in)
        cr.line_to(12, top_in)
        cr.close_path()

    def _draw_inner_d(self, cr, s: float) -> None:
        # Upper arc of the inner D with a mathematically uniform 7px gap from the outer D
        # and a clean straight vertical inner-right edge dropping to (121, 96.9).
        cr.new_path()
        cr.move_to(12, 34 - s)
        cr.line_to(102, 34 - s)
        cr.curve_to(123, 34 - s, 136, 48 - s * 0.5, 136, 68)
        cr.curve_to(136, 81.2 + s * 0.45, 130, 92.2 + s * 0.65, 121, 96.9 + s * 0.75)
        cr.line_to(121, 68)
        cr.curve_to(121, 56 - s * 0.5, 114, 49 - s, 102, 49 - s)
        cr.line_to(12, 49 - s)
        cr.close_path()

    def _draw_mouth(self, cr, s: float) -> None:
        # Sharp angled trapezoid mouth (matching Doer logo's diagonal cuts) centered under the eyes.
        m = self.mode
        cx = 73.5
        if m == "done":
            # Speaking: squeeze closed <-> open
            talk = math.sin(self.t * 2.0) * 0.5 + 0.5
            top_w = 50.0 + talk * 10.0
            bot_w = 34.0 + talk * 8.0
            h = 4.0 + talk * 11.0
        elif m == "listening":
            # Listening: gentle soft squeeze
            pulse = math.sin(self.t * 1.2) * 0.5 + 0.5
            top_w = 50.0 + pulse * 6.0
            bot_w = 36.0 + pulse * 4.0
            h = 6.0 + pulse * 4.5
        elif m in ("transcribing", "running", "approval"):
            # Thinking: subtle sideways shift + compact height
            top_w = 40.0 + math.sin(self.t * 1.4) * 4.0
            bot_w = 28.0 + math.sin(self.t * 1.4) * 3.0
            h = 6.5
            cx = 73.5 + math.sin(self.t * 1.1) * 4.5
        else:
            # Idle: crisp calm trapezoid aligned with the Doer logo
            top_w = 54.0
            bot_w = 38.0
            h = 9.5
        cy = 94.0 + s * 0.55
        y_top = cy - h / 2.0
        y_bot = cy + h / 2.0
        cr.new_path()
        cr.move_to(cx - top_w / 2.0, y_top)
        cr.line_to(cx + top_w / 2.0, y_top)
        cr.line_to(cx + bot_w / 2.0, y_bot)
        cr.line_to(cx - bot_w / 2.0, y_bot)
        cr.close_path()

    def _draw_rounded_rect(self, cr, x: float, y: float, w: float, h: float, r: float) -> None:
        cr.new_path()
        cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
        cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
        cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
        cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
        cr.close_path()

    def _draw(self, _area, cr, width: int, height: int) -> None:
        # Clear transparently
        cr.save()
        cr.set_operator(0)  # CAIRO_OPERATOR_CLEAR
        cr.paint()
        cr.restore()

        scale = min(width / 172.0, height / 136.0) * 0.92
        ox = (width - 172.0 * scale) / 2.0
        oy = (height - 136.0 * scale) / 2.0

        cr.save()
        cr.translate(ox, oy)
        cr.scale(scale, scale)

        r, g, b = STATE_COLORS.get(self.mode, STATE_COLORS["idle"])
        s = self.d_stretch

        # Soft halo when active
        if self.mode != "idle":
            self._draw_outer_d(cr, s + 1.8)
            cr.set_source_rgba(r, g, b, 0.28)
            cr.fill()

        # Outer breathing Doer D ribbon (live state indicator)
        self._draw_outer_d(cr, s)
        cr.set_source_rgba(r, g, b, 1.0)
        cr.fill()

        # Inner Doer D ribbon (upper arc) + detached animated mouth bar
        self._draw_inner_d(cr, s * 0.45)
        cr.set_source_rgba(0.980, 0.969, 0.949, 0.9)
        cr.fill()

        self._draw_mouth(cr, s * 0.45)
        if self.mode == "idle":
            cr.set_source_rgba(0.980, 0.969, 0.949, 0.92)
        else:
            cr.set_source_rgba(r, g, b, 0.95)
        cr.fill()

        # Blinking eyes with specular highlights
        blink_phase = self.t % 7.2
        eye_sy = 0.14 if 6.7 < blink_phase < 7.05 else 1.0
        for ex in (46.0, 86.0):
            cr.save()
            cx = ex + 7.5
            cy = 68.0
            cr.translate(cx, cy)
            cr.scale(1.0, eye_sy)
            cr.translate(-cx, -cy)
            self._draw_rounded_rect(cr, ex, 55.0, 15.0, 26.0, 7.5)
            cr.set_source_rgba(1.0, 0.992, 0.976, 1.0)  # warm ivory #fffdf9
            cr.fill()
            # Primary highlight dot
            cr.arc(ex + 5.0, 61.5, 2.3, 0, math.tau)
            cr.set_source_rgba(1.0, 1.0, 1.0, 0.95)
            cr.fill()
            # Secondary tiny dot
            cr.arc(ex + 9.5, 66.0, 1.1, 0, math.tau)
            cr.set_source_rgba(0.973, 0.922, 0.894, 0.82)  # soft #f8ebe4 tint
            cr.fill()
            cr.restore()

        cr.restore()


if __name__ == "__main__":
    app = DoerPillApp()
    raise SystemExit(app.run(None))
