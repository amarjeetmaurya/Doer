import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { runMediaControl, runMediaPlay } from '../src/main/agent/skills/media'
import type { BrowserDriver, BrowserSnapshot, BrowserTabInfo } from '../src/main/browser/snapshot'

interface MockBrowserOptions {
  active: number
  tabs: BrowserTabInfo[]
  onEval?: (expr: string) => unknown
}

function createMockBrowser(opts: MockBrowserOptions): {
  driver: BrowserDriver
  switchedTo: number[]
  opened: string[]
  clicked: number[]
} {
  const switchedTo: number[] = []
  const opened: string[] = []
  const clicked: number[] = []
  let active = opts.active

  const makeSnap = (): BrowserSnapshot => {
    const cur = opts.tabs.find((t) => t.id === active)
    return {
      title: cur?.title ?? '',
      url: cur?.url ?? '',
      scrollY: 0,
      scrollMax: 0,
      items: []
    }
  }

  const driver: BrowserDriver = {
    async open(target) {
      opened.push(target)
      return makeSnap()
    },
    async newTab(target) {
      opened.push(target)
      return makeSnap()
    },
    async listTabs() {
      return { active, tabs: opts.tabs }
    },
    async switchTab(tabId) {
      active = tabId
      switchedTo.push(tabId)
      return makeSnap()
    },
    async closeTab(tabId = active) {
      return { closedId: tabId }
    },
    async snapshot() {
      return makeSnap()
    },
    async readText() {
      return ''
    },
    async evalInPage<T = unknown>(expression: string): Promise<T> {
      return (opts.onEval ? opts.onEval(expression) : null) as T
    },
    async click(elementId) {
      clicked.push(elementId)
      return makeSnap()
    },
    async type() {
      return makeSnap()
    },
    async pressKey() {
      return makeSnap()
    },
    async scroll() {
      return makeSnap()
    },
    async autoScroll() {
      return { active: false }
    },
    async history() {
      return makeSnap()
    },
    formatSnapshot(snap) {
      return `${snap.title}\n${snap.url}`
    }
  }

  return { driver, switchedTo, opened, clicked }
}

describe('runMediaPlay', () => {
  it('refuses to substitute YouTube for unsupported music platforms', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://www.google.com', title: 'Google' }]
    })
    for (const platformName of ['jiosaavn', 'gaana', 'soundcloud', 'apple music']) {
      const res = await runMediaPlay(
        mock.driver,
        { query: 'aasa kooda', platform: 'auto' },
        `play aasa kooda on ${platformName}`
      )
      assert.equal(res.ok, false)
      assert.match(res.message, /not built into media_play/i)
      assert.equal(mock.opened.length, 0)
    }
  })

  it('requires a query for YouTube and YouTube Music', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'YT' }]
    })
    const res = await runMediaPlay(mock.driver, { platform: 'youtube' }, 'play')
    assert.equal(res.ok, false)
    assert.match(res.message, /requires "query"/i)
  })

  it('detects Spotify STT typo "soptify" and checks login state cleanly', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://open.spotify.com/search/aasa%20kooda', title: 'Spotify' }],
      onEval: (expr) => {
        if (expr === 'location.href') return 'https://open.spotify.com/search/aasa%20kooda'
        return {
          ready: true,
          loginRequired: true,
          clickedLabel: '',
          trackTitle: '',
          href: '',
          clickTarget: 'none'
        }
      }
    })
    const res = await runMediaPlay(
      mock.driver,
      { query: 'aasa kooda', platform: 'auto' },
      'soptify pe aasa kooda play karo'
    )
    assert.equal(res.ok, false)
    assert.match(res.message, /Login required/i)
  })
})

