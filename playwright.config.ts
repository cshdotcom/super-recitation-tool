import { defineConfig, devices } from '@playwright/test'
import path from 'node:path'

// 浏览器端 E2E：跑的是真实构建产物（.next/standalone），不是 dev server。
// 数据库用仓库内临时文件，globalSetup 会先删掉，保证「首次注册」这条路径可测。
const PORT = Number(process.env.E2E_PORT ?? 3210)
// 每次运行都用独立库文件：不依赖 globalSetup 与 webServer 的启动先后顺序，
// 也不可能被上一次跑剩下的账号带到「登录模式」里。
const RUN_STAMP = `${process.pid}-${Date.now()}`
const DB_PATH = path.join(process.cwd(), 'tests', 'e2e', '.data', `e2e-${RUN_STAMP}.db`)
process.env.E2E_DB_PATH = DB_PATH

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 420, height: 900 },
    // 本机直接用系统 chromium；CI 里用 playwright 自己装的
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'mobile-chromium', use: { ...devices['Pixel 5'] } }],
  webServer: {
    command: 'node .next/standalone/server.js',
    // 用会读库的接口做就绪探针：/api/version 不碰数据库，会在建表完成前误判「已就绪」
    url: `http://127.0.0.1:${PORT}/api/auth/me`,
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      NODE_ENV: 'production',
      DATABASE_URL: `file:${DB_PATH}`,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
})
