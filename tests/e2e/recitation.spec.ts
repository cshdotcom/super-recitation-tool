// 真实浏览器的核心链路测试：登录/注册、页面渲染、建卡保存、草稿抗刷新、错误提示卫生。
//
// 这层补的是 CI 里一直缺的东西——前面 22 条接口测试证明「后端说得对」，
// 这里证明「用户在浏览器里点得下去、看得见东西、刷新不丢」。
import { expect, test, type Page } from '@playwright/test'

const USER = 'e2e_user'
const PASS = 'e2e_pass_123'
const CARD_TITLE = 'E2E 静夜思'

/** 首次进站是注册页，之后是登录页；两种状态都能进首页。 */
async function loginOrRegister(page: Page): Promise<void> {
  await page.goto('/login')
  const registerBtn = page.getByRole('button', { name: '注册并开始使用' })
  if ((await registerBtn.count()) > 0) {
    await page.fill('input[placeholder="2-24 个字符"]', USER)
    await page.locator('input[type=password]').nth(0).fill(PASS)
    await page.locator('input[type=password]').nth(1).fill(PASS)
    await registerBtn.click()
  } else {
    await page.fill('#login-username', USER)
    await page.fill('#login-password', PASS)
    await page.getByRole('button', { name: '登录' }).click()
  }
  // SPA 用 router.replace 换页，不会触发 load 事件；waitForURL 会干等到超时，
  // 这里直接轮询 location + 断言首页元素。
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), undefined, {
    timeout: 20000,
  })
  await expect(page.getByText('背书吧').first()).toBeVisible()
}

/** 从首页「+」进新建编辑器。 */
async function openNewEditor(page: Page): Promise<void> {
  await page.locator('button').filter({ has: page.locator('svg.lucide-plus') }).first().click()
  await page.getByText('直接输入内容').click()
  await expect(page.getByRole('button', { name: '完成' })).toBeVisible()
}

test.describe.serial('核心链路', () => {
  test('登录页可服务并完成账号初始化', async ({ page }) => {
    await page.goto('/login')
    await expect(page).toHaveTitle(/背书/)
    await expect(page.getByText('AI 挖空 · AI 出题 · TTS 朗读 · 语音识别')).toBeVisible()
    await loginOrRegister(page)
    // 空库首页应给出明确空态，而不是白屏
    await expect(page.getByText(/这里还没有背书卡|未命名/).first()).toBeVisible()
    await page.screenshot({ path: 'test-results/home.png', fullPage: false })
  })

  test('新建卡片 → 输入正文 → 完成 → 首页出现并能进入阅读', async ({ page }) => {
    await loginOrRegister(page)
    await openNewEditor(page)

    // 先写标题再写正文：列表只显示标题，正文不参与列表渲染
    await page.fill('input[placeholder="输入材料标题"]', CARD_TITLE)
    await page.locator('textarea').last().fill('床前明月光，疑是地上霜。')
    await page.getByRole('button', { name: '完成' }).click()

    await expect(page.getByText(/已创建背书卡|已保存/).first()).toBeVisible({ timeout: 15000 })
    await page.waitForTimeout(1200)

    // 卡确实落库了：刷新后仍在列表里
    await page.goto('/')
    await expect(page.getByText(CARD_TITLE).first()).toBeVisible({ timeout: 15000 })
    await page.screenshot({ path: 'test-results/card-list.png' })

    // 点开能进阅读/详情
    await page.getByText(CARD_TITLE).first().click()
    await expect(page.getByText('床前明月光，疑是地上霜。').first()).toBeVisible({ timeout: 15000 })
    await page.screenshot({ path: 'test-results/reader.png' })
  })

  test('新卡草稿在刷新后不丢', async ({ page }) => {
    await loginOrRegister(page)
    await openNewEditor(page)

    const body = page.locator('textarea').last()
    const draft = '草稿保护：夜来风雨声，花落知多少。'
    await body.fill(draft)
    // 等 800ms 防抖写入本地草稿
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => window.localStorage.getItem('sb-editor-draft-v1'))).toContain('夜来风雨声')

    await page.reload()
    await expect(page.getByRole('button', { name: '完成' })).toBeVisible({ timeout: 15000 })
    const values = await page.locator('textarea').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))
    expect(values.some((v) => v.includes('夜来风雨声'))).toBe(true)
    await page.screenshot({ path: 'test-results/draft-restored.png' })
  })

  test('错误口令给中文提示且不泄漏内部实现', async ({ page }) => {
    await page.goto('/login')
    await page.fill('#login-username', USER)
    await page.fill('#login-password', 'wrong_pass_999')
    await page.getByRole('button', { name: '登录' }).click()

    await expect(page.getByText(/密码|口令|失败|错误/).first()).toBeVisible({ timeout: 15000 })
    const text = await page.locator('body').innerText()
    for (const leak of ['prisma', 'Invalid `', 'at Object.', '/home/', 'ECONNREFUSED', 'main.Account']) {
      expect(text).not.toContain(leak)
    }
  })
})
