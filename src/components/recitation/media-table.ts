// 富表格数据模型与解析/序列化（纯函数，无 React 依赖，可单测）
// 被 media-edit-dialog.tsx 的表格网格编辑器使用：
//   Markdown 表格 / HTML <table> → RichTableGrid → 反向序列化
// 支持：单元格对齐、表头开关、colspan/rowspan 合并、双向 round-trip。

/** 单元格对齐方式 */
export type CellAlign = 'left' | 'center' | 'right'

/** 单元格 span 信息（colspan / rowspan） */
export interface CellSpan {
  colspan: number
  rowspan: number
}

/**
 * 富表格网格：在原 TableGrid 基础上扩展对齐 / 表头开关 / 冻结首列 / 合并 span。
 * 序列化时若无 span 且 headerRow=true → Markdown 表格；否则 HTML <table>。
 */
export interface RichTableGrid {
  /** 表头列名（每列） */
  head: string[]
  /** body 单元格文本（可能含 markdown inline / <br> / 显式 HTML） */
  rows: string[][]
  /** 每列对齐（长度与 head 同步） */
  aligns: CellAlign[]
  /** 首行是否作为表头（<th> 渲染） */
  headerRow: boolean
  /** 冻结首列（sticky left-0） */
  freezeFirstCol: boolean
  /**
   * 每个 body 单元格的 span（与 rows 同形状）；null 表示被同行 / 上方 cell 覆盖（不渲染）。
   * 默认 { colspan: 1, rowspan: 1 }。
   */
  spans: (CellSpan | null)[][]
}

export const DEFAULT_SPAN: CellSpan = { colspan: 1, rowspan: 1 }

/** 生成 rowsCount×colsCount 的默认 span 矩阵（全部 1×1） */
export function uniformSpans(rowsCount: number, colsCount: number): (CellSpan | null)[][] {
  return Array.from({ length: rowsCount }, () =>
    Array.from({ length: colsCount }, () => ({ ...DEFAULT_SPAN })),
  )
}

/** 生成 colsCount 个左对齐 */
export function defaultAligns(colsCount: number): CellAlign[] {
  return Array.from({ length: Math.max(1, colsCount) }, () => 'left')
}

/** Markdown 分隔行 → 列对齐数组；非分隔行返回 null */
export function parseAlignFromSeparator(line: string): CellAlign[] | null {
  const t = line.trim()
  if (!/^\|[\s:|-]+\|$/.test(t)) return null
  const parts = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim())
  const aligns: CellAlign[] = []
  for (const p of parts) {
    if (/^:.*:$/.test(p)) aligns.push('center')
    else if (/:$/.test(p)) aligns.push('right')
    else aligns.push('left')
  }
  return aligns
}

/** HTML 单元格文本转义（< > &） */
export function escapeHtmlCell(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Markdown 单元格管道符转义 */
export function escapeMdCell(s: string): string {
  return s.replace(/\|/g, '\\|')
}

/**
 * 单元格内 markdown inline → HTML 片段（用于 HTML 输出模式；保留 <br> 多行）。
 * 支持 ==高亮== / **加粗** / *斜体* / `代码` / [文字](链接) / 显式 <br>。
 */
export function mdInlineToHtml(s: string): string {
  let t = escapeHtmlCell(s)
  t = t.replace(/==([^=]+)==/g, '<mark>$1</mark>')
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>')
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
  t = t.replace(/&lt;br\s*\/?&gt;/g, '<br/>')
  t = t.replace(/\n/g, '<br/>')
  return t
}

/** Markdown 表格源码 → RichTableGrid */
export function parseMarkdownTable(src: string): RichTableGrid | null {
  const lines = src
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\|.+\|$/.test(l))
  if (lines.length < 2) return null
  const splitRow = (l: string) =>
    l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
  const head = splitRow(lines[0])
  let aligns = defaultAligns(head.length)
  let bodyStart = 1
  const sepAligns = parseAlignFromSeparator(lines[1])
  if (sepAligns) {
    aligns = sepAligns.slice(0, head.length)
    while (aligns.length < head.length) aligns.push('left')
    bodyStart = 2
  }
  const rows: string[][] = []
  for (let i = bodyStart; i < lines.length; i++) {
    if (/^\|[\s:|-]+\|$/.test(lines[i])) continue
    const cells = splitRow(lines[i])
    while (cells.length < head.length) cells.push('')
    rows.push(cells.slice(0, head.length))
  }
  return {
    head,
    rows,
    aligns,
    headerRow: true,
    freezeFirstCol: false,
    spans: uniformSpans(rows.length, head.length),
  }
}

