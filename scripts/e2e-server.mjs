// E2E 用的服务启动器：先把库文件清空，再按生产方式启动构建产物。
//
// 为什么要单独一个入口，而不是在 playwright.config.ts 里删库：
// Playwright 会把配置文件在主进程和 worker 进程里各加载一次。把「删库」写在配置顶层，
// worker 那次加载会把主进程刚交给服务进程的库文件从磁盘上抹掉——服务手里的 inode 还开着，
// 表也建出来了，可后续写库就开始报 `attempt to write a readonly database`（SQLite 1032），
// 表现为「注册按钮点了没反应」，非常难查。删库必须只发生一次，而且要在服务启动之前。
import fs from 'node:fs'
import path from 'node:path'

const url = process.env.DATABASE_URL ?? ''
const dbPath = url.startsWith('file:') ? url.slice('file:'.length) : url
if (!dbPath) {
  console.error('[e2e] 缺少 DATABASE_URL，无法准备空库')
  process.exit(1)
}

fs.mkdirSync(path.dirname(dbPath), { recursive: true })
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  fs.rmSync(dbPath + suffix, { force: true })
}

// 以 CJS 方式加载 standalone 产物（它是打包后的 CommonJS，用 import() 也能拿到副作用）
await import(path.resolve('.next/standalone/server.js'))
