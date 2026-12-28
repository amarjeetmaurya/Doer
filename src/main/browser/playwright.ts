import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import {
  READ_JS,
  READ_LIMIT,
  SNAPSHOT_JS,
  formatSnapshot,
  normalizeUrl,
  type BrowserDriver,
  type BrowserSnapshot
} from './snapshot'

export { READ_JS, SNAPSHOT_JS, normalizeUrl, type BrowserDriver, type BrowserSnapshot }

export class BrowserController implements BrowserDriver {
  private browser: Browser | null = null
  private context: BrowserContext | null = null
  private page: Page | null = null

  async ensurePage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page

    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({
        headless: false,
        args: ['--no-first-run', '--no-default-browser-check']
      })
    }
    if (!this.context) {
      this.context = await this.browser.newContext({ viewport: null })
    }
    this.page = await this.context.newPage()
    return this.page
  }

  async open(target: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    const url = normalizeUrl(target)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForTimeout(1200)
    return this.snapshot()
  }

  async newTab(target: string): Promise<BrowserSnapshot> {
    await this.ensurePage()
    const ctx = this.context
    if (!ctx) {
      throw new Error('Browser context was not initialized.')
    }
    this.page = await ctx.newPage()
    const url = normalizeUrl(target)
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await this.page.waitForTimeout(1200)
    return this.snapshot()
  }

  async listTabs(): Promise<{ active: number; tabs: Array<{ id: number; title?: string; url?: string }> }> {
    const page = await this.ensurePage()
    const pages = this.context?.pages() ?? [page]
    const tabs = await Promise.all(
      pages.map(async (p, idx) => ({
        id: idx,
        title: await p.title().catch(() => ''),
        url: p.url()
      }))
    )
    return { active: Math.max(0, pages.indexOf(page)), tabs }
  }

  async switchTab(tabId: number): Promise<BrowserSnapshot> {
    await this.ensurePage()
    const pages = this.context?.pages() ?? []
    const target = pages[tabId]
    if (!target) throw new Error(`Tab [${tabId}] not found.`)
    this.page = target
    await target.bringToFront()
    return this.snapshot()
  }

  async closeTab(tabId?: number): Promise<{ closedId: number }> {
    const page = await this.ensurePage()
    const pages = this.context?.pages() ?? [page]
    const targetIdx = tabId !== undefined ? tabId : Math.max(0, pages.indexOf(page))
    const target = pages[targetIdx]
    if (!target) throw new Error(`Tab [${targetIdx}] not found.`)
    await target.close()
    const remaining = this.context?.pages() ?? []
    this.page = remaining.length > 0 ? remaining[remaining.length - 1] : null
    return { closedId: targetIdx }
  }

  async snapshot(): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = (await page.evaluate(SNAPSHOT_JS)) as BrowserSnapshot | undefined
        if (!result || typeof result.url !== 'string') {
          throw new Error('Snapshot returned empty result.')
        }
        return result
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (attempt === 0 && msg.includes('Execution context was destroyed')) {
          await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
          await page.waitForTimeout(500)
          continue
        }
        throw err
      }
    }
    throw new Error('Failed to capture browser snapshot.')
  }

  async readText(): Promise<string> {
    const page = await this.ensurePage()
    const text = String(await page.evaluate(READ_JS))
    return text.slice(0, READ_LIMIT)
  }

  async evalInPage<T = unknown>(expression: string): Promise<T> {
    const page = await this.ensurePage()
    return (await page.evaluate(expression)) as T
  }

  async click(elementId: number): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    const locator = page.locator(`[data-doer-id="${elementId}"]`).first()
    if ((await locator.count()) === 0) {
      throw new Error(`Element [${elementId}] not found. Call browser_snapshot first.`)
    }
    await locator.click({ timeout: 8000 })
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(300)
    return this.snapshot()
  }

  async type(elementId: number, text: string, pressEnter = false): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    const locator = page.locator(`[data-doer-id="${elementId}"]`).first()
    if ((await locator.count()) === 0) {
      throw new Error(`Element [${elementId}] not found. Call browser_snapshot first.`)
    }
    const inputType = await locator.getAttribute('type')
    if (inputType?.toLowerCase() === 'password') {
      throw new Error('Refusing to type into a password field.')
    }
    await locator.fill(text, { timeout: 8000 })
    if (pressEnter) {
      await locator.press('Enter')
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(400)
    }
    return this.snapshot()
  }

  async pressKey(key: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    await page.keyboard.press(key)
    await page.waitForTimeout(250)
    return this.snapshot()
  }

  async scroll(direction: 'down' | 'up' = 'down', amount = 600): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    const delta = direction === 'down' ? amount : -amount
    await page.evaluate((y) => window.scrollBy({ top: y, behavior: 'smooth' }), delta)
    await page.waitForTimeout(450)
    return this.snapshot()
  }

  async autoScroll(
    mode: 'start' | 'slower' | 'faster' | 'stop',
    speed = 2.5,
    direction: 'down' | 'up' = 'down'
  ): Promise<{ active: boolean; speed?: number }> {
    const page = await this.ensurePage()
    if (mode === 'stop') {
      await page.evaluate(() => {
        const w = window as unknown as { __doerScroll?: { active: boolean; raf?: number } }
        if (w.__doerScroll) {
          w.__doerScroll.active = false
          if (w.__doerScroll.raf) cancelAnimationFrame(w.__doerScroll.raf)
        }
      })
      return { active: false }
    }
    const dir = direction === 'up' ? -1 : 1
    return await page.evaluate(
      ({ m, s, d }) => {
        const w = window as unknown as {
          __doerScroll?: { active: boolean; raf: number; speed: number; dir: number; acc: number }
        }
        const st = w.__doerScroll ?? { active: false, raf: 0, speed: s, dir: d, acc: 0 }
        if (m === 'slower') {
          st.speed = st.active ? Math.max(0.25, Number((st.speed * 0.6).toFixed(2))) : 1.0
          if (!st.active) st.dir = d
        } else if (m === 'faster') {
          st.speed = st.active ? Math.min(20, Number((st.speed * 1.5).toFixed(2))) : 5.0
          if (!st.active) st.dir = d
        } else {
          st.speed = s
          st.dir = d
        }
        w.__doerScroll = st
        if (st.active) return { active: true, speed: st.speed }
        st.active = true
        st.acc = 0
        const step = (): void => {
          if (!st.active) return
          st.acc += st.speed
          const px = Math.trunc(st.acc)
          if (px >= 1) {
            st.acc -= px
            window.scrollBy({ top: px * st.dir, behavior: 'instant' })
          }
          const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
          const atTop = window.scrollY <= 0
          if ((st.dir > 0 && atBottom) || (st.dir < 0 && atTop)) {
            st.active = false
            return
          }
          st.raf = requestAnimationFrame(step)
        }
        st.raf = requestAnimationFrame(step)
        return { active: true, speed: st.speed }
      },
      { m: mode, s: speed, d: dir }
    )
  }

  async history(action: 'back' | 'forward' | 'reload'): Promise<BrowserSnapshot> {
    const page = await this.ensurePage()
    if (action === 'back') await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {})
    else if (action === 'forward') await page.goForward({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {})
    else await page.reload({ waitUntil: 'domcontentloaded', timeout: 10000 })
    await page.waitForTimeout(500)
    return this.snapshot()
  }

  formatSnapshot(snap: BrowserSnapshot): string {
    return formatSnapshot(snap)
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => {})
    this.browser = null
    this.context = null
    this.page = null
  }
}
