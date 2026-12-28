import { ChromeBridge } from './chrome-bridge'
import type { BrowserDriver } from './snapshot'

export type GlowState = 'active' | 'approval' | 'done' | 'error'

const HOST_ID = '__doer-control-glow'
const DEFAULT_ACTIVE_TTL_MS = 25000
const DEFAULT_LINGER_MS = 1300
const FADE_OUT_MS = 450

const STATE_RGB: Record<GlowState, string> = {
  active: '224, 118, 69', // Doer terracotta accent (#e07645)
  approval: '224, 185, 101', // Doer brass (#e0b965)
  done: '95, 209, 159', // Doer sage (#5fd19f)
  error: '240, 128, 116' // Doer soft red (#f08074)
}

function buildSetGlowJs(state: GlowState, ttlMs: number): string {
  const rgb = STATE_RGB[state]
  const breathing = state === 'active' || state === 'approval'
  return `(() => {
    const id = ${JSON.stringify(HOST_ID)};
    const rgb = ${JSON.stringify(rgb)};
    const state = ${JSON.stringify(state)};
    const ttlMs = ${Math.max(300, Math.floor(ttlMs))};
    const fadeMs = ${FADE_OUT_MS};
    const root = document.documentElement;
    if (!root) return false;

    const g = window;
    if (g.__doerGlowTimer) {
      clearTimeout(g.__doerGlowTimer);
      g.__doerGlowTimer = 0;
    }
    if (g.__doerGlowRemoveTimer) {
      clearTimeout(g.__doerGlowRemoveTimer);
      g.__doerGlowRemoveTimer = 0;
    }

    let host = document.getElementById(id);
    let layer;
    if (!host) {
      host = document.createElement('div');
      host.id = id;
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;background:transparent;contain:strict;';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = \`
        :host {
          all: initial;
          position: fixed;
          inset: 0;
          width: 100vw;
          height: 100vh;
          pointer-events: none;
          z-index: 2147483647;
        }
        .doer-glow {
          position: fixed;
          inset: 0;
          pointer-events: none;
          opacity: 0;
          transition: opacity 220ms ease-out, background 260ms ease, box-shadow 260ms ease;
          background:
            radial-gradient(ellipse 300px 240px at 0% 0%, rgba(var(--doer-rgb), 0.56), rgba(var(--doer-rgb), 0.14) 48%, transparent 74%),
            radial-gradient(ellipse 300px 240px at 100% 0%, rgba(var(--doer-rgb), 0.56), rgba(var(--doer-rgb), 0.14) 48%, transparent 74%),
            radial-gradient(ellipse 300px 240px at 0% 100%, rgba(var(--doer-rgb), 0.56), rgba(var(--doer-rgb), 0.14) 48%, transparent 74%),
            radial-gradient(ellipse 300px 240px at 100% 100%, rgba(var(--doer-rgb), 0.56), rgba(var(--doer-rgb), 0.14) 48%, transparent 74%),
            linear-gradient(to right, rgba(var(--doer-rgb), 0.42), rgba(var(--doer-rgb), 0.12) 48px, transparent 130px),
            linear-gradient(to left, rgba(var(--doer-rgb), 0.42), rgba(var(--doer-rgb), 0.12) 48px, transparent 130px);
          box-shadow:
            inset 0 0 0 2px rgba(var(--doer-rgb), 0.42),
            inset 28px 0 42px -18px rgba(var(--doer-rgb), 0.34),
            inset -28px 0 42px -18px rgba(var(--doer-rgb), 0.34),
            inset 0 0 32px rgba(var(--doer-rgb), 0.18);
        }
        .doer-glow[data-visible='1'] {
          opacity: 1;
        }
        .doer-glow[data-breathe='1'][data-visible='1'] {
          animation: doer-glow-breathe 2.2s ease-in-out infinite;
        }
        @keyframes doer-glow-breathe {
          0%, 100% { filter: brightness(0.92); }
          50% { filter: brightness(1.18); }
        }
        @media (prefers-reduced-motion: reduce) {
          .doer-glow[data-breathe='1'][data-visible='1'] {
            animation: none;
          }
        }
      \`;
      layer = document.createElement('div');
      layer.className = 'doer-glow';
      shadow.appendChild(style);
      shadow.appendChild(layer);
      root.appendChild(host);
    } else if (host.shadowRoot) {
      layer = host.shadowRoot.querySelector('.doer-glow');
    }

    if (!layer) return false;
    layer.style.setProperty('--doer-rgb', rgb);
    layer.setAttribute('data-state', state);
    layer.setAttribute('data-breathe', ${breathing ? "'1'" : "'0'"});
    requestAnimationFrame(() => {
      layer.setAttribute('data-visible', '1');
    });

    g.__doerGlowTimer = setTimeout(() => {
      const cur = document.getElementById(id);
      const curLayer = cur?.shadowRoot?.querySelector('.doer-glow');
      if (!cur || !curLayer) return;
      curLayer.removeAttribute('data-breathe');
      curLayer.style.transition = 'opacity ' + fadeMs + 'ms ease-in';
      curLayer.setAttribute('data-visible', '0');
      g.__doerGlowRemoveTimer = setTimeout(() => {
        document.getElementById(id)?.remove();
        g.__doerGlowRemoveTimer = 0;
      }, fadeMs + 40);
      g.__doerGlowTimer = 0;
    }, ttlMs);

    return true;
  })()`
}

