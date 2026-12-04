// Client-safe sentence splitting used by 耳返背书 / 摹写 / 轮盘抽背 / TTS 播放器.

/**
 * 行内/块级标记剥离：把超级编辑器的富文本标记转换为适合朗读与句子拆分的纯文本。
 * - 图片（含 dataURL）直接移除；链接保留文字
 * - Markdown 表格：分隔行删除，数据行去掉竖线（单元格以逗号连接，可读）
 * - 标题/引用/列表标记移除
 * - 行内公式保留 tex 内容（去美元符）
 * - 字色 %%color|文%%、荧光 ==文==、加粗/斜体/删除线/行内代码、挖空 {{词}} → 保留文字
 */
export function stripMarkup(content: string): string {
  let s = String(content ?? '')
  // 围栏代码块（```lang ... ``` / ~~~ ... ~~~）整块移除——
  // mermaid/代码不应被朗读，避免播放器把源码当课文读。
  s = s.replace(/```[\s\S]*?(?:```|$)/g, ' ')
  s = s.replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
  // 图片（含 base64 dataURL）→ 移除；链接 [text](url) → text
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  // 表格分隔行（| --- | --- |）删除
  s = s.replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, '')
  // 表格数据行：| a | b | → a，b
  s = s.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, row: string) =>
    row
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean)
      .join('，'),
  )
  // 标题/引用/列表标记
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
  s = s.replace(/^[ \t]{0,3}>[ \t]?/gm, '')
  s = s.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1')
  s = s.replace(/^([ \t]*)\d+\.[ \t]+/gm, '$1')
  // 公式 $$..$$ / $..$ → 保留内容
  s = s.replace(/\$\$([^$]+)\$\$/g, '$1')
  s = s.replace(/\$([^$\n]+)\$/g, '$1')
  // 字色 %%color|文%%
  s = s.replace(/%%[^|\n]*\|[^%\n]*%%/g, (m) => m.replace(/^%%[^|\n]*\|/, '').replace(/%%$/, ''))
  // 挖空 {{词}} / 荧光 ==文==
  s = s.replace(/\{\{([^}]+)\}\}/g, '$1')
  s = s.replace(/==([^=\n]+)==/g, '$1')
  // 加粗/删除线/行内代码/斜体
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '$1')
  s = s.replace(/~~([^~\n]+)~~/g, '$1')
  s = s.replace(/`([^`\n]+)`/g, '$1')
  s = s.replace(/\*([^*\n]+)\*/g, '$1')
  return s
}

// Split content into sentences, keeping the trailing punctuation attached.
// 规则：
//   - 换行（\n / \r\n）一律断句——之前换行被 \s* 吃掉，整篇被并成一句
//   - 行内按 。！？；!?; 断句
//   - 单句过长（>60 字，无标点的长段落）先按 ，、：, 续切，仍超长才按长度硬切，
//     避免 TTS / 耳返 把整段当一句念
const SENT_END = /[。！？；!?;]/
const SOFT_END = /[，、,：:]/
const MAX_SENT_LEN = 60

function splitLongPiece(piece: string, out: string[]) {
  const soft: string[] = []
  let buf = ''
  for (const part of piece.split(/(?<=[，、,：:])\s*/)) {
    if (!part) continue
    if ((buf + part).length > MAX_SENT_LEN && buf) {
      soft.push(buf)
      buf = part
    } else {
      buf += part
    }
  }
  if (buf) soft.push(buf)
  for (const seg of soft) {
    if (seg.length <= MAX_SENT_LEN) {
      const t = seg.trim()
      if (t) out.push(t)
      continue
    }
    for (let i = 0; i < seg.length; i += MAX_SENT_LEN) {
      const t = seg.slice(i, i + MAX_SENT_LEN).trim()
      if (t) out.push(t)
    }
  }
}

export function splitSentences(content: string): string[] {
  const plain = stripMarkup(content)
  if (!plain.trim()) return []
  const out: string[] = []
  for (const line of plain.split(/\r?\n/)) {
    if (!line.trim()) continue
    let buf = ''
    const flush = () => {
      const t = buf.trim()
      if (t) {
        if (t.length > MAX_SENT_LEN) splitLongPiece(t, out)
        else out.push(t)
      }
      buf = ''
    }
    for (const piece of line.split(/(?<=[。！？；!?;])\s*/)) {
      if (!piece) continue
      // 单独一段已超长：先结算前文，再对这段做续切
      if (piece.length > MAX_SENT_LEN) {
        flush()
        splitLongPiece(piece, out)
        continue
      }
      buf += piece
      // 句末标点即结算：之前只在超长时结算，导致整段被拼成一句
      if (SENT_END.test(piece.trimEnd().slice(-1)) || buf.length > MAX_SENT_LEN) flush()
    }
    flush()
  }
  return out.length > 0 ? out : [plain.trim()]
}
