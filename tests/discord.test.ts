import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { discordSkills } from '../src/main/agent/skills/discord'
import type { BrowserDriver, BrowserSnapshot } from '../src/main/browser/snapshot'

describe('discord_send_channel server safety', () => {
  it('never sends into an already-open #general chat belonging to a different server', async () => {
    const clicked: number[] = []
    const typed: Array<{ id: number; text: string }> = []
    let stage = 0

    const snapForStage = (): BrowserSnapshot => {
      if (stage === 0) {
        // Already sitting inside Sarvam AI's #general-chat!
        return {
          title: 'Discord | #general-chat | Sarvam AI',
          url: 'https://discord.com/channels/111/222',
          scrollY: 0,
          scrollMax: 0,
          items: [
            '[1] textbox "Message #general-chat"',
            '[2] treeitem "Sarvam AI" selected',
            '[3] treeitem "anonymousties"'
          ]
        }
      }
      if (stage === 1) {
        // After clicking anonymousties server icon
        return {
          title: 'Discord | anonymousties',
          url: 'https://discord.com/channels/999/888',
          scrollY: 0,
          scrollMax: 0,
          items: [
            '[10] link "general (text channel)"',
            '[2] treeitem "Sarvam AI"',
            '[3] treeitem "anonymousties" selected'
          ]
        }
      }
      return {
        title: 'Discord | #general | anonymousties',
        url: 'https://discord.com/channels/999/777',
        scrollY: 0,
        scrollMax: 0,
        items: ['[20] textbox "Message #general"']
      }
    }

    const driver: BrowserDriver = {
      async open() {
        return snapForStage()
      },
      async newTab() {
        return snapForStage()
      },
      async listTabs() {
        return { active: 1, tabs: [{ id: 1, url: 'https://discord.com/channels/111/222', title: 'Discord' }] }
      },
      async switchTab() {
        return snapForStage()
      },
      async closeTab(tabId = 1) {
        return { closedId: tabId }
      },
      async snapshot() {
        return snapForStage()
      },
      async readText() {
        return ''
      },
      async evalInPage<T = unknown>() {
        return null as T
      },
      async click(id) {
        clicked.push(id)
        if (id === 3) stage = 1
        if (id === 10) stage = 2
        return snapForStage()
      },
      async type(id, text) {
        typed.push({ id, text })
        return snapForStage()
      },
      async pressKey() {
        return snapForStage()
      },
      async scroll() {
        return snapForStage()
      },
      async autoScroll() {
        return { active: false }
      },
      async history() {
        return snapForStage()
      },
      formatSnapshot(s) {
        return `${s.title}\n${s.url}`
      }
    }

    const res = await discordSkills.discord_send_channel.run(
      { server: 'anonymousties', channel: 'general', message: 'hello' },
      {
        browser: driver,
        onApproval: async () => true
      }
    )

    assert.equal(res.ok, true)
    assert.deepEqual(clicked, [3, 10], 'Must click anonymousties server [3] then #general [10]')
    assert.deepEqual(typed, [{ id: 20, text: 'hello' }], 'Must type into anonymousties textbox [20], NOT Sarvam [1]')
  })
})