function buildClearGlowJs(): string {
  return `(() => {
    const id = ${JSON.stringify(HOST_ID)};
    const fadeMs = 300;
    const g = window;
    if (g.__doerGlowTimer) {
      clearTimeout(g.__doerGlowTimer);
      g.__doerGlowTimer = 0;
    }
    if (g.__doerGlowRemoveTimer) {
      clearTimeout(g.__doerGlowRemoveTimer);
      g.__doerGlowRemoveTimer = 0;
    }
    const host = document.getElementById(id);
    if (!host) return false;
    const layer = host.shadowRoot?.querySelector('.doer-glow');
    if (!layer) {
      host.remove();
      return true;
    }
    layer.removeAttribute('data-breathe');
    layer.style.transition = 'opacity ' + fadeMs + 'ms ease-in';
    layer.setAttribute('data-visible', '0');
    g.__doerGlowRemoveTimer = setTimeout(() => {
      document.getElementById(id)?.remove();
      g.__doerGlowRemoveTimer = 0;
    }, fadeMs + 40);
    return true;
  })()`
}

export class BrowserGlow {
  private lastTabId: number | null = null
  private active = false

  isShowing(): boolean {
    return this.active
  }

  private async evalTarget(browser: BrowserDriver, expr: string, tabId?: number): Promise<void> {
    if (browser instanceof ChromeBridge) {
      if (!browser.isConnected()) return
      await browser.evalInPage(expr, tabId).catch(() => {})
      return
    }
    await browser.evalInPage(expr).catch(() => {})
  }

  async show(
    browser: BrowserDriver,
    state: GlowState = 'active',
    explicitTabId?: number,
    ttlMs = DEFAULT_ACTIVE_TTL_MS
  ): Promise<void> {
    let targetTabId = explicitTabId
    if (browser instanceof ChromeBridge) {
      if (!browser.isConnected()) return
      if (targetTabId === undefined) {
        const list = await browser.listTabs().catch(() => null)
        targetTabId = list?.active
      }
      if (this.lastTabId !== null && targetTabId !== undefined && this.lastTabId !== targetTabId) {
        const prev = this.lastTabId
        await this.evalTarget(browser, buildClearGlowJs(), prev)
      }
      if (targetTabId !== undefined) {
        this.lastTabId = targetTabId
      }
    }
    this.active = state === 'active' || state === 'approval'
    await this.evalTarget(browser, buildSetGlowJs(state, ttlMs), targetTabId)
  }

  async pulse(
    browser: BrowserDriver,
    state: 'done' | 'error' = 'done',
    explicitTabId?: number,
    lingerMs = DEFAULT_LINGER_MS
  ): Promise<void> {
    await this.show(browser, state, explicitTabId, lingerMs)
    this.active = false
    this.lastTabId = null
  }

  async clear(browser: BrowserDriver): Promise<void> {
    const prev = this.lastTabId
    this.active = false
    this.lastTabId = null
    if (browser instanceof ChromeBridge && prev !== null) {
      await this.evalTarget(browser, buildClearGlowJs(), prev)
      return
    }
    await this.evalTarget(browser, buildClearGlowJs())
  }
}
