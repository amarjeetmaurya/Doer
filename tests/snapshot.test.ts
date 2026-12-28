import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  SNAPSHOT_JS,
  formatSnapshot,
  isSafeBrowserTarget,
  normalizeUrl
} from '../src/main/browser/snapshot'

describe('isSafeBrowserTarget & normalizeUrl', () => {
  it('allows http, https, domains, localhost ports, about:blank, and search queries', () => {
    assert.equal(isSafeBrowserTarget('https://open.spotify.com'), true)
    assert.equal(isSafeBrowserTarget('http://localhost:5174'), true)
    assert.equal(isSafeBrowserTarget('localhost:5174'), true)
    assert.equal(isSafeBrowserTarget('127.0.0.1:8080/health'), true)
    assert.equal(isSafeBrowserTarget('example.com'), true)
    assert.equal(isSafeBrowserTarget('about:blank'), true)
    assert.equal(isSafeBrowserTarget('react hooks tutorial'), true)
  })

  it('blocks unsafe schemes', () => {
    assert.equal(isSafeBrowserTarget('javascript:alert(1)'), false)
    assert.equal(isSafeBrowserTarget('file:///etc/passwd'), false)
    assert.equal(isSafeBrowserTarget('data:text/html,hi'), false)
    assert.equal(isSafeBrowserTarget('chrome://settings'), false)
    assert.equal(isSafeBrowserTarget('   '), false)
  })

  it('normalizes domains, localhost, and search queries', () => {
    assert.equal(normalizeUrl('example.com'), 'https://example.com')
    assert.equal(normalizeUrl('localhost:5174'), 'http://localhost:5174')
    assert.equal(
      normalizeUrl('aasa kooda spotify'),
      'https://www.google.com/search?q=aasa%20kooda%20spotify'
    )
    assert.throws(() => normalizeUrl('javascript:alert(1)'), /Blocked unsafe URL/i)
  })
})

describe('formatSnapshot', () => {
  it('formats page header, scroll info, and interactive items', () => {
    const out = formatSnapshot({
      title: 'Test Page',
      url: 'https://example.com',
      scrollY: 120,
      scrollMax: 800,
      items: ['[1] button "Play"', '[2] link "Home"']
    })
    assert.equal(
      out,
      'Page: Test Page\nURL: https://example.com\nScroll: 120/800\n[1] button "Play"\n[2] link "Home"'
    )
  })

  it('shows placeholder when no elements are visible', () => {
    const out = formatSnapshot({
      title: '',
      url: 'https://example.com',
      scrollY: 0,
      scrollMax: 0,
      items: []
    })
    assert.match(out, /\(untitled\)/)
    assert.match(out, /\(no visible interactive elements\)/)
  })
})

describe('SNAPSHOT_JS priority and filtering', () => {
  it('prioritizes text inputs over buttons and skips unlabeled range sliders', () => {
    interface FakeEl {
      tagName: string
      attrs: Record<string, string>
      innerText: string
      value: string
      disabled: boolean
      checked: boolean
      getAttribute: (k: string) => string | null
      setAttribute: (k: string, v: string) => void
      removeAttribute: (k: string) => void
      getBoundingClientRect: () => { width: number; height: number; top: number; bottom: number; left: number; right: number }
      querySelector: () => null
      closest: () => null
    }
    const makeEl = (tag: string, attrs: Record<string, string>, text = ''): FakeEl => ({
      tagName: tag.toUpperCase(),
      attrs: { ...attrs },
      innerText: text,
      value: '',
      disabled: false,
      checked: false,
      getAttribute(k) {
        return k in this.attrs ? this.attrs[k] : null
      },
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      removeAttribute(k) {
        delete this.attrs[k]
      },
      getBoundingClientRect: () => ({ width: 80, height: 32, top: 10, bottom: 42, left: 10, right: 90 }),
      querySelector: () => null,
      closest: () => null
    })

    const els = [
      makeEl('input', { type: 'range' }), // unlabeled slider -> must be skipped
      makeEl('button', {}, 'Play'),
      makeEl('input', { type: 'text', placeholder: 'What do you want to play?' }),
      makeEl('input', { type: 'checkbox', 'aria-label': 'Autoplay' })
    ]

    const fakeDoc = {
      title: 'Spotify',
      documentElement: { scrollHeight: 800 },
      querySelectorAll: (s: string) => (s === '[data-doer-id]' ? [] : els)
    }
    const fakeWin = { innerWidth: 1280, innerHeight: 800, scrollY: 0 }
    const fakeGetComputedStyle = () => ({ visibility: 'visible', display: 'block', opacity: '1' })

    const fn = new Function('document', 'window', 'location', 'getComputedStyle', `return (${SNAPSHOT_JS.trim()})`)
    const snap = fn(fakeDoc, fakeWin, { href: 'https://open.spotify.com' }, fakeGetComputedStyle) as {
      items: string[]
    }

    assert.equal(snap.items.length, 3)
    assert.match(snap.items[0], /^\[1\] text "What do you want to play\?"/)
    assert.match(snap.items[1], /^\[2\] button "Play"/)
    assert.match(snap.items[2], /^\[3\] checkbox "Autoplay"/)
  })
})
