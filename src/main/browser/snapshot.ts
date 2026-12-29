const MAX_ELEMENTS = 80
export const READ_LIMIT = 8000

// Ported from Vani (vani/browser.py): marks visible interactive elements with data-doer-id
// and returns a compact numbered text list so the LLM never needs screenshots.
export const SNAPSHOT_JS = `
(() => {
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,' +
    '[role=button],[role=link],[role=tab],[role=menuitem],[role=treeitem],[role=checkbox],[role=radio],' +
    '[role=combobox],[role=textbox],[role=option],[role=switch],[data-list-item-id^="guildsnav___"],[contenteditable=""],[contenteditable=true]';
  document.querySelectorAll('[data-doer-id]').forEach(e => e.removeAttribute('data-doer-id'));
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = [];
  let n = 0;
  // Prioritize editable inputs & textboxes FIRST so chat boxes (Discord, Slack, WhatsApp, Gmail, X)
  // are never cut off by dense sidebars or navigation links.
  // Scope to the topmost visible modal dialog when one is open so agents see popup controls
  // (e.g. Discord User Settings, Gmail compose, Slack modals) instead of the background page.
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => {
    const dr = d.getBoundingClientRect();
    const dcs = getComputedStyle(d);
    return dr.width > 120 && dr.height > 120 && dcs.visibility !== 'hidden' && dcs.display !== 'none' && parseFloat(dcs.opacity) !== 0;
  });
  const scopeRoot = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
  const scoped = Array.from(scopeRoot.querySelectorAll(sel));
  const all = dialogs.length > 0 && scoped.length >= 2 ? scoped : Array.from(document.querySelectorAll(sel));
  const priorityOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const ce = el.getAttribute('contenteditable');
    const isTextInput =
      tag === 'input' &&
      !['checkbox', 'radio', 'range', 'color', 'file', 'submit', 'button', 'image', 'reset'].includes(type);
    if (isTextInput || tag === 'textarea' || role === 'textbox' || role === 'combobox' || ce === '' || ce === 'true') return 0;
    if (role === 'treeitem' || (el.getAttribute('data-list-item-id') || '').startsWith('guildsnav___')) return 1;
    return 2;
  };
  const ordered = all
    .map((el, idx) => ({ el, idx, p: priorityOf(el) }))
    .sort((a, b) => a.p - b.p || a.idx - b.idx)
    .map((x) => x.el);
  for (const el of ordered) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
    if (el.disabled) continue;

    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = el.getAttribute('role') ||
      (tag === 'a' ? 'link' : tag === 'textarea' ? 'textbox' : tag === 'input' ? (type || 'text') :
        (el.getAttribute('data-list-item-id') || '').startsWith('guildsnav___') ? 'treeitem' : tag);

    let label = el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') ||
      el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name') || '';
    if (!label && tag === 'input' && (type === 'submit' || type === 'button')) label = el.value || '';
    if (!label) {
      const img = el.querySelector('img[alt]');
      if (img) label = img.alt;
    }
    if (!label) {
      const ariaChild = el.querySelector('[aria-label]');
      if (ariaChild) label = ariaChild.getAttribute('aria-label') || '';
    }
    label = String(label).replace(/\\s+/g, ' ').trim().slice(0, 80);

    let extra = '';
    const isPassword = type === 'password';
    const isText = !isPassword && (tag === 'textarea' ||
      (tag === 'input' && !['checkbox', 'radio', 'submit', 'button', 'file', 'range', 'color'].includes(type)));
    if (isPassword) {
      extra += ' (password - do not type)';
    } else if (isText) {
      const v = String(el.value || '').slice(0, 40);
      if (v) extra += ' value="' + v + '"';
      const ph = el.getAttribute('placeholder');
      if (ph && ph.trim() !== label) extra += ' placeholder="' + ph.slice(0, 40) + '"';
    }
    if (type === 'checkbox' || type === 'radio') extra += el.checked ? ' checked' : ' unchecked';

    const ac = el.getAttribute('aria-checked');
    if (ac !== null && type !== 'checkbox' && type !== 'radio') {
      extra += ac === 'true' ? ' checked' : ac === 'mixed' ? ' partly-checked' : ' unchecked';
    }
    if (el.getAttribute('aria-selected') === 'true') extra += ' selected';
    if (el.getAttribute('aria-pressed') === 'true') extra += ' pressed';
    const ae = el.getAttribute('aria-expanded');
    if (ae !== null) extra += ae === 'true' ? ' expanded' : ' collapsed';

    if (['checkbox', 'radio', 'switch', 'button'].includes(role)) {
      const row = el.closest('tr,[role=row],li,[role=listitem],[role=option]');
      if (row && row !== el) {
        const rt = String(row.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 70);
        if (rt && rt !== label) extra += ' (in row: "' + rt + '")';
      }
    }
    if (tag === 'select' && el.selectedOptions && el.selectedOptions.length) {
      extra += ' selected="' + el.selectedOptions[0].text.slice(0, 40) + '"';
    }
    if (!label && !extra && (role === 'link' || role === 'div' || role === 'span' || role === 'range')) continue;

    n++;
    el.setAttribute('data-doer-id', String(n));
    out.push('[' + n + '] ' + role + ' "' + label + '"' + extra);
    if (n >= ${MAX_ELEMENTS}) break;
  }
  return {
    title: document.title,
    url: location.href,
    scrollY: Math.round(window.scrollY),
    scrollMax: Math.max(0, Math.round(document.documentElement.scrollHeight - vh)),
    items: out
  };
})()
`