describe('runMediaControl', () => {
  it('returns an honest error when no media tab is open', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://github.com', title: 'GitHub' }]
    })
    const res = await runMediaControl(mock.driver, { action: 'next', platform: 'auto' }, 'play next song')
    assert.equal(res.ok, false)
    assert.match(res.message, /No open YouTube, YouTube Music, or Spotify tab found/i)
  })

  it('reports honestly that seek is unsupported on Spotify', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://open.spotify.com/search/test', title: 'Spotify' }]
    })
    const res = await runMediaControl(
      mock.driver,
      { action: 'seek', platform: 'spotify', seconds: 30 },
      'seek spotify to 30 seconds'
    )
    assert.equal(res.ok, false)
    assert.match(res.message, /only supported on YouTube/i)
  })

  it('switches to open YouTube Music tab and runs next action with trusted click verification', async () => {
    let evalCall = 0
    const mock = createMockBrowser({
      active: 1,
      tabs: [
        { id: 1, url: 'https://discord.com/channels/@me', title: 'Discord' },
        { id: 2, url: 'https://music.youtube.com/watch?v=abcdefghijk', title: 'YT Music' }
      ],
      onEval: () => {
        evalCall++
        if (evalCall === 1) {
          return {
            status: 'ready',
            isMusic: true,
            matchedSel: 'ytmusic-player-bar .next-button button',
            tag: 'BUTTON',
            aria: 'Next song',
            adShowing: false,
            beforeUrl: 'https://music.youtube.com/watch?v=abcdefghijk',
            beforeTitle: 'Song A - YouTube Music',
            beforeTrack: 'Song A',
            beforeTime: 12
          }
        }
        return {
          url: 'https://music.youtube.com/watch?v=zzzzzzzzzzz',
          title: 'Song B - YouTube Music',
          track: 'Song B',
          currentTime: 0
        }
      }
    })
    const res = await runMediaControl(
      mock.driver,
      { action: 'next', platform: 'youtube_music' },
      'next song on youtube music'
    )
    assert.equal(res.ok, true)
    assert.deepEqual(mock.switchedTo, [2])
    assert.equal(mock.clicked.length, 1)
    assert.match(res.message, /Song B/)
    assert.match(res.message, /YouTube Music/)
  })

  it('reports honestly when YouTube Music next click does not change the track', async () => {
    let evalCall = 0
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://music.youtube.com/watch?v=abcdefghijk', title: 'YT Music' }],
      onEval: () => {
        evalCall++
        if (evalCall === 1) {
          return {
            status: 'ready',
            isMusic: true,
            matchedSel: 'ytmusic-player-bar .next-button',
            tag: 'TP-YT-PAPER-ICON-BUTTON',
            aria: 'Next',
            adShowing: false,
            beforeUrl: 'https://music.youtube.com/watch?v=abcdefghijk',
            beforeTitle: 'Song A - YouTube Music',
            beforeTrack: 'Song A',
            beforeTime: 12
          }
        }
        return {
          url: 'https://music.youtube.com/watch?v=abcdefghijk',
          title: 'Song A - YouTube Music',
          track: 'Song A',
          currentTime: 14
        }
      }
    })
    const res = await runMediaControl(
      mock.driver,
      { action: 'next', platform: 'youtube_music' },
      'next song on youtube music'
    )
    assert.equal(res.ok, false)
    assert.match(res.message, /track did not change/i)
    assert.match(res.message, /YouTube Music/)
  })

  it('does not toggle a playing Spotify track into pause on action=play', async () => {
    const mock = createMockBrowser({
      active: 1,
      tabs: [{ id: 1, url: 'https://open.spotify.com/playlist/123', title: 'Spotify' }],
      onEval: () => ({
        onSpotify: true,
        loginRequired: false,
        hasPlayerBar: true,
        playPauseAria: 'Pause',
        isPlaying: true,
        trackTitle: 'Chuttamalle',
        playbackPos: '0:12',
        dialogText: ''
      })
    })
    const res = await runMediaControl(mock.driver, { action: 'play', platform: 'spotify' }, 'play spotify')
    assert.equal(res.ok, true)
    assert.equal(mock.clicked.length, 0)
    assert.match(res.message, /already playing/i)
    assert.match(res.message, /Chuttamalle/)
  })
})
