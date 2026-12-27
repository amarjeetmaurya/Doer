"""Persistent JSON-over-stdio AT-SPI2 worker for Linux / KDE Plasma (Wayland).

Reads one JSON request per line from stdin, writes one JSON response per line to stdout.
Uses system PyGObject + libatspi (AT-SPI 2.0) via worker/.venv (--system-site-packages).

Methods:
  - ping()
  - list_windows()
  - get_tree(app_name?: str, max_elements?: int)
  - invoke(element_id: int)
  - set_text(element_id: int, text: str)
  - get_focused()
"""

from __future__ import annotations

import json
import re
import sys
import traceback
from typing import Any

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

# Actionable roles worth exposing to the LLM (keeps trees compact and cheap).
ACTIONABLE_ROLES = {
    "push button",
    "toggle button",
    "menu item",
    "check menu item",
    "radio menu item",
    "menu",
    "menu bar",
    "entry",
    "text",
    "password text",
    "combo box",
    "check box",
    "radio button",
    "page tab",
    "list item",
    "tree item",
    "link",
    "slider",
    "spin button",
    "table cell",
    "tool bar",
    "document web",
    "document text",
}

TEXT_ROLES = {
    "label",
    "heading",
    "status bar",
    "title bar",
}

DEFAULT_MAX_ELEMENTS = 150
MAX_DEPTH = 14

# Redact emails, URLs, long numbers/tokens, and credential hints before sending UI labels to an LLM
# (pattern borrowed from jiwa-main/app/controls/linux.js).
PRIVATE_RE = re.compile(
    r"@|://|www\.|(?:\d[ -]?){6}|[\w+=/-]{24}|\b(?:sk-|gh[pousr]_|xox[baprs]-)|"
    r"\b(?:bearer|otp|password|passcode|secret|token|api[ _-]?key|verification code)\b",
    re.I,
)

SELF_NAMES = {"doer", "electron"}


def _is_self(name: str) -> bool:
    low = name.lower().strip()
    return any(s in low for s in SELF_NAMES)


def _redact(text: str) -> str:
    if not text:
        return ""
    return "[redacted]" if PRIVATE_RE.search(text) else text


