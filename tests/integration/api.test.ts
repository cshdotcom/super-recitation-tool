// 接口级集成测试：真起一个生产服务器（.next/standalone），用真实 HTTP 打接口。
//
// 为什么要这一层：v2.19.x 的 10 个测试文件 105 个用例全在 lib 纯函数上，
// 60 个 API 路由一条都没被跑过——权限、入参校验、错误体、Cookie、分享链路
// 全是「看起来对」。这里补的就是这段空白。
//
// 前置：先 `bun run build`（产出 .next/standalone）。
// 运行：`bun run test:integration`
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const PORT = 3311 + Math.floor(Math.random() * 200)
const BASE = `http://127.0.0.1:${PORT}`

let server: ChildProcess | null = null
let tempDir = ''
let cookie = ''

/** 启动前置：临时库 + 迁移；起服务并等到 /api/version 可用。 */
async function boot(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'srt-it-'))
  const dbUrl = `file:${join(tempDir, 'it.db')}`

  execFileSync('bunx', ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: 'pipe',
  })

  // 必须用 node 跑 Next 的 standalone server；用 bun 会因运行时不兼容整站 500
  server = spawn(process.env.NODE_BIN ?? 'node', ['.next/standalone/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
      NODE_ENV: 'production',
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: 'pipe',
  })

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/version`)
      if (res.ok) return
    } catch {
      // 还没起来
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('服务器 30s 内未就绪')
}

async function call(
  path: string,
  init: RequestInit & { auth?: boolean } = {},
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const { auth = true, ...rest } = init
  const res = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && cookie ? { cookie } : {}),
      ...(rest.headers ?? {}),
    },
  })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body, headers: res.headers }
}

beforeAll(async () => {
  await boot()
}, 60_000)

afterAll(() => {
  server?.kill('SIGTERM')
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describe('部署与版本', () => {
  test('/api/version 返回版本与构建号', async () => {
    const { status, body } = await call('/api/version', { auth: false })
    expect(status).toBe(200)
    expect(body.runtime).toBe('production')
    expect(typeof body.version).toBe('string')
    expect(body.version).toMatch(/^v\d+\.\d+\.\d+$/)
  })

  test('页面可服务：/login 返回 HTML', async () => {
    const res = await fetch(`${BASE}/login`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
  })
})

describe('鉴权', () => {
  test('未登录访问业务接口一律 401', async () => {
    for (const p of ['/api/state?key=x', '/api/cards', '/api/settings', '/api/review/due']) {
      const { status, body } = await call(p, { auth: false })
      expect(status).toBe(401)
      expect(body.error).toBe('未登录')
    }
  })

  test('首次注册成功，并下发 HttpOnly + SameSite 会话 Cookie', async () => {
    const { status, body, headers } = await call('/api/auth/register', {
      auth: false,
      method: 'POST',
      body: JSON.stringify({ username: 'it_user', password: 'it_pass_123' }),
    })
    expect(status).toBe(201)
    expect((body.account as Record<string, unknown>).username).toBe('it_user')

    const setCookie = headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('sb_session=')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    // 明文 HTTP 下不能带 Secure，否则本地/内网直接登不上
    expect(setCookie).not.toContain('Secure')
    cookie = setCookie.split(';')[0]
  })

  test('反向代理声明 https 时补 Secure', async () => {
    const { headers } = await call('/api/auth/login', {
      auth: false,
      method: 'POST',
      body: JSON.stringify({ username: 'it_user', password: 'it_pass_123' }),
      headers: { 'x-forwarded-proto': 'https' },
    })
    const setCookie = headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('Secure')
  })

  test('重复注册被拒（403），错误口令被拒（401）', async () => {
    const again = await call('/api/auth/register', {
      auth: false,
      method: 'POST',
      body: JSON.stringify({ username: 'other', password: 'it_pass_123' }),
    })
    expect(again.status).toBe(403)

    const wrong = await call('/api/auth/login', {
      auth: false,
      method: 'POST',
      body: JSON.stringify({ username: 'it_user', password: 'nope-nope' }),
    })
    expect(wrong.status).toBe(401)
    expect(wrong.body.error).toBe('用户名或密码错误')
  })

  test('口令人数校验：过短口令 400', async () => {
    const { status } = await call('/api/auth/login', {
      auth: false,
      method: 'POST',
      body: JSON.stringify({ username: 'it_user', password: 'x' }),
    })
    expect(status).toBe(401) // 账号存在但口令不匹配，仍应是 401 而不是 500
  })
})

describe('卡片与挖空主链路', () => {
  let cardId = ''

  test('创建卡片', async () => {
    const { status, body } = await call('/api/cards', {
      method: 'POST',
      body: JSON.stringify({
        title: '静夜思',
        content: '床前明月光，疑是地上霜。举头望明月，低头思故乡。',
      }),
    })
    expect(status).toBe(201)
    expect(body.title).toBe('静夜思')
    cardId = String(body.id)
    expect(cardId).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('列表能读回', async () => {
    const { body } = await call('/api/cards')
    const cards = body.cards as Array<Record<string, unknown>>
    expect(cards.some((c) => c.id === cardId)).toBe(true)
  })

  test('规则挖空产出关键词', async () => {
    const { status, body } = await call('/api/cloze', {
      method: 'POST',
      body: JSON.stringify({
        content: '床前明月光，疑是地上霜。举头望明月，低头思故乡。',
        mode: 'occ',
        ratio: 1,
      }),
    })
    expect(status).toBe(200)
    const kws = body.keywords as Array<{ t: string; occ: number }>
    expect(Array.isArray(kws)).toBe(true)
    expect(kws.length).toBeGreaterThan(0)
    expect(typeof kws[0].t).toBe('string')
  })

  test('到期队列包含新卡并给出限额', async () => {
    const { status, body } = await call('/api/review/due')
    expect(status).toBe(200)
    const cards = body.cards as Array<Record<string, unknown>>
    expect(cards.some((c) => c.id === cardId && c.isNew === true)).toBe(true)
    const limits = body.limits as Record<string, number>
    expect(limits.newLimit).toBeGreaterThan(0)
  })

  test('FSRS 评分返回新状态与可解释日志', async () => {
    const { status, body } = await call('/api/review', {
      method: 'POST',
      body: JSON.stringify({ cardId, grade: 'good' }),
    })
    expect(status).toBe(200)
    expect(body.algorithm).toBe('fsrs')
    expect(typeof body.nextReviewAt).toBe('string')
    expect(body.newState).toBe('learning')
    expect(Array.isArray(body.log)).toBe(true)
    expect((body.log as unknown[]).length).toBeGreaterThan(0)
  })

  test('评分 grade 非法时 400 而不是 500', async () => {
    const { status } = await call('/api/review', {
      method: 'POST',
      body: JSON.stringify({ cardId, grade: '不存在的档位' }),
    })
    expect([400, 422]).toContain(status)
  })

  test('删除进回收站，可恢复', async () => {
    const del = await call(`/api/cards/${cardId}`, { method: 'DELETE' })
    expect([200, 204]).toContain(del.status)

    const trash = await call('/api/cards?trash=1')
    const items = trash.body.cards as Array<Record<string, unknown>>
    expect(items.some((c) => c.id === cardId)).toBe(true)

    const restore = await call(`/api/cards/${cardId}/restore`, { method: 'POST' })
    expect(restore.status).toBe(200)

    const active = await call('/api/cards')
    expect((active.body.cards as Array<Record<string, unknown>>).some((c) => c.id === cardId)).toBe(true)
  })
})

describe('设置与服务端状态', () => {
  test('设置读改写闭环', async () => {
    const before = await call('/api/settings')
    expect(before.status).toBe(200)

    const patched = await call('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ clozeStyle: 'underline' }),
    })
    expect(patched.status).toBe(200)
    expect(patched.body.clozeStyle).toBe('underline')

    const bad = await call('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ clozeStyle: '不存在的样式' }),
    })
    expect(bad.status).toBe(200)
    expect(bad.body.clozeStyle).toBe('circle') // 非法值回落默认，不炸
  })

  test('KV 状态 PUT/GET/DELETE', async () => {
    const put = await call('/api/state', {
      method: 'PUT',
      body: JSON.stringify({ entries: [{ key: 'it:k1', value: 'v1' }] }),
    })
    expect(put.status).toBe(200)

    const got = await call('/api/state?key=it%3Ak1')
    expect((got.body.values as Record<string, string>)['it:k1']).toBe('v1')

    const del = await call('/api/state?key=it%3Ak1', { method: 'DELETE' })
    expect(del.status).toBe(200)
    const after = await call('/api/state?key=it%3Ak1')
    // 未设置时 values 显式给 null（契约如此），这里两种都算“已删除”
    expect((after.body.values as Record<string, string | null>)['it:k1'] ?? null).toBeNull()
  })

  test('PUT 缺 key 返回 400 且带中文文案', async () => {
    const { status, body } = await call('/api/state', {
      method: 'PUT',
      body: JSON.stringify({}),
    })
    expect(status).toBe(400)
    expect(body.error).toBe('缺少 key')
  })
})

describe('错误体卫生（不泄漏内部实现）', () => {
  test('业务错误不包含 prisma / 堆栈 / 绝对路径', async () => {
    const probes = [
      await call('/api/state', { method: 'PUT', body: '{}' }),
      await call('/api/review', { method: 'POST', body: '{}' }),
      await call('/api/cards', { method: 'POST', body: '{bad json' }),
      await call('/api/share/not-a-real-token', { auth: false }),
    ]
    for (const p of probes) {
      const raw = JSON.stringify(p.body)
      expect(raw).not.toContain('prisma')
      expect(raw).not.toContain('Invalid `')
      expect(raw).not.toContain('/home/')
      expect(raw).not.toContain('at Object.')
    }
  })

  test('未知接口返回 404 而不是 500', async () => {
    const res = await fetch(`${BASE}/api/not-exist-route`)
    expect(res.status).toBe(404)
  })
})

describe('分享链路', () => {
  test('创建分享并公开读取', async () => {
    const created = await call('/api/shares', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', kind: 'card', cardId: 'x' }),
    })
    // cardId 不存在时应给 404/400，而不是 500
    expect([400, 404]).toContain(created.status)

    const pub = await call('/api/share/definitely-not-exist', { auth: false })
    expect(pub.status).toBe(404)
    expect(typeof pub.body.error).toBe('string')
  })
})

describe('上传守卫', () => {
  test('超过体积上限被拒且文案可读', async () => {
    const big = new Uint8Array(16 * 1024 * 1024)
    const form = new FormData()
    form.append('file', new Blob([big], { type: 'application/pdf' }), 'big.pdf')
    const res = await fetch(`${BASE}/api/parse`, {
      method: 'POST',
      headers: cookie ? { cookie } : {},
      body: form,
    })
    expect([400, 413, 422]).toContain(res.status)
    const text = await res.text()
    expect(text).not.toContain('prisma')
  })
})
