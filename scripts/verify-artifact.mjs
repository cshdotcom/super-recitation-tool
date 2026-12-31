// 对着「已发布的 tar.gz 解压出来的产物」跑一遍真实浏览器主链路。
// 目的：证明发布出去的东西，不是只在源码目录里能跑。
//
// 用法：
//   解压产物 → 在产物目录里 `DATABASE_URL=file:$PWD/store/app.db PORT=3301 node server.js`
//   然后在仓库里 `BASE=http://127.0.0.1:3301 OUT=<截图目录> node scripts/verify-artifact.mjs`
// 走完注册 → 新建 → 刷新后草稿恢复 → 点完成落库 → 首页可见 → 点开阅读，最后打印 ALL_OK。
import { chromium } from '@playwright/test'

const BASE = process.env.BASE
const OUT = process.env.OUT
const EXPECTED_VERSION = process.env.EXPECT_VERSION ?? ''
// 本机用系统 chromium（/usr/local/bin/chromium），CI 用 playwright 自己装的那份
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const ctx = await b.newContext({ viewport: { width: 420, height: 900 } })
const page = await ctx.newPage()
const log = (...a) => console.log('[verify]', ...a)
page.on('pageerror', (e) => log('[pageerror]', e.message.slice(0, 300)))
page.on('console', (m) => { if (m.type() === 'error') log('[console]', m.text().slice(0, 300)) })
page.on('response', async (r) => {
  if (!r.url().includes('/api/')) return
  if (r.request().method() === 'GET') return
  log('[api]', r.status(), r.request().method(), r.url().replace(/^https?:\/\/[^/]+/, ''), (await r.text().catch(() => '')).slice(0, 160))
})

// 先确认跑的是要发的那个版本：传错包、缓存没更新、下载到旧资产都会在这里露馅
if (EXPECTED_VERSION) {
  const meta = await (await fetch(`${BASE}/api/version`)).json()
  if (meta.version !== EXPECTED_VERSION) {
    throw new Error(`产物版本不符：期望 ${EXPECTED_VERSION}，实际 ${meta.version}`)
  }
  log('版本核对 OK:', meta.version)
}

await page.goto(`${BASE}/login`)
await page.locator('input[placeholder="2-24 个字符"]').waitFor({ timeout: 30000 })
await page.fill('input[placeholder="2-24 个字符"]', 'ui_user')
await page.locator('input[type=password]').nth(0).fill('ui_pass_123')
await page.locator('input[type=password]').nth(1).fill('ui_pass_123')
await page.getByRole('button', { name: '注册并开始使用' }).click()
await page.waitForFunction(() => !location.pathname.startsWith('/login'), undefined, { timeout: 30000 })
log('注册并进入首页 OK')

await page.locator('button').filter({ has: page.locator('svg.lucide-plus') }).first().click()
await page.getByText('直接输入内容').click()
await page.getByRole('button', { name: '完成' }).waitFor()
await page.fill('input[placeholder="输入材料标题"]', '产物核验 · 静夜思')
await page.locator('textarea').last().fill('床前明月光，疑是地上霜。举头望明月，低头思故乡。')
log('编辑器已填标题与正文')

// 先测草稿：刷新后应当自动回到编辑器且正文还在
await page.waitForTimeout(1200)
await page.reload()
await page.getByRole('button', { name: '完成' }).waitFor({ timeout: 30000 })
const vals = await page.locator('textarea').evaluateAll((els) => els.map((e) => e.value))
if (!vals.some((v) => v.includes('低头思故乡'))) throw new Error('草稿未恢复')
log('刷新后草稿恢复 OK')
await page.screenshot({ path: `${OUT}/产物-草稿恢复.png` })

await page.getByRole('button', { name: '完成' }).click()
await page.waitForTimeout(2500)
log('完成按钮点击后 location=', new URL(page.url()).pathname)
log('page text=', (await page.locator('body').innerText()).slice(0, 220).replace(/\n/g, ' | '))
await page.screenshot({ path: `${OUT}/产物-点击完成后.png` })
await page.goto(`${BASE}/`)
await page.getByText('产物核验 · 静夜思').first().waitFor({ timeout: 30000 })
log('卡片已落库并出现在首页')
await page.screenshot({ path: `${OUT}/产物-首页列表.png` })

await page.getByText('产物核验 · 静夜思').first().click()
await page.getByText(/床前明月光/).first().waitFor({ timeout: 30000 })
log('点开能进入阅读页并显示正文')
await page.screenshot({ path: `${OUT}/产物-阅读页.png` })

await b.close()
log('ALL_OK')
