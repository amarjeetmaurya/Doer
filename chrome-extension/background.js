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
      if (tab && tab.windowId !== undefined) {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 250));
      return { tabId: tab.id, title: tab.title, url: tab.url };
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
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!info) throw new Error(`Element [${msg.elementId}] not found.`);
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
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!info) throw new Error(`Element [${msg.elementId}] not found.`);
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none' });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'right', clickCount: 1 });
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'right', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 350));
      return { rightClicked: true };
    }

    case 'type': {
      const t = await activeTab();
      const check = await evalInTab(
        t.id,
        `(() => {
          const el = document.querySelector('[data-doer-id="${Number(msg.elementId)}"]');
          if (!el) return { ok: false, reason: 'not_found' };
          if ((el.getAttribute('type') || '').toLowerCase() === 'password') return { ok: false, reason: 'password' };
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`
      );
      if (!check || !check.ok) {
        if (check?.reason === 'password') throw new Error('Refusing to type into a password field.');
        throw new Error(`Element [${msg.elementId}] not found.`);
      }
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
