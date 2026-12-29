// Doer Bridge: connects this Brave/Chrome window to the local Doer desktop agent
// on 127.0.0.1:47822 only. Uses chrome.debugger for real DOM reads & trusted input, and
// auto-detaches 5 seconds after going idle so the debugging banner disappears automatically.

const PORT = 47822;
const IDLE_DETACH_MS = 5000;

let ws = null;
let lastUse = 0;
const attached = new Set();

function connect() {
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${PORT}/doer`);
  } catch {
    ws = null;
    return;
  }

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'hello', version: chrome.runtime.getManifest().version }));
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  };

  ws.onmessage = async (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === 'pong') return;

    let reply;
    try {
      reply = { id: msg.id, ok: true, result: await handle(msg) };
    } catch (e) {
      reply = { id: msg.id, ok: false, error: String((e && e.message) || e) };
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(reply));
    }
  };

  ws.onclose = () => {
    ws = null;
    chrome.action.setBadgeText({ text: '' });
  };

  ws.onerror = () => {};
}

setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
  else connect();
}, 4000);

chrome.alarms.create('doer-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();

setInterval(async () => {
  if (attached.size && Date.now() - lastUse > IDLE_DETACH_MS) {
    for (const tabId of [...attached]) {
      attached.delete(tabId);
      try {
        await chrome.debugger.detach({ tabId });
      } catch {}
    }
  }
}, 1000);

chrome.debugger.onDetach.addListener((src) => attached.delete(src.tabId));
chrome.tabs.onRemoved.addListener((tabId) => attached.delete(tabId));

// Prevent JS dialogs from freezing automation; cancel confirm/prompt for safety.
chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method !== 'Page.javascriptDialogOpening') return;
  const accept = params.type === 'beforeunload' || params.type === 'alert';
  chrome.debugger
    .sendCommand({ tabId: source.tabId }, 'Page.handleJavaScriptDialog', { accept })
    .catch(() => {});
});

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error('No active browser tab found.');
  return tab;
}

async function attach(tabId) {
  if (attached.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, '1.3');
  attached.add(tabId);
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable');
  } catch {}
}

async function cdp(tabId, method, params = {}) {
  lastUse = Date.now();
  await attach(tabId);
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (msg.includes('Debugger is not attached') || msg.includes('not attached')) {
      attached.delete(tabId);
      await attach(tabId);
      return await chrome.debugger.sendCommand({ tabId }, method, params);
    }
    throw err;
  }
}

async function waitForTabLoad(tabId, timeoutMs = 15000) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === 'complete') return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdate);
      resolve();
    }, timeoutMs);
    function onUpdate(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdate);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdate);
  });
}

async function evalInTab(tabId, expression) {
  const res = await cdp(tabId, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.text || 'Script evaluation failed.');
  }
  return res.result ? res.result.value : undefined;
}

async function showGhostCursor(tabId, x, y, opts = {}) {
  const pulse = Boolean(opts.pulse);
  const dragging = Boolean(opts.dragging);
  const immediate = Boolean(opts.immediate);
  const expr = `(() => {
    try {
      const id = '__doer_ghost_cursor__';
      let root = document.getElementById(id);
      if (!root) {
        root = document.createElement('div');
        root.id = id;
        root.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;opacity:0;will-change:transform,opacity;transform:translate3d(-100px,-100px,0);';
        root.innerHTML =
          '<div id="__doer_cursor_ring__" style="position:absolute;left:-10px;top:-10px;width:20px;height:20px;border-radius:999px;border:2px solid rgba(224,118,69,0.85);background:rgba(224,118,69,0.16);opacity:0;transform:scale(0.35);transition:transform 260ms cubic-bezier(0.22,1,0.36,1),opacity 260ms ease;"></div>' +
          '<svg width="20" height="22" viewBox="0 0 20 22" style="display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.42));">' +
            '<path d="M2 1.5L17.5 10.2L10.3 11.7L7.6 19.2L2 1.5Z" fill="#e07645" stroke="#faf7f2" stroke-width="1.6" stroke-linejoin="round"/>' +
          '</svg>' +
          '<div style="position:absolute;left:16px;top:14px;background:#1a1715;color:#faf7f2;border:1px solid rgba(250,247,242,0.22);border-radius:999px;padding:1px 7px;font:600 10px/1.35 system-ui,-apple-system,sans-serif;letter-spacing:0.01em;box-shadow:0 3px 10px rgba(0,0,0,0.35);white-space:nowrap;">Doer</div>';
        (document.documentElement || document.body).appendChild(root);
      }
      root.style.transition = ${immediate ? "'opacity 160ms ease'" : "'transform 140ms cubic-bezier(0.22,1,0.36,1),opacity 180ms ease'"};
      root.style.opacity = '1';
      root.style.transform = 'translate3d(' + (${Number(x)} - 2) + 'px,' + (${Number(y)} - 2) + 'px,0)';
      const ring = root.querySelector('#__doer_cursor_ring__');
      if (ring) {
        if (${dragging ? 'true' : 'false'}) {
          ring.style.opacity = '0.9';
          ring.style.transform = 'scale(0.85)';
        } else if (${pulse ? 'true' : 'false'}) {
          ring.style.transition = 'none';
          ring.style.opacity = '0.95';
          ring.style.transform = 'scale(0.35)';
          void ring.offsetWidth;
          ring.style.transition = 'transform 280ms cubic-bezier(0.22,1,0.36,1),opacity 280ms ease';
          ring.style.opacity = '0';
          ring.style.transform = 'scale(1.65)';
        } else {
          ring.style.opacity = '0';
        }
      }
      clearTimeout(window.__doerCursorTimer);
      window.__doerCursorTimer = setTimeout(() => {
        const el = document.getElementById(id);
        if (el) el.style.opacity = '0';
      }, 1600);
    } catch {}
  })()`;
  await evalInTab(tabId, expr).catch(() => {});
}

async function handle(msg) {
  lastUse = Date.now();
  switch (msg.op) {
    case 'tabs': {
      const t = await activeTab();
      const tabs = await chrome.tabs.query({ windowId: t.windowId });
      return {
        active: t.id,
        tabs: tabs.map((x) => ({ id: x.id, title: x.title, url: x.url, status: x.status }))
      };
    }

    case 'open': {
      const t = await activeTab();
      await chrome.tabs.update(t.id, { url: msg.url, active: true });
      await waitForTabLoad(t.id);
      await new Promise((r) => setTimeout(r, 900));
      return { tabId: t.id, url: (await chrome.tabs.get(t.id)).url };
    }

    case 'newTab': {
      const created = await chrome.tabs.create({ url: msg.url, active: true });
      await waitForTabLoad(created.id);
      await new Promise((r) => setTimeout(r, 900));
      return { tabId: created.id, url: (await chrome.tabs.get(created.id)).url };
    }

    case 'switchTab': {
      const tabId = Number(msg.tabId);
      const tab = await chrome.tabs.update(tabId, { active: true });
      await new Promise((r) => setTimeout(r, 250));
      return { tabId: tab.id, title: tab.title, url: tab.url };
    }

    case 'focusWindow': {
      const targetTab = msg.tabId !== undefined ? await chrome.tabs.get(Number(msg.tabId)).catch(() => null) : await activeTab();
      if (targetTab && targetTab.windowId !== undefined) {
        await chrome.tabs.update(targetTab.id, { active: true }).catch(() => {});
        await chrome.windows.update(targetTab.windowId, { focused: true, drawAttention: true }).catch(() => {});
        await cdp(targetTab.id, 'Page.bringToFront').catch(() => {});
        return { focused: true, windowId: targetTab.windowId, tabId: targetTab.id };
      }
      return { focused: false };
    }

    case 'closeTab': {
      const targetId = msg.tabId !== undefined ? Number(msg.tabId) : (await activeTab()).id;
      await chrome.tabs.remove(targetId);
      await new Promise((r) => setTimeout(r, 200));
      return { closedId: targetId };
    }

    case 'screenshot': {
      const t = msg.tabId !== undefined ? await chrome.tabs.get(Number(msg.tabId)) : await activeTab();
      if (!t || !t.id) throw new Error('No active browser tab found.');
      const url = t.url || '';
      if (/^(?:chrome|brave|edge|about|chrome-extension):/i.test(url)) {
        return { data: '', url, title: t.title || '' };
      }
      const res = await cdp(t.id, 'Page.captureScreenshot', {
        format: 'jpeg',
        quality: Math.max(20, Math.min(90, Number(msg.quality) || 55)),
        fromSurface: true,
        captureBeyondViewport: false
      });
      return {
        data: res?.data || '',
        url,
        title: t.title || ''
      };
    }

    case 'eval': {
      const tabId = msg.tabId !== undefined ? Number(msg.tabId) : (await activeTab()).id;
      return await evalInTab(tabId, msg.expression);
    }

    case 'click': {
      const t = await activeTab();
      const info = await evalInTab(
        t.id,
        `(() => {
          const el = document.querySelector('[data-doer-id="${Number(msg.elementId)}"]');
          if (!el) return null;
          const r0 = el.getBoundingClientRect();
          if (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!info) throw new Error(`Element [${msg.elementId}] not found.`);
      await showGhostCursor(t.id, info.x, info.y, { pulse: true });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 500));
      return { clicked: true };
    }

    case 'rightClick': {
      const t = await activeTab();
      const info = await evalInTab(
        t.id,
        `(() => {
          const el = document.querySelector('[data-doer-id="${Number(msg.elementId)}"]');
          if (!el) return null;
          const r0 = el.getBoundingClientRect();
          if (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!info) throw new Error(`Element [${msg.elementId}] not found.`);
      await showGhostCursor(t.id, info.x, info.y, { pulse: true });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none' });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'right', clickCount: 1 });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'right', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 350));
      return { rightClicked: true };
    }

    case 'drag': {
      const t = await activeTab();
      const x1 = Number(msg.x1 ?? 0);
      const y1 = Number(msg.y1 ?? 0);
      const x2 = Number(msg.x2 ?? x1 + 160);
      const y2 = Number(msg.y2 ?? y1 + 100);
      const steps = Math.max(2, Math.min(40, Number(msg.steps ?? 12)));
      await showGhostCursor(t.id, x1, y1, { dragging: true });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0, pointerType: 'mouse' });
      await new Promise((r) => setTimeout(r, 60));
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
      await new Promise((r) => setTimeout(r, 50));
      for (let i = 1; i <= steps; i++) {
        const px = x1 + ((x2 - x1) * i) / steps;
        const py = y1 + ((y2 - y1) * i) / steps;
        void showGhostCursor(t.id, px, py, { dragging: true, immediate: true });
        await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: 'left', buttons: 1, pointerType: 'mouse' });
        await new Promise((r) => setTimeout(r, 25));
      }
      await new Promise((r) => setTimeout(r, 50));
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
      await showGhostCursor(t.id, x2, y2, { pulse: true, immediate: true });
      await new Promise((r) => setTimeout(r, 240));
      return { dragged: true };
    }

    case 'clickAt': {
      const t = await activeTab();
      const x = Number(msg.x ?? 0);
      const y = Number(msg.y ?? 0);
      const clicks = Math.max(1, Math.min(2, Number(msg.clickCount ?? 1)));
      await showGhostCursor(t.id, x, y, { pulse: true });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
      for (let i = 1; i <= clicks; i++) {
        await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: i, pointerType: 'mouse' });
        await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: i, pointerType: 'mouse' });
      }
      if (msg.text) {
        await new Promise((r) => setTimeout(r, 180));
        await cdp(t.id, 'Input.insertText', { text: String(msg.text) });
      }
      await new Promise((r) => setTimeout(r, 200));
      return { clicked: true };
    }

    case 'type': {
      const t = await activeTab();
      const check = await evalInTab(
        t.id,
        `(() => {
          const el = document.querySelector('[data-doer-id="${Number(msg.elementId)}"]');
          if (!el) return { ok: false, reason: 'not_found' };
          if ((el.getAttribute('type') || '').toLowerCase() === 'password') return { ok: false, reason: 'password' };
          const r0 = el.getBoundingClientRect();
          if (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
          const r = el.getBoundingClientRect();
          return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!check || !check.ok) {
        if (check?.reason === 'password') throw new Error('Refusing to type into a password field.');
        throw new Error(`Element [${msg.elementId}] not found.`);
      }
      await showGhostCursor(t.id, check.x, check.y, { pulse: true });
      // Real click to focus properly on React/Vue/contenteditable inputs.
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: check.x, y: check.y, button: 'left', clickCount: 1 });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: check.x, y: check.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 80));
      // Clear existing text with Ctrl+A + Backspace (reliable for controlled inputs & contenteditable).
      await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await cdp(t.id, 'Input.insertText', { text: String(msg.text ?? '') });
      if (msg.pressEnter) {
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Enter',
          code: 'Enter',
          text: '\r',
          unmodifiedText: '\r',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13
        });
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13
        });
        await waitForTabLoad(t.id, 8000);
        await new Promise((r) => setTimeout(r, 700));
      }
      return { typed: true };
    }

    case 'pressKey': {
      const t = await activeTab();
      const key = String(msg.key);
      if (key === 'Enter') {
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Enter',
          code: 'Enter',
          text: '\r',
          unmodifiedText: '\r',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13
        });
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13
        });
      } else if (key === 'Control+a' || key === 'Ctrl+a') {
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'a',
          code: 'KeyA',
          modifiers: 2,
          windowsVirtualKeyCode: 65,
          nativeVirtualKeyCode: 65
        });
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'a',
          code: 'KeyA',
          modifiers: 2,
          windowsVirtualKeyCode: 65,
          nativeVirtualKeyCode: 65
        });
      } else if (key === 'Delete' || key === 'Backspace') {
        const vk = key === 'Delete' ? 46 : 8;
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          key,
          code: key,
          windowsVirtualKeyCode: vk,
          nativeVirtualKeyCode: vk
        });
        await cdp(t.id, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          key,
          code: key,
          windowsVirtualKeyCode: vk,
          nativeVirtualKeyCode: vk
        });
      } else {
        await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyDown', key });
        await cdp(t.id, 'Input.dispatchKeyEvent', { type: 'keyUp', key });
      }
      await new Promise((r) => setTimeout(r, 300));
      return { pressed: true };
    }

    case 'scroll': {
      const t = await activeTab();
      const delta = msg.direction === 'up' ? -(msg.amount || 600) : (msg.amount || 600);
      await evalInTab(t.id, `window.scrollBy({ top: ${Number(delta)}, behavior: 'smooth' })`);
      await new Promise((r) => setTimeout(r, 450));
      return { scrolled: true };
    }

    case 'autoScroll': {
      const t = await activeTab();
      if (msg.mode === 'stop') {
        await evalInTab(
          t.id,
          `(() => {
            if (window.__doerScroll) {
              window.__doerScroll.active = false;
              if (window.__doerScroll.raf) cancelAnimationFrame(window.__doerScroll.raf);
            }
            return { active: false };
          })()`
        );
        return { active: false };
      }
      const mode = msg.mode === 'slower' || msg.mode === 'faster' ? msg.mode : 'start';
      const defaultSpeed = Number(msg.speed) || 2.5;
      const dir = msg.direction === 'up' ? -1 : 1;
      return await evalInTab(
        t.id,
        `(() => {
          const s = window.__doerScroll || { active: false, raf: 0, speed: ${defaultSpeed}, dir: ${dir}, acc: 0 };
          if ('${mode}' === 'slower') {
            s.speed = s.active ? Math.max(0.25, Number((s.speed * 0.6).toFixed(2))) : 1.0;
            if (!s.active) s.dir = ${dir};
          } else if ('${mode}' === 'faster') {
            s.speed = s.active ? Math.min(20, Number((s.speed * 1.5).toFixed(2))) : 5.0;
            if (!s.active) s.dir = ${dir};
          } else {
            s.speed = ${defaultSpeed};
            s.dir = ${dir};
          }
          window.__doerScroll = s;
          if (s.active) return { active: true, speed: s.speed };
          s.active = true;
          s.acc = 0;
          const step = () => {
            if (!s.active) return;
            s.acc += s.speed;
            const px = Math.trunc(s.acc);
            if (px >= 1) {
              s.acc -= px;
              window.scrollBy({ top: px * s.dir, behavior: 'instant' });
            }
            const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
            const atTop = window.scrollY <= 0;
            if ((s.dir > 0 && atBottom) || (s.dir < 0 && atTop)) {
              s.active = false;
              return;
            }
            s.raf = requestAnimationFrame(step);
          };
          s.raf = requestAnimationFrame(step);
          return { active: true, speed: s.speed };
        })()`
      );
    }

    case 'history': {
      const t = await activeTab();
      if (msg.action === 'back') await evalInTab(t.id, 'history.back()');
      else if (msg.action === 'forward') await evalInTab(t.id, 'history.forward()');
      else if (msg.action === 'reload') await chrome.tabs.reload(t.id);
      else throw new Error(`Unknown history action: ${msg.action}`);
      await waitForTabLoad(t.id, 8000);
      await new Promise((r) => setTimeout(r, 500));
      return { tabId: t.id, action: msg.action, url: (await chrome.tabs.get(t.id)).url };
    }

    default:
      throw new Error(`Unknown bridge op: ${msg.op}`);
  }
}
