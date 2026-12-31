// 回归保护：DATABASE_URL 指向一个还不存在的目录时，服务必须自己把目录建出来。
//
// 这是上一版「空库首启」覆盖不到的另一种真实部署错误：用户把库指到 /data/db/app.db、
// ./store/app.db 这类尚未创建的目录，Prisma 只会回 `Error code 14: Unable to open the database file`，
// 页面照样能打开，一注册就 500。这里刻意只给路径、不建目录，验证服务能自愈。
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SERVER = path.join(ROOT, '.next/standalone/server.js')
const PORT = Number(process.env.MISSING_DIR_PORT ?? 3412)
const BASE = `http://127.0.0.1:${PORT}`

let server: ChildProcess | null = null
let dbPath = ''

/** 只等到「接口能读库」为止：/api/version 不碰数据库，会在建表完成前就 200。 */
async function waitDbReady(timeoutMs = 45000): Promise<number> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/auth/me`)
      if (res.ok) return res.status
    } catch {
      /* not up yet */
    }
    await Bun.sleep(400)
  }
  throw new Error('服务器未在限定时间内就绪（/api/auth/me 始终不可用）')
}

describe('库目录不存在时能自愈', () => {
  beforeAll(async () => {
    if (!existsSync(SERVER)) throw new Error('缺少 .next/standalone/server.js，请先 bun run build')
    const root = mkdtempSync(path.join(tmpdir(), 'srt-nodir-'))
    // 关键：这两层目录都不创建，交给服务自己补
    dbPath = path.join(root, 'store', 'nested', 'app.db')
    server = spawn(process.env.NODE_BIN ?? 'node', [SERVER], {
      cwd: path.join(ROOT, '.next/standalone'),
      env: {
        ...process.env,
        PORT: String(PORT),
        HOSTNAME: '127.0.0.1',
        NODE_ENV: 'production',
        DATABASE_URL: `file:${dbPath}`,
      },
      stdio: 'ignore',
    })
    await waitDbReady()
  }, 90000)

  afterAll(() => {
    server?.kill('SIGKILL')
  })

  test('服务把缺失的父目录补出来，库文件落在指定路径', () => {
    expect(existsSync(dbPath)).toBe(true)
  })

  test('这种路径下依旧能注册（写库真的可用，不只是能读）', async () => {
    const res = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nodir_user', password: 'nodir_pass_123' }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { account?: { username?: string } }
    expect(body.account?.username).toBe('nodir_user')
  })
})