/**
 * HTML <table> 源码 → RichTableGrid：识别 thead / th / td / colspan / rowspan。
 * 解析失败（无 <table> / 无行 / 无单元格）返回 null。
 */
export function parseHtmlTable(src: string): RichTableGrid | null {
  if (!/<table[\s>]/i.test(src)) return null
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(src, 'text/html')
  } catch {
    return null
  }
  const tbl = doc.querySelector('table')
  if (!tbl) return null
  const allRows = Array.from(tbl.querySelectorAll('tr'))
  if (allRows.length === 0) return null
  // 确定最大列数（按 colspan 累加）
  let maxCols = 0
  for (const tr of allRows) {
    const cells = Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName))
    let span = 0
    for (const c of cells) {
      span += Math.max(1, parseInt(c.getAttribute('colspan') ?? '1', 10) || 1)
    }
    if (span > maxCols) maxCols = span
  }
  if (maxCols === 0) return null

  // 表头检测：thead 存在 或 首行含 <th>
  let headerRow = false
  if (tbl.querySelector('thead')) headerRow = true
  else if (allRows[0]?.querySelector('th')) headerRow = true

  // 首行 → head（thead 内 / 或首行 th）
  const firstRowCells = Array.from(allRows[0].children).filter((c) =>
    /^(td|th)$/i.test(c.tagName),
  ) as HTMLElement[]
  const head: string[] = new Array(maxCols).fill('')
  let hIdx = 0
  for (const c of firstRowCells) {
    const cs = Math.max(1, parseInt(c.getAttribute('colspan') ?? '1', 10) || 1)
    const text = (c.textContent ?? '').trim()
    for (let k = 0; k < cs && hIdx < maxCols; k++, hIdx++) head[hIdx] = text
  }

  // 其余行 → rows + spans；同时跟踪上方 rowspan 覆盖
  const rows: string[][] = []
  const spans: (CellSpan | null)[][] = []
  const pendingRowsLeft: number[] = new Array(maxCols).fill(0)
  for (let r = 1; r < allRows.length; r++) {
    const cells = Array.from(allRows[r].children).filter((c) =>
      /^(td|th)$/i.test(c.tagName),
    ) as HTMLElement[]
    const rowTexts: string[] = new Array(maxCols).fill('')
    const rowSpans: (CellSpan | null)[] = new Array(maxCols).fill(null)
    let c = 0
    for (const cell of cells) {
      while (c < maxCols && pendingRowsLeft[c] > 0) c++
      if (c >= maxCols) break
      const cs = Math.max(1, parseInt(cell.getAttribute('colspan') ?? '1', 10) || 1)
      const rs = Math.max(1, parseInt(cell.getAttribute('rowspan') ?? '1', 10) || 1)
      rowTexts[c] = (cell.textContent ?? '').trim()
      rowSpans[c] = { colspan: cs, rowspan: rs }
      // 同行右侧 colspan 覆盖
      for (let x = 1; x < cs && c + x < maxCols; x++) rowSpans[c + x] = null
      // 下方 rowspan 覆盖登记
      if (rs > 1) {
        for (let x = 0; x < cs && c + x < maxCols; x++) pendingRowsLeft[c + x] = rs - 1
      }
      c += cs
    }
    for (let x = 0; x < maxCols; x++) {
      if (pendingRowsLeft[x] > 0) pendingRowsLeft[x]--
    }
    rows.push(rowTexts)
    spans.push(rowSpans)
  }
  if (rows.length === 0) {
    rows.push(new Array(maxCols).fill(''))
    spans.push(Array.from({ length: maxCols }, () => ({ ...DEFAULT_SPAN })))
  }
  return {
    head,
    rows,
    aligns: defaultAligns(maxCols),
    headerRow,
    freezeFirstCol: false,
    spans,
  }
}

/** 源码 → RichTableGrid：优先 HTML <table>，否则 Markdown 表格 */
export function parseRichTable(src: string): RichTableGrid | null {
  const t = (src || '').trim()
  if (!t) return null
  if (/^<table[\s>]/i.test(t)) {
    const ht = parseHtmlTable(t)
    if (ht) return ht
  }
  return parseMarkdownTable(t)
}

/** 是否含 colspan/rowspan > 1 */
export function hasComplexSpans(g: RichTableGrid): boolean {
  for (const row of g.spans) {
    for (const s of row) {
      if (s && (s.colspan > 1 || s.rowspan > 1)) return true
    }
  }
  return false
}

