import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  isValidDriveFileId,
  runGdriveListFiles,
  runGdriveOpenFile,
  scoreDriveEntry,
  type DriveEntry
} from '../src/main/agent/skills/gdrive'
import { executeTool } from '../src/main/agent/tools'
import type { BrowserDriver, BrowserSnapshot } from '../src/main/browser/snapshot'
import type { AtspiClient } from '../src/main/desktop/atspi'

function makeMockDriveBrowser(
  items: DriveEntry[],
  opts?: { state?: 'ready' | 'login' | 'not_drive'; videoPaused?: boolean }
): { driver: BrowserDriver; opened: string[] } {
  const opened: string[] = []
  const snap: BrowserSnapshot = {
    title: 'Google Drive',
    url: 'https://drive.google.com/drive/home',
    scrollY: 0,
    scrollMax: 0,
    items: []
  }

  const driver: BrowserDriver = {
    async open(target) {
      opened.push(target)
      return { ...snap, url: target }
    },
    async newTab(target) {
      opened.push(target)
      return { ...snap, url: target }
    },
    async listTabs() {
      return { active: 1, tabs: [{ id: 1, url: snap.url, title: snap.title }] }
    },
    async switchTab() {
      return snap
    },
    async closeTab(tabId = 1) {
      return { closedId: tabId }
    },
    async snapshot() {
      return snap
    },
    async readText() {
      return ''
    },
    async evalInPage<T = unknown>(expr: string): Promise<T> {
      if (expr.includes("querySelector('video')")) {
        return { hasVideo: true, paused: opts?.videoPaused ?? false } as T
      }
      return {
        state: opts?.state ?? 'ready',
        url: snap.url,
        items
      } as T
    },
    async click() {
      return snap
    },
    async type() {
      return snap
    },
    async pressKey() {
      return snap
    },
    async scroll() {
      return snap
    },
    async autoScroll() {
      return { active: false }
    },
    async history() {
      return snap
    },
    formatSnapshot(s) {
      return `${s.title}\n${s.url}`
    }
  }

  return { driver, opened }
}

describe('isValidDriveFileId & fake Drive URL guard', () => {
  it('accepts opaque Drive IDs and rejects filenames', () => {
    assert.equal(isValidDriveFileId('1AbCdEfGhIjKlMnOpQrStUvWxYz12345'), true)
    assert.equal(isValidDriveFileId('sarvam-hackathon.mp4'), false)
    assert.equal(isValidDriveFileId('notes.pdf'), false)
    assert.equal(isValidDriveFileId('short'), false)
  })

  it('blocks hallucinated /file/d/<filename>/preview URLs in browser_open', async () => {
    const mock = makeMockDriveBrowser([])
    const out = await executeTool(
      'browser_open',
      { target: 'https://drive.google.com/file/d/sarvam-hackathon.mp4/preview' },
      {
        activeBrowser: mock.driver,
        atspi: {} as AtspiClient,
        getLastUrl: () => '',
        setLastUrl: () => {}
      }
    )
    assert.match(out, /ERROR: Invalid Google Drive\/Docs ID/i)
    assert.match(out, /gdrive_open_file/)
    assert.equal(mock.opened.length, 0)

    const outDocs = await executeTool(
      'browser_open',
      { target: 'https://docs.google.com/document/d/this-file-editable-leave-mesaage-please/edit' },
      {
        activeBrowser: mock.driver,
        atspi: {} as AtspiClient,
        getLastUrl: () => '',
        setLastUrl: () => {}
      }
    )
    assert.match(outDocs, /ERROR: Invalid Google Drive\/Docs ID/i)
    assert.equal(mock.opened.length, 0)
  })
})

describe('scoreDriveEntry', () => {
  it('matches Hinglish video phrasing to the real video file', () => {
    const video: DriveEntry = {
      id: '1AbCdEfGhIjKlMnOpQrStUvWxYz12345',
      name: 'sarvam-hackathon-demo.mp4',
      kind: 'video',
      modified: 'You opened • 12:47 AM'
    }
    const doc: DriveEntry = {
      id: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa98765',
      name: 'sarvam-notes.pdf',
      kind: 'file',
      modified: ''
    }
    const videoScore = scoreDriveEntry(video, 'vo hackathon wali video')
    const docScore = scoreDriveEntry(doc, 'vo hackathon wali video')
    assert.ok(videoScore > docScore)
  })
})

