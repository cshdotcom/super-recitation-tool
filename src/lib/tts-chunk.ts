// TTS 长文切片（纯函数，可单测）
//
// 为什么单独成文件：合成引擎对单次请求有字数上限，切错了会「读一半就断」、
// 或把一个句子劈成两段导致语调怪异。旧实现只按标点累加到 900 字，
// 段落结构完全丢失，跨段拼接时停顿也会消失。
//
// 现在的策略，按优先级：
//   1. 先按空行切「区块/段落」，区块是天然的语气停顿点
//   2. 把相邻区块装进同一个请求，直到接近 maxLen（少发请求 = 更连贯、更省钱）
//   3. 单个区块超长 → 按句末标点切；单句还超长 → 按逗号顿号切
//   4. 最后才硬切，并尽量落在空白/标点后，避免把单词劈开
//
// 客户端 Web Speech 与云端引擎共用这个函数，只是 maxLen 不同
// （浏览器内核普遍在 120～200 字后开始吞字）。

export const TTS_CHUNK_MIN = 200
export const TTS_CHUNK_MAX = 2000
export const TTS_CHUNK_DEFAULT = 900
/** 浏览器 Web Speech 的保守上限：超过容易被内核静默截断。 */
export const BROWSER_CHUNK_MAX = 160

/** 把用户填的值收敛到合法区间（非法值回落默认）。 */
export function clampChunkMax(v: unknown, fallback = TTS_CHUNK_DEFAULT): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(TTS_CHUNK_MAX, Math.max(TTS_CHUNK_MIN, Math.round(n)))
}

const SENT_END = /[。！？；!?;：:]/
const SOFT_END = /[，、,：:]/

/** 把一个超长片段按句末标点 → 逗号 → 硬切逐级拆开。 */
function splitOverlong(piece: string, maxLen: number): string[] {
  const out: string[] = []
  const pushPacked = (parts: string[], joiner = '') => {
    let buf = ''
    for (const p of parts) {
      if (!p) continue
      if (buf && (buf + p).length > maxLen) {
        out.push(buf)
        buf = p
      } else {
        buf += joiner && buf ? joiner + p : p
      }
    }
    if (buf) out.push(buf)
  }
  // 句子级
  const sentences = piece.split(/(?<=[。！？；!?;：:])\s*/).filter(Boolean)
  for (const s of sentences) {
    if (s.length <= maxLen) {
      // 装进当前块（用尾部累积，避免逐句单独请求）
      const last = out[out.length - 1]
      if (last !== undefined && last.length + s.length <= maxLen) out[out.length - 1] = last + s
      else out.push(s)
      continue
    }
    // 逗号级
    const clauses = s.split(/(?<=[，、,：:])\s*/).filter(Boolean)
    if (clauses.length > 1) {
      const packed: string[] = []
      pushPackedInto(packed, clauses, maxLen)
      for (const p of packed) {
        if (p.length <= maxLen) {
          const last = out[out.length - 1]
          if (last !== undefined && last.length + p.length <= maxLen) out[out.length - 1] = last + p
          else out.push(p)
        } else {
          out.push(...hardCut(p, maxLen))
        }
      }
      continue
    }
    // 硬切
    out.push(...hardCut(s, maxLen))
  }
  return out
}

function pushPackedInto(target: string[], parts: string[], maxLen: number) {
  let buf = ''
  for (const p of parts) {
    if (!p) continue
    if (buf && (buf + p).length > maxLen) {
      target.push(buf)
      buf = p
    } else {
      buf += p
    }
  }
  if (buf) target.push(buf)
}

/** 无标点长串：尽量在空白处切，切不动才等比硬切。 */
function hardCut(s: string, maxLen: number): string[] {
  const out: string[] = []
  let rest = s
  while (rest.length > maxLen) {
    let cut = maxLen
    const window = rest.slice(0, maxLen)
    const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'), window.lastIndexOf('、'))
    if (space > maxLen * 0.6) cut = space + 1
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) out.push(rest)
  return out
}

/**
 * 长文 → 若干次合成请求的文本块。
 * 顺序、内容与原文一致（仅规范化换行、去掉纯空白块）。
 */
export function splitSpeechText(text: string, maxLen = TTS_CHUNK_DEFAULT): string[] {
  // 允许比设置下限更小的长度：浏览器内核用 160，是硬限制，不能被设置区间抬回来
  const n = Number(maxLen)
  const limit = Number.isFinite(n) && n >= 40 ? Math.round(n) : TTS_CHUNK_DEFAULT
  const src = String(text ?? '').replace(/\r\n?/g, '\n')
  if (!src.trim()) return []
  if (src.length <= limit) return [src]

  const blocks = src.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
  const chunks: string[] = []
  let buf = ''

  const flush = () => {
    if (buf.trim()) chunks.push(buf.trim())
    buf = ''
  }

  for (const block of blocks) {
    if (block.length > limit) {
      flush()
      chunks.push(...splitOverlong(block, limit))
      continue
    }
    const next = buf ? `${buf}\n\n${block}` : block
    if (next.length > limit) {
      flush()
      buf = block
    } else {
      buf = next
    }
  }
  flush()
  return chunks.filter((c) => c.trim().length > 0)
}