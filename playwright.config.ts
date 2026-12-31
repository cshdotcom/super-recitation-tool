import { defineConfig, devices } from '@playwright/test'
import path from 'node:path'

// 浏览器端 E2E：跑的是真实构建产物（.next/standalone），不是 dev server。
// 数据库文件固定一个路径，每次由 scripts/e2e-server.mjs 在服务启动前清空（详见该文件里的说明）。
const PORT = Number(process.env.E2E_PORT ?? 3210)
const DB_PATH = path.join(process.cwd(), 'tests', 'e2e', '.data', 'e2e.db')

export default defineConfig({
  testDir: './tests/e2e',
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
    command: 'node scripts/e2e-server.mjs',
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