describe('runGdriveListFiles & runGdriveOpenFile', () => {
  it('lists real Drive files cleanly', async () => {
    const mock = makeMockDriveBrowser([
      {
        id: '1AbCdEfGhIjKlMnOpQrStUvWxYz12345',
        name: 'sarvam-hackathon-demo.mp4',
        kind: 'video',
        modified: '12:47 AM'
      }
    ])
    const res = await runGdriveListFiles(mock.driver)
    assert.equal(res.ok, true)
    assert.match(res.message, /sarvam-hackathon-demo\.mp4 \[video\]/)
  })

  it('opens matching video by real data-id preview URL and plays it', async () => {
    const mock = makeMockDriveBrowser([
      {
        id: '1AbCdEfGhIjKlMnOpQrStUvWxYz12345',
        name: 'sarvam-hackathon-demo.mp4',
        kind: 'video',
        modified: '12:47 AM'
      }
    ])
    const res = await runGdriveOpenFile(mock.driver, 'vo hackathon wali video')
    assert.equal(res.ok, true)
    assert.deepEqual(mock.opened, [
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz12345/preview'
    ])
    assert.match(res.message, /Playing "sarvam-hackathon-demo\.mp4"/)
  })

  it('returns files inside an opened folder directly in 1 step', async () => {
    const folderId = '1VkPYL5e0q_GJlGV-0w6rqwr96sYDqu_b'
    let evalCount = 0
    const mock = makeMockDriveBrowser([])
    mock.driver.evalInPage = async <T = unknown>(): Promise<T> => {
      evalCount++
      if (evalCount === 1) {
        return {
          state: 'ready',
          url: 'https://drive.google.com/drive/home',
          items: [{ id: folderId, name: 'SarvamHackathon', kind: 'folder', modified: '' }]
        } as T
      }
      return {
        state: 'ready',
        url: `https://drive.google.com/drive/folders/${folderId}`,
        items: [
          { id: '1AbCdEfGhIjKlMnOpQrStUvWxYz11111', name: 'read.txt', kind: 'file', modified: '' },
          { id: '1AbCdEfGhIjKlMnOpQrStUvWxYz22222', name: 'sarvam-hackathon.mp4', kind: 'video', modified: '' },
          { id: '1AbCdEfGhIjKlMnOpQrStUvWxYz33333', name: 'this-file-editable', kind: 'file', modified: '' }
        ]
      } as T
    }
    const res = await runGdriveOpenFile(mock.driver, 'SarvamHackathon')
    assert.equal(res.ok, true)
    assert.deepEqual(mock.opened, [`https://drive.google.com/drive/folders/${folderId}`])
    assert.match(res.message, /Inside \(3 items\)/)
    assert.match(res.message, /read\.txt/)
    assert.match(res.message, /sarvam-hackathon\.mp4/)
    assert.match(res.message, /this-file-editable/)
  })

  it('reads text file content directly when opening read.txt', async () => {
    const fileId = '1IlnbEQM4dO6qI53ENOvVPUhyl4MTSvuZ'
    let evalCount = 0
    const mock = makeMockDriveBrowser([])
    mock.driver.evalInPage = async <T = unknown>(): Promise<T> => {
      evalCount++
      if (evalCount === 1) {
        return {
          state: 'ready',
          url: 'https://drive.google.com/drive/folders/1VkPYL5e0q_GJlGV-0w6rqwr96sYDqu_b',
          items: [{ id: fileId, name: 'read.txt', kind: 'text', modified: '' }]
        } as T
      }
      return 'still working....' as T
    }
    const res = await runGdriveOpenFile(mock.driver, 'read.txt')
    assert.equal(res.ok, true)
    assert.deepEqual(mock.opened, [`https://drive.google.com/file/d/${fileId}/preview`])
    assert.match(res.message, /still working\.\.\.\./)
  })

  it('opens Google Docs via mobilebasic and returns plain text content', async () => {
    const docId = '1ZljASlxDwY41SusBKCTI2KEIB-nKnX7f-UdKVcBAszA'
    let evalCount = 0
    const mock = makeMockDriveBrowser([])
    mock.driver.evalInPage = async <T = unknown>(): Promise<T> => {
      evalCount++
      if (evalCount === 1) {
        return {
          state: 'ready',
          url: 'https://drive.google.com/drive/folders/1VkPYL5e0q_GJlGV-0w6rqwr96sYDqu_b',
          items: [{ id: docId, name: 'this-file-editable-leave-mesaage-please', kind: 'doc', modified: '' }]
        } as T
      }
      return 'Hello from Google Doc!' as T
    }
    const res = await runGdriveOpenFile(mock.driver, 'this-file-editable-leave-mesaage-please')
    assert.equal(res.ok, true)
    assert.deepEqual(mock.opened, [`https://docs.google.com/document/d/${docId}/mobilebasic`])
    assert.match(res.message, /Hello from Google Doc!/)
  })

  it('reports login required honestly', async () => {
    const mock = makeMockDriveBrowser([], { state: 'login' })
    const res = await runGdriveOpenFile(mock.driver, 'hackathon')
    assert.equal(res.ok, false)
    assert.match(res.message, /Login required/i)
  })
})
