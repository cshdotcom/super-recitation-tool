// 回归保护：standalone 产物在「完全空库」上必须能自己把表建出来。
//
// 这条链路以前没有任何测试兜底：产物解压到干净机器、忘记 prisma db push，
// 页面能开但注册/建卡全 500，用户只能看到「服务暂时不可用」。
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SERVER = path.join(ROOT, '.next/standalone/server.js')
const PORT = Number(process.env.FRESH_DB_PORT ?? 3411)
const BASE = `http://127.0.0.1:${PORT}`

let server: ChildProcess | null = null
let dbDir = ''

async function waitReady(timeoutMs = 40000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/version`)
      if (res.ok) return
    } catch {
      /* not up yet */
    }
    await Bun.sleep(400)
  }
  throw new Error('服务器未在限定时间内就绪')
}

describe('空库首启', () => {
  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('缺少 .next/standalone/server.js，请先 bun run build')
    dbDir = mkdtempSync(path.join(tmpdir(), 'srt-fresh-'))
    // 注意：这里刻意不跑 prisma db push，模拟「用户直接解压启动」
    server = spawn(process.env.NODE_BIN ?? 'node', [SERVER], {
      cwd: path.join(ROOT, '.next/standalone'),
      env: {
        ...process.env,
        PORT: String(PORT),
        HOSTNAME: '127.0.0.1',
        NODE_ENV: 'production',
        DATABASE_URL: `file:${path.join(dbDir, 'fresh.db')}`,
      },
      stdio: 'ignore',
    })
    await waitReady()
  }, 90000)

  afterAll(() => {
    server?.kill('SIGKILL')
  })

  test('空库也能注册并建卡（自动建表生效）', async () => {
    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'fresh_user', password: 'fresh_pass_123' }),
    })
    expect(reg.status).toBe(201)
    const cookie = (reg.headers.get('set-cookie') ?? '').split(';')[0]

    const card = await fetch(`${BASE}/api/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ title: '空库测试', content: '床前明月光' }),
    })
    expect(card.status).toBe(201)
    const body = (await card.json()) as { id: string }
    expect(typeof body.id).toBe('string')
  }, 30000)
})
