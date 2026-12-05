// 区块标题（AI 生成标题的「按块」版本）纯逻辑。
// 服务端把模型返回的多行文本交给 parseChunkTitles 清洗成与区块一一对应的标题数组；
// 模型少给/多给时按区块数量对齐（多截断、少补空），永不抛错。

/** 去掉序号、引号、尾标点，压成一行。 */
export function cleanTitleLine(raw: string): string {
  return (raw || '')
    .replace(/^\s*(?:第\s*\d+\s*[块段条]?|\d+\s*[.、)）]?)\s*[：:、.．-]?\s*/, '')
    .replace(/^["“『「'‘]+|["”』」'’]+$/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[。；;，,、]+$/g, '')
    .trim()
    .slice(0, 30)
}

/** 模型输出 → 与 count 对齐的标题数组（解析不出的位置留空，由前端回退首句）。 */
export function parseChunkTitles(raw: string, count: number): string[] {
  const n = Math.max(0, Math.floor(count))
  if (n === 0) return []
  const lines = (raw || '')
    .split(/\r?\n/)
    .map(cleanTitleLine)
    .filter((s) => s.length > 0)
  return Array.from({ length: n }, (_, i) => lines[i] ?? '')
}

/** 模型没给标题时的兜底：取该块第一句的前若干字。 */
export function fallbackChunkTitle(text: string): string {
  const flat = (text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const first = flat.split(/(?<=[。！？!?；;])/)[0] ?? flat
  const t = first.trim().replace(/[。！？!?；;，,、]+$/, '')
  return (t.length > 18 ? `${t.slice(0, 18)}…` : t).slice(0, 30)
}
