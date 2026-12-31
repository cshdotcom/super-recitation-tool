// 首启建库：让「解压 → node server.js」真的能用。
//
// 背景：standalone 产物默认不自带 Prisma CLI，用户若没先跑 `prisma db push`，
// 所有需要数据库的接口都会 500（页面能开、登录不了），这是最容易劝退人的一种「劣质感」。
//
// 做法：服务启动时探一次表在不在；缺失就按 prisma/schema.sql（构建时从 schema.prisma 生成的
// 同一份 DDL）建表。已经初始化过的库只多一条 SELECT，不会重复改结构。
// 端口告急时可用 DB_AUTOINIT=0 关掉，恢复「外部负责迁移」的老行为。
import fs from 'node:fs'
import path from 'node:path'
import { db } from '@/lib/db'

let done = false

/** 把 schema.sql 切成可单独执行的语句（去掉注释与空行，按分号切）。 */
function splitStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * SQLite 的库文件父目录不存在时，Prisma 只会抛 `Error code 14: Unable to open the database file`，
 * 而且是在每次请求里抛——页面能开、一登录就 500，日志也看不出是「目录没建」。
 * 部署时把 DATABASE_URL 指到 /data/db/app.db 这类还没建出来的目录很常见，
 * 所以这里按 DATABASE_URL 把父目录补出来（只处理本地 file: 协议，内存库与远端连接跳过）。
 */
function ensureDatabaseDir(): void {
  const url = process.env.DATABASE_URL ?? ''
  if (!url.startsWith('file:')) return
  const raw = url.slice('file:'.length).split('?')[0]
  if (!raw || raw === ':memory:') return
  // Prisma 对相对路径的解析基准随运行方式变化，绝对路径也照样能建，这里只补目录、不改路径
  const dbFile = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw)
  const dir = path.dirname(dbFile)
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (err) {
    console.warn(`[db-bootstrap] 无法创建数据库目录 ${dir}：`, err)
  }
}

function schemaPath(): string[] {
  // standalone 里 cwd 就是产物根；源码运行时 cwd 是仓库根
  return [
    path.join(process.cwd(), 'prisma', 'schema.sql'),
    path.join(process.cwd(), '..', 'prisma', 'schema.sql'),
  ]
}

export async function ensureDatabaseSchema(): Promise<void> {
  if (done) return
  done = true
  if (process.env.DB_AUTOINIT === '0') return
  // 建表之前先保证库文件放得下：否则后面每条语句都会栽在同一个「打不开数据库文件」上
  ensureDatabaseDir()

  try {
    // 探一张必然存在的表；能查通就说明库已初始化
    await db.$queryRawUnsafe('SELECT 1 FROM "Account" LIMIT 1')
    return
  } catch {
    // 表不存在（或库文件刚建出来是空的），继续往下建
  }

  const file = schemaPath().find((p) => fs.existsSync(p))
  if (!file) {
    console.warn('[db-bootstrap] 未找到 prisma/schema.sql，跳过自动建库')
    return
  }

  const sql = fs.readFileSync(file, 'utf8')
  const statements = splitStatements(sql)
  console.info(`[db-bootstrap] 首次启动，按 ${statements.length} 条语句初始化数据库`)
  for (const stmt of statements) {
    try {
      await db.$executeRawUnsafe(stmt)
    } catch (err) {
      // 并发启动或多实例时可能已被别的进程建好，只在真正失败时抛出
      const msg = err instanceof Error ? err.message : String(err)
      if (/already exists/i.test(msg)) continue
      throw err
    }
  }
  console.info('[db-bootstrap] 数据库初始化完成')
}
