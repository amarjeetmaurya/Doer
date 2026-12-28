import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isSnapshotToolContent, pruneOldSnapshots } from '../src/main/agent/agent'
import type { ChatMessage } from '../src/main/ai/sarvam'

describe('isSnapshotToolContent', () => {
  it('accepts real snapshots and CLICKED snapshots', () => {
    assert.equal(isSnapshotToolContent('Page: Spotify\nURL: https://open.spotify.com\n[1] button "Play"'), true)
    assert.equal(isSnapshotToolContent('CLICKED [64] "Play"\nPage: Search\nURL: https://open.spotify.com/search/test'), true)
    assert.equal(isSnapshotToolContent('Window: Konsole\n[1] button "New Tab"'), true)
    assert.equal(isSnapshotToolContent('OPENED SUCCESSFULLY: https://example.com\nPage: Example'), true)
  })

  it('rejects guard, error, and cancellation replies', () => {
    assert.equal(isSnapshotToolContent('ALREADY_CLICKED: Element [51] was already clicked 2 times.'), false)
    assert.equal(isSnapshotToolContent('ALREADY_SENT: Already sent hi.'), false)
    assert.equal(isSnapshotToolContent('ERROR: Element not found'), false)
    assert.equal(isSnapshotToolContent('CANCELLED: User denied clicking'), false)
    assert.equal(isSnapshotToolContent('BLOCKED: unsafe URL'), false)
  })
})

describe('pruneOldSnapshots', () => {
  it('strips initial tab snapshot even when Recent conversation context precedes it', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'sys' },
      {
        role: 'user',
        content:
          '[Recent conversation context]\n- User: hi -> Doer: hello\n\n[Current active browser tab]\nPage: Spotify\nURL: https://open.spotify.com\n[1] button "Big snapshot"\n\nUser command: play aasa kooda'
      },
      { role: 'assistant', content: null },
      {
        role: 'tool',
        tool_call_id: '1',
        name: 'browser_click',
        content: 'CLICKED [1] "Play"\nPage: Spotify\nURL: https://open.spotify.com\n[1] button "Pause"'
      }
    ]

    const pruned = pruneOldSnapshots(messages)
    assert.match(pruned[1].content ?? '', /^\[Recent conversation context\]/)
    assert.match(pruned[1].content ?? '', /\[initial tab snapshot omitted to save tokens\]/)
    assert.match(pruned[1].content ?? '', /User command: play aasa kooda$/)
    assert.doesNotMatch(pruned[1].content ?? '', /Big snapshot/)
    assert.match(pruned[3].content ?? '', /CLICKED \[1\] "Play"/)
  })

  it('keeps latest real snapshot when repeat-click guard fires on the next step', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '[Current active browser tab]\nPage: S\nURL: https://a\n\nUser command: click' },
      { role: 'assistant', content: null },
      {
        role: 'tool',
        tool_call_id: '1',
        name: 'browser_click',
        content: 'CLICKED [1] "Old"\nPage: S\nURL: https://a\n[1] button "Old"'
      },
      { role: 'assistant', content: null },
      {
        role: 'tool',
        tool_call_id: '2',
        name: 'browser_click',
        content: 'CLICKED [2] "Latest"\nPage: S\nURL: https://a\n[2] button "Latest"'
      },
      { role: 'assistant', content: null },
      {
        role: 'tool',
        tool_call_id: '3',
        name: 'browser_click',
        content: 'ALREADY_CLICKED: Element [2] on https://a was already clicked 2 times.'
      }
    ]

    const pruned = pruneOldSnapshots(messages)
    assert.equal(pruned[3].content, '[previous snapshot omitted to save tokens]')
    assert.match(pruned[5].content ?? '', /CLICKED \[2\] "Latest"/, 'Latest real snapshot must NOT be wiped')
    assert.match(pruned[7].content ?? '', /^ALREADY_CLICKED:/)
  })
})