/** 序列化为 Markdown 表格（仅在无 span 且 headerRow=true 时可用） */
export function serializeRichAsMarkdown(g: RichTableGrid): string {
  const n = Math.max(g.head.length, 1)
  const head = g.head.slice(0, n)
  while (head.length < n) head.push('')
  const esc = escapeMdCell
  const sep = Array.from({ length: n }, (_, i) => {
    const a = g.aligns[i] ?? 'left'
    if (a === 'center') return ':---:'
    if (a === 'right') return '---:'
    return '---'
  })
  const lines = [
    `| ${head.map(esc).join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...g.rows.map((r) => {
      const cells = r.slice(0, n)
      while (cells.length < n) cells.push('')
      return `| ${cells.map(esc).join(' | ')} |`
    }),
  ]
  return lines.join('\n')
}

/** 序列化为 HTML <table>（带 colspan/rowspan，可选 thead） */
export function serializeRichAsHtml(g: RichTableGrid): string {
  const n = Math.max(g.head.length, 1)
  const head = g.head.slice(0, n)
  while (head.length < n) head.push('')
  const lines: string[] = ['<table>']
  if (g.headerRow) {
    lines.push('  <thead>', '    <tr>')
    for (let i = 0; i < n; i++) lines.push(`      <th>${mdInlineToHtml(head[i])}</th>`)
    lines.push('    </tr>', '  </thead>', '  <tbody>')
  } else {
    lines.push('  <tbody>', '    <tr>')
    for (let i = 0; i < n; i++) lines.push(`      <td>${mdInlineToHtml(head[i])}</td>`)
    lines.push('    </tr>')
  }
  for (let r = 0; r < g.rows.length; r++) {
    lines.push('    <tr>')
    for (let c = 0; c < n; c++) {
      const s = g.spans[r]?.[c]
      if (!s) continue
      const text = mdInlineToHtml(g.rows[r][c] ?? '')
      const csAttr = s.colspan > 1 ? ` colspan="${s.colspan}"` : ''
      const rsAttr = s.rowspan > 1 ? ` rowspan="${s.rowspan}"` : ''
      lines.push(`      <td${csAttr}${rsAttr}>${text}</td>`)
    }
    lines.push('    </tr>')
  }
  lines.push('  </tbody>', '</table>')
  return lines.join('\n')
}

/** 序列化：无合并 + 表头 → Markdown；否则 HTML table */
export function serializeRichTable(g: RichTableGrid): string {
  if (g.headerRow && !hasComplexSpans(g)) return serializeRichAsMarkdown(g)
  return serializeRichAsHtml(g)
}

/** 单元格选中状态："r,c" 字符串集合 */
export type CellSel = Set<string>

/** 把 r,c 编码为选中 key */
export const cellKey = (r: number, c: number) => `${r},${c}`

/** 把 "r,c" 解码 */
export function parseCellKey(k: string): [number, number] | null {
  const [r, c] = k.split(',').map((n) => parseInt(n, 10))
  if (Number.isNaN(r) || Number.isNaN(c)) return null
  return [r, c]
}

/** 把选中 key 集合展开成 r,c 数组 */
export function expandSel(sel: CellSel): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (const k of sel) {
    const p = parseCellKey(k)
    if (p) out.push(p)
  }
  return out
}

/** 把选中范围扩展为矩形（取 min/max 包络） */
export function selRect(sel: CellSel): { r0: number; r1: number; c0: number; c1: number } | null {
  const pts = expandSel(sel)
  if (pts.length === 0) return null
  let r0 = pts[0][0], r1 = pts[0][0], c0 = pts[0][1], c1 = pts[0][1]
  for (const [r, c] of pts) {
    r0 = Math.min(r0, r)
    r1 = Math.max(r1, r)
    c0 = Math.min(c0, c)
    c1 = Math.max(c1, c)
  }
  return { r0, r1, c0, c1 }
}

/** 文本 → 数字判断（用于排序：纯数字列按数字排序） */
export function isNumericCol(values: string[]): boolean {
  let cnt = 0
  for (const v of values) {
    if (v.trim() === '') continue
    if (!Number.isNaN(Number(v.replace(/[,，%]/g, '')))) cnt++
  }
  return cnt >= Math.max(1, values.filter((v) => v.trim()).length)
}

/** 单元格内 markdown inline → 安全 HTML 片段（用于编辑器内只读渲染预览） */
export function renderCellPreview(s: string): string {
  return mdInlineToHtml(s)
}
