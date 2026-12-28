import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { matchFastPath } from '../src/main/agent/fastpath'

describe('matchFastPath — media play', () => {
  it('routes explicit Spotify commands with 0 tokens', () => {
    const res = matchFastPath('play cattumale song on spotify')
    assert.ok(res && res.kind === 'media_play')
    assert.equal(res.platform, 'spotify')
    assert.equal(res.query, 'cattumale')
  })

  it('handles Hinglish and common STT typo "soptify"', () => {
    const res = matchFastPath('soptify pe aasa kooda song play karo')
    assert.ok(res && res.kind === 'media_play')
    assert.equal(res.platform, 'spotify')
    assert.equal(res.query, 'aasa kooda')
  })

  it('routes YouTube Music and regular YouTube separately', () => {
    const ytMusic = matchFastPath('play aasa kooda on youtube music')
    assert.ok(ytMusic && ytMusic.kind === 'media_play')
    assert.equal(ytMusic.platform, 'youtube_music')
    assert.equal(ytMusic.query, 'aasa kooda')

    const yt = matchFastPath('play lofi beats on youtube')
    assert.ok(yt && yt.kind === 'media_play')
    assert.equal(yt.platform, 'youtube')
    assert.equal(yt.query, 'lofi beats')
  })

  it('skips generic queries like "play any song on youtube music"', () => {
    assert.equal(matchFastPath('play any song on youtube music'), null)
  })

  it('skips multi-step play commands', () => {
    assert.equal(matchFastPath('play aasa kooda on spotify and then pause'), null)
    assert.equal(matchFastPath('play aasa kooda on youtube at 1:25'), null)
  })
})

describe('matchFastPath — media control', () => {
  it('matches explicit-platform controls', () => {
    const next = matchFastPath('play next song on spotify')
    assert.ok(next && next.kind === 'media_control')
    assert.equal(next.action, 'next')
    assert.equal(next.platform, 'spotify')

    const pause = matchFastPath('pause youtube music')
    assert.ok(pause && pause.kind === 'media_control')
    assert.equal(pause.action, 'pause')
    assert.equal(pause.platform, 'youtube_music')

    const resume = matchFastPath('resume youtube')
    assert.ok(resume && resume.kind === 'media_control')
    assert.equal(resume.action, 'play')
    assert.equal(resume.platform, 'youtube')

    const unmute = matchFastPath('unmute spotify')
    assert.ok(unmute && unmute.kind === 'media_control')
    assert.equal(unmute.action, 'unmute')
    assert.equal(unmute.platform, 'spotify')
  })

  it('matches platform-less controls with platform="auto"', () => {
    const cases: Array<[string, string]> = [
      ['play next song', 'next'],
      ['next song', 'next'],
      ['agla gaana', 'next'],
      ['play previous song', 'previous'],
      ['previous song', 'previous'],
      ['pichla gaana', 'previous'],
      ['pause', 'pause'],
      ['gaana roko', 'pause'],
      ['resume', 'play'],
      ['play song', 'play'],
      ['mute', 'mute'],
      ['unmute', 'unmute']
    ]
    for (const [cmd, expectedAction] of cases) {
      const res = matchFastPath(cmd)
      assert.ok(res && res.kind === 'media_control', `Expected media_control for "${cmd}"`)
      assert.equal(res.action, expectedAction, `Wrong action for "${cmd}"`)
      assert.equal(res.platform, 'auto', `Expected platform=auto for "${cmd}"`)
    }
  })
})

describe('matchFastPath — scrolling, history, tabs, YouTube', () => {
  it('matches continuous scroll up/down, speed, and stop', () => {
    const down = matchFastPath('continue scrolling')
    assert.ok(down && down.kind === 'browser_autoscroll')
    assert.equal(down.mode, 'start')
    assert.equal(down.direction, 'down')

    const up = matchFastPath('continue scrolling up')
    assert.ok(up && up.kind === 'browser_autoscroll')
    assert.equal(up.mode, 'start')
    assert.equal(up.direction, 'up')

    const faster = matchFastPath('faster')
    assert.ok(faster && faster.kind === 'browser_autoscroll')
    assert.equal(faster.mode, 'faster')

    const slower = matchFastPath('slow scroll')
    assert.ok(slower && slower.kind === 'browser_autoscroll')
    assert.equal(slower.mode, 'slower')

    const stop = matchFastPath('stop')
    assert.ok(stop && stop.kind === 'browser_autoscroll')
    assert.equal(stop.mode, 'stop')
  })

  it('matches one-shot scroll up/down', () => {
    const down = matchFastPath('scroll')
    assert.ok(down && down.kind === 'browser_scroll')
    assert.equal(down.direction, 'down')

    const up = matchFastPath('scroll up')
    assert.ok(up && up.kind === 'browser_scroll')
    assert.equal(up.direction, 'up')
  })

  it('matches history and tab listing', () => {
    const back = matchFastPath('go back')
    assert.ok(back && back.kind === 'browser_history')
    assert.equal(back.action, 'back')

    const fwd = matchFastPath('forward')
    assert.ok(fwd && fwd.kind === 'browser_history')
    assert.equal(fwd.action, 'forward')

    const reload = matchFastPath('reload page')
    assert.ok(reload && reload.kind === 'browser_history')
    assert.equal(reload.action, 'reload')

    const tabs = matchFastPath('list tabs')
    assert.ok(tabs && tabs.kind === 'browser_list_tabs')
  })

  it('matches YouTube seek and skip ad commands', () => {
    const seek = matchFastPath('play at 1:25')
    assert.ok(seek && seek.kind === 'youtube_player')
    assert.equal(seek.action, 'seek')
    assert.equal(seek.seconds, 85)

    const skipBg = matchFastPath('skip youtube ad')
    assert.ok(skipBg && skipBg.kind === 'youtube_skip_ad')
    assert.equal(skipBg.allowBackgroundTab, true)

    const skipActive = matchFastPath('skip ad')
    assert.ok(skipActive && skipActive.kind === 'youtube_skip_ad')
    assert.equal(skipActive.allowBackgroundTab, false)
  })

  it('matches direct web-app open commands with 0 tokens', () => {
    const gdrive = matchFastPath('open google drive')
    assert.ok(gdrive && gdrive.kind === 'browser_open')
    assert.equal(gdrive.target, 'https://drive.google.com/drive/home')

    const gdriveHi = matchFastPath('google drive kholo')
    assert.ok(gdriveHi && gdriveHi.kind === 'browser_open')
    assert.equal(gdriveHi.target, 'https://drive.google.com/drive/home')

    const gmail = matchFastPath('open gmail')
    assert.ok(gmail && gmail.kind === 'browser_open')
    assert.equal(gmail.target, 'https://mail.google.com')
  })

  it('matches click-text commands and skips timestamps', () => {
    const click = matchFastPath('click Settings')
    assert.ok(click && click.kind === 'browser_click_text')
    assert.equal(click.query, 'Settings')

    assert.equal(matchFastPath('click 1:25'), null)
  })
})
