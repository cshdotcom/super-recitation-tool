import { mkdirSync } from 'node:fs'
import path from 'node:path'

/** 只保证目录存在；库文件由 playwright.config 生成唯一名，天然是空的。 */
export default function globalSetup(): void {
  mkdirSync(path.join(process.cwd(), 'tests', 'e2e', '.data'), { recursive: true })
}