export const READ_JS = `
(() => {
  const root = document.querySelector('main') || document.body;
  return (root ? root.innerText : '').replace(/\\n\\s*\\n+/g, '\\n').trim();
})()
`

const SAFE_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/
const LOCAL_HOST_PORT_RE = /^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i

export function isSafeBrowserTarget(target: string): boolean {
  const t = target.trim()
  if (!t) return false
  if (LOCAL_HOST_PORT_RE.test(t)) return true
  const m = t.match(SAFE_SCHEME_RE)
  if (!m) return true
  const scheme = m[1].toLowerCase()
  if (scheme === 'http' || scheme === 'https') return true
  return t.toLowerCase() === 'about:blank'
}

export function normalizeUrl(target: string): string {
  const t = target.trim()
  if (!isSafeBrowserTarget(t)) {
    throw new Error(`Blocked unsafe URL target: "${t.slice(0, 80)}" (only http/https URLs or search queries are allowed).`)
  }
  if (/^https?:\/\//i.test(t) || t.toLowerCase() === 'about:blank') {
    return t
  }
  if (LOCAL_HOST_PORT_RE.test(t)) {
    return `http://${t}`
  }
  if (!t.includes(' ') && t.includes('.')) {
    return `https://${t}`
  }
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`
}

export interface BrowserSnapshot {
  title: string
  url: string
  scrollY: number
  scrollMax: number
  items: string[]
}

export interface BrowserTabInfo {
  id: number
  title?: string
  url?: string
}

export interface BrowserDriver {
  open(target: string): Promise<BrowserSnapshot>
  newTab(target: string): Promise<BrowserSnapshot>
  listTabs(): Promise<{ active: number; tabs: BrowserTabInfo[] }>
  switchTab(tabId: number): Promise<BrowserSnapshot>
  closeTab(tabId?: number): Promise<{ closedId: number }>
  focusWindow?(tabId?: number): Promise<{ focused: boolean; windowId?: number }>
  snapshot(): Promise<BrowserSnapshot>
  readText(): Promise<string>
  evalInPage<T = unknown>(expression: string): Promise<T>
  click(elementId: number): Promise<BrowserSnapshot>
  rightClick?(elementId: number): Promise<void>
  drag?(x1: number, y1: number, x2: number, y2: number, steps?: number): Promise<void>
  clickAt?(x: number, y: number, text?: string, clickCount?: number): Promise<void>
  type(elementId: number, text: string, pressEnter?: boolean): Promise<BrowserSnapshot>
  pressKey(key: string): Promise<BrowserSnapshot>
  scroll(direction?: 'down' | 'up', amount?: number): Promise<BrowserSnapshot>
  autoScroll(
    mode: 'start' | 'slower' | 'faster' | 'stop',
    speed?: number,
    direction?: 'down' | 'up'
  ): Promise<{ active: boolean; speed?: number }>
  history(action: 'back' | 'forward' | 'reload'): Promise<BrowserSnapshot>
  formatSnapshot(snap: BrowserSnapshot): string
}

export function formatSnapshot(snap: BrowserSnapshot): string {
  const header = `Page: ${snap.title || '(untitled)'}\nURL: ${snap.url}\nScroll: ${snap.scrollY}/${snap.scrollMax}`
  const body = snap.items.length ? snap.items.join('\n') : '(no visible interactive elements)'
  return `${header}\n${body}`
}
