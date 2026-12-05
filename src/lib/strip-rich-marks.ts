// 轻量富文本标记清理（纯函数，服务端/客户端均可使用）。
// 单独成文件是为了避免从 'use client' 的 export-utils 导入到 Route Handler。
import { stripRecitationMarks } from './inline-style'

export function stripRichMarks(text: string): string {
  let s = stripRecitationMarks(String(text ?? ''))
  for (let iter = 0; iter < 5; iter++) {
    const before = s
    s = s
      .replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
      .replace(/~~([^~\n]+)~~/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1')
    if (s === before) break
  }
  return s
}