class AtspiWorker:
    def __init__(self) -> None:
        self._elements: dict[int, Atspi.Accessible] = {}

    def _safe_str(self, fn, default: str = "") -> str:
        try:
            val = fn()
            return str(val).strip() if val is not None else default
        except Exception:
            return default

    def _safe_int(self, fn, default: int = 0) -> int:
        try:
            val = fn()
            return int(val) if val is not None else default
        except Exception:
            return default

    def _desktop_apps(self) -> list[Atspi.Accessible]:
        desktop = Atspi.get_desktop(0)
        count = self._safe_int(desktop.get_child_count)
        apps: list[Atspi.Accessible] = []
        for i in range(count):
            try:
                child = desktop.get_child_at_index(i)
                if child is not None:
                    apps.append(child)
            except Exception:
                continue
        return apps

    def _find_app(self, app_name: str | None) -> Atspi.Accessible | None:
        apps = self._desktop_apps()
        if not apps:
            return None
        if app_name:
            needle = app_name.lower().strip()
            for app in apps:
                name = self._safe_str(app.get_name).lower()
                if name == needle or needle in name:
                    return app
            # Also check top-level window titles inside each app.
            for app in apps:
                for i in range(self._safe_int(app.get_child_count)):
                    try:
                        win = app.get_child_at_index(i)
                        if win and needle in self._safe_str(win.get_name).lower():
                            return win
                    except Exception:
                        continue
            return None

        # No target specified: pick the focused window's app, else the first app with children.
        focused = self._find_focused(apps)
        if focused is not None:
            return focused
        for app in apps:
            if self._safe_int(app.get_child_count) > 0:
                return app
        return apps[0]

    def _find_focused(self, apps: list[Atspi.Accessible]) -> Atspi.Accessible | None:
        for app in apps:
            if _is_self(self._safe_str(app.get_name)):
                continue
            for i in range(self._safe_int(app.get_child_count)):
                try:
                    win = app.get_child_at_index(i)
                    if win is None:
                        continue
                    if _is_self(self._safe_str(win.get_name)):
                        continue
                    state_set = win.get_state_set()
                    if state_set and state_set.contains(Atspi.StateType.ACTIVE):
                        return win
                except Exception:
                    continue
        return None

    def _is_showing(self, node: Atspi.Accessible) -> bool:
        try:
            state_set = node.get_state_set()
            if state_set is None:
                return True
            if state_set.contains(Atspi.StateType.DEFUNCT):
                return False
            return True
        except Exception:
            return False

    def _describe_node(self, node: Atspi.Accessible, role: str) -> str:
        name = _redact(self._safe_str(node.get_name)[:80])
        parts = [role]
        if name:
            parts.append(f'"{name}"')

        # Extra context for text inputs & states.
        if role in {"text", "entry"}:
            try:
                text_iface = node.get_text_iface()
                if text_iface is not None:
                    n_chars = min(self._safe_int(text_iface.get_character_count), 60)
                    if n_chars > 0:
                        val = _redact(self._safe_str(lambda: text_iface.get_text(0, n_chars)))
                        if val:
                            parts.append(f'value="{val}"')
            except Exception:
                pass

        try:
            state_set = node.get_state_set()
            if state_set is not None:
                if state_set.contains(Atspi.StateType.CHECKED):
                    parts.append("checked")
                if state_set.contains(Atspi.StateType.SELECTED):
                    parts.append("selected")
                if state_set.contains(Atspi.StateType.FOCUSED):
                    parts.append("focused")
                if state_set.contains(Atspi.StateType.EXPANDED):
                    parts.append("expanded")
        except Exception:
            pass

        return " ".join(parts)

    def handle_list_windows(self) -> dict[str, Any]:
        windows: list[dict[str, Any]] = []
        for app in self._desktop_apps():
            app_name = self._safe_str(app.get_name)
            child_count = self._safe_int(app.get_child_count)
            win_titles: list[str] = []
            for i in range(min(child_count, 20)):
                try:
                    child = app.get_child_at_index(i)
                    if child is not None:
                        title = self._safe_str(child.get_name)
                        if title:
                            win_titles.append(title[:100])
                except Exception:
                    continue
            windows.append(
                {
                    "app": app_name,
                    "children": child_count,
                    "windows": win_titles,
                }
            )
        return {"apps": windows}

    def handle_get_tree(
        self, app_name: str | None = None, max_elements: int = DEFAULT_MAX_ELEMENTS
    ) -> dict[str, Any]:
        target = self._find_app(app_name)
        if target is None:
            return {"window": "", "elements": [], "note": "No matching accessible app/window found."}

        limit = max(10, min(int(max_elements), 300))
        self._elements.clear()
        lines: list[str] = []
        next_id = 1

        def walk(node: Atspi.Accessible, depth: int) -> None:
            nonlocal next_id
            if next_id > limit or depth > MAX_DEPTH:
                return
            if not self._is_showing(node):
                return

            role = self._safe_str(node.get_role_name).lower()
            name = self._safe_str(node.get_name)

            if role in ACTIONABLE_ROLES:
                # Never expose password text contents.
                if role == "password text":
                    lines.append(f"[{next_id}] password text (hidden)")
                else:
                    lines.append(f"[{next_id}] {self._describe_node(node, role)}")
                self._elements[next_id] = node
                next_id += 1
            elif role in TEXT_ROLES and name:
                lines.append(f"  {role}: {_redact(name[:80])}")

            child_count = self._safe_int(node.get_child_count)
            for i in range(min(child_count, 200)):
                if next_id > limit:
                    break
                try:
                    child = node.get_child_at_index(i)
                    if child is not None:
                        walk(child, depth + 1)
                except Exception:
                    continue

        walk(target, 0)
        return {
            "window": self._safe_str(target.get_name),
            "count": len(self._elements),
            "elements": lines,
        }

    def handle_invoke(self, element_id: int) -> dict[str, Any]:
        node = self._elements.get(int(element_id))
        if node is None:
            raise ValueError(f"Unknown element_id [{element_id}]. Call get_tree first.")

        action_iface = node.get_action_iface()
        if action_iface is None or self._safe_int(action_iface.get_n_actions) <= 0:
            raise RuntimeError(f"Element [{element_id}] exposes no invokable AT-SPI2 actions.")

        action_name = self._safe_str(lambda: action_iface.get_action_name(0), "default")
        ok = bool(action_iface.do_action(0))
        return {
            "invoked": ok,
            "element_id": int(element_id),
            "action": action_name,
            "name": _redact(self._safe_str(node.get_name)),
        }

    def handle_set_text(self, element_id: int, text: str) -> dict[str, Any]:
        node = self._elements.get(int(element_id))
        if node is None:
            raise ValueError(f"Unknown element_id [{element_id}]. Call get_tree first.")

        role = self._safe_str(node.get_role_name).lower()
        if role == "password text":
            raise PermissionError("Refusing to type into a password field.")

        editable = node.get_editable_text_iface()
        if editable is None:
            raise RuntimeError(f"Element [{element_id}] is not editable via AT-SPI2.")

        ok = bool(editable.set_text_contents(str(text)))
        return {
            "updated": ok,
            "element_id": int(element_id),
            "name": _redact(self._safe_str(node.get_name)),
        }

    def handle_get_focused(self) -> dict[str, Any]:
        apps = self._desktop_apps()
        active = self._find_focused(apps)
        if active is None:
            return {"window": "", "focused": None}
        return {
            "window": self._safe_str(active.get_name),
            "focused": self._describe_node(active, self._safe_str(active.get_role_name).lower()),
        }

    def dispatch(self, method: str, params: dict[str, Any]) -> Any:
        if method == "ping":
            return {"pong": True}
        if method == "list_windows":
            return self.handle_list_windows()
        if method == "get_tree":
            return self.handle_get_tree(
                app_name=params.get("app_name"),
                max_elements=params.get("max_elements", DEFAULT_MAX_ELEMENTS),
            )
        if method == "invoke":
            return self.handle_invoke(params["element_id"])
        if method == "set_text":
            return self.handle_set_text(params["element_id"], params["text"])
        if method == "get_focused":
            return self.handle_get_focused()
        raise ValueError(f"Unknown method: {method}")


def main() -> None:
    worker = AtspiWorker()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id: Any = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            method = str(req.get("method", ""))
            params = req.get("params") or {}
            result = worker.dispatch(method, params)
            resp = {"id": req_id, "ok": True, "result": result}
        except Exception as exc:
            resp = {
                "id": req_id,
                "ok": False,
                "error": f"{type(exc).__name__}: {exc}",
                "trace": traceback.format_exc(limit=3),
            }
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
