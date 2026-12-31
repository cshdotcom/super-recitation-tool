import { safeFetch } from '@/lib/api'
// LLM abstraction layer.
// Supports two providers:
//   1. "zai"    -> z-ai-web-dev-sdk (default)
//   2. "custom" -> any OpenAI-compatible /chat/completions endpoint
//
// Vision: a ChatMessage may carry `images: string[]` (data URIs). When any
// message has images the request is upgraded to a multimodal payload —
// OpenAI-style `{type:'text'}/{type:'image_url'}` content parts for "custom",
// `zai.chat.completions.createVision` for "zai". Text-only requests keep the
// exact previous behaviour on both providers.
//
// This lets the user plug in their own third-party model API while still
// using the z-ai SDK for everything else (VLM/OCR, TTS, ASR).
// MUST only be imported by server-side code.
import { getZAI } from './zai'
import type { ChatMessage } from './types'

export interface AIConfig {
  provider: 'zai' | 'custom'
  baseURL?: string
  apiKey?: string
  model?: string
}

/** 采样参数（可选）：AI 对话全局配置的温度 / 最大回复长度。
 *  未传或非有限数时走服务端默认。 */
export interface ChatOptions {
  /** 采样温度 0~2。 */
  temperature?: number
  /** 最大回复 tokens（64~32768）。 */
  maxTokens?: number
}

/** 规范化采样参数：越界值裁剪，非有限数丢弃（返回不含该键）。 */
function normalizeSampling(options?: ChatOptions): {
  temperature?: number
  max_tokens?: number
} {
  const out: { temperature?: number; max_tokens?: number } = {}
  if (options && typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
    out.temperature = Math.min(2, Math.max(0, options.temperature))
  }
  if (options && typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens)) {
    out.max_tokens = Math.min(32768, Math.max(64, Math.round(options.maxTokens)))
  }
  return out
}

// ---------- vision helpers ----------

// OpenAI-style multimodal content parts.
type TextPart = { type: 'text'; text: string }
type ImagePart = { type: 'image_url'; image_url: { url: string } }
type ContentPart = TextPart | ImagePart

const IMAGE_DATA_PREFIX = 'data:image/'

// Body shape of the SDK's zai.chat.completions.createVision. Its TS types
// require `model`, but the z-ai backend selects a default vision model when
// it is omitted — per the app contract the body only carries messages +
// thinking, so it is cast to the SDK's parameter type.
type CreateVisionBody = Parameters<
  Awaited<ReturnType<typeof getZAI>>['chat']['completions']['createVision']
>[0]

function isValidImage(img: unknown): img is string {
  return typeof img === 'string' && img.startsWith(IMAGE_DATA_PREFIX)
}

/** Whether any message carries valid data-URI images (→ vision request). */
export function hasImages(messages: ChatMessage[]): boolean {
  return messages.some(
    (m) => Array.isArray(m.images) && m.images.some(isValidImage)
  )
}

/**
 * Build OpenAI-compatible message payloads: messages with images become
 * multimodal content arrays, plain messages keep their string content.
 */
function toOpenAIMessages(
  messages: ChatMessage[]
): Array<{ role: ChatMessage['role']; content: string | ContentPart[] }> {
  return messages.map((m) => {
    const images = Array.isArray(m.images)
      ? m.images.filter(isValidImage)
      : []
    if (!images.length) {
      return { role: m.role, content: m.content }
    }
    const content: ContentPart[] = [
      { type: 'text', text: m.content },
      ...images.map(
        (url) => ({ type: 'image_url', image_url: { url } }) as ImagePart
      ),
    ]
    return { role: m.role, content }
  })
}

export async function chatComplete(
  messages: ChatMessage[],
  config?: AIConfig,
  options?: ChatOptions
): Promise<string> {
  const vision = hasImages(messages)
  const payloadMessages = toOpenAIMessages(messages)
  const sampling = normalizeSampling(options)

  // Custom OpenAI-compatible endpoint
  if (
    config &&
    config.provider === 'custom' &&
    config.baseURL &&
    config.apiKey
  ) {
    const url = `${config.baseURL.replace(/\/$/, '')}/chat/completions`
    const res = await safeFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model || 'gpt-4o-mini',
        messages: payloadMessages,
        ...sampling,
      }),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`第三方模型请求失败 (${res.status}): ${detail.slice(0, 200)}`)
    }
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string') {
      throw new Error('第三方模型返回格式异常')
    }
    return content
  }

  // Default: z-ai SDK（body 带 index signature，额外采样参数原样透传）
  const zai = await getZAI()
  if (vision) {
    const completion = await zai.chat.completions.createVision({
      messages: payloadMessages,
      thinking: { type: 'disabled' },
      ...sampling,
    } as CreateVisionBody)
    return completion.choices?.[0]?.message?.content ?? ''
  }
  const completion = await zai.chat.completions.create({
    messages: messages as never,
    thinking: { type: 'disabled' },
    ...sampling,
  })
  return completion.choices[0]?.message?.content ?? ''
}

/** Repair common LLM JSON mistakes: trailing commas, raw newlines/tabs
 *  inside strings, smart quotes, unescaped control chars. */
function repairJSON(t: string): string {
  let out = ''
  let inStr = false
  let escape = false
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (inStr) {
      if (escape) {
        out += ch
        escape = false
        continue
      }
      if (ch === '\\') {
        out += ch
        escape = true
        continue
      }
      if (ch === '"') {
        inStr = false
        out += ch
        continue
      }
      if (ch === '\n') {
        out += '\\n'
        continue
      }
      if (ch === '\r') {
        continue
      }
      if (ch === '\t') {
        out += '\\t'
        continue
      }
      out += ch
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
      continue
    }
    // Trailing commas: ",}" ",]" ", ," etc. outside strings.
    if (ch === ',' || ch === '}' || ch === ']') {
      if (ch !== ',') {
        // look back: strip trailing commas before this closer
        let j = out.length - 1
        while (j >= 0 && /\s/.test(out[j])) j--
        while (j >= 0 && out[j] === ',') j--
        while (j >= 0 && /\s/.test(out[j])) j--
        out = out.slice(0, j + 1)
      }
      out += ch
      continue
    }
    // Smart quotes → straight quotes (outside strings only)
    if (ch === '\u201c' || ch === '\u201d') {
      out += '"'
      continue
    }
    out += ch
  }
  return out
}

// Robustly extract a JSON object/array from an LLM response that may be
// wrapped in ```json fences or surrounded by prose.
export function extractJSON<T = unknown>(text: string): T {
  let t = (text || '').trim()

  // Strip code fences ```json ... ``` or ``` ... ```
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) t = fence[1].trim()

  // Fast path
  try {
    return JSON.parse(t) as T
  } catch {
    /* fall through to balanced extraction */
  }

  const startIdx = t.search(/[[{]/)
  if (startIdx === -1) throw new Error('AI 返回格式异常，请重试')
  const open = t[startIdx]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let endIdx = -1
  let inStr = false
  let escape = false
  for (let i = startIdx; i < t.length; i++) {
    const ch = t[i]
    if (inStr) {
      if (escape) escape = false
      else if (ch === '\\') escape = true
      else if (ch === '"') inStr = false
    } else if (ch === '"') {
      inStr = true
    } else if (ch === open) {
      depth++
    } else if (ch === close) {
      depth--
      if (depth === 0) {
        endIdx = i
        break
      }
    }
  }
  if (endIdx === -1) {
    // Unterminated JSON — close it up and try to salvage.
    const slice = t.slice(startIdx)
    const repaired = repairJSON(slice)
    for (const suffix of [close, '"' + close, '"}]', '"\n}]']) {
      try {
        return JSON.parse(repaired + suffix) as T
      } catch {
        /* keep trying */
      }
    }
    throw new Error('AI 返回内容不完整，请重试')
  }
  const slice = t.slice(startIdx, endIdx + 1)
  try {
    return JSON.parse(slice) as T
  } catch {
    // Balanced but malformed — attempt repair before giving up.
    try {
      return JSON.parse(repairJSON(slice)) as T
    } catch {
      throw new Error('AI 返回格式异常，请重试')
    }
  }
}

/**
 * Last-resort salvage: scan raw LLM output for balanced `{...}` objects that
 * look like quiz questions (contain "question") and parse each one
 * independently. Survives truncated or outer-malformed responses where the
 * whole payload cannot be repaired as a unit.
 */
export function extractQuestionObjects(raw: string): unknown[] {
  const t = raw || ''
  const out: unknown[] = []
  let i = 0
  while (i < t.length) {
    if (t[i] !== '{') {
      i++
      continue
    }
    let depth = 0
    let inStr = false
    let esc = false
    let end = -1
    for (let j = i; j < t.length; j++) {
      const ch = t[j]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
      } else if (ch === '"') {
        inStr = true
      } else if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0) {
          end = j
          break
        }
      }
    }
    if (end === -1) break
    const slice = t.slice(i, end + 1)
    if (slice.includes('"question"') || slice.includes('question')) {
      let obj: unknown = null
      try {
        obj = JSON.parse(slice)
      } catch {
        try {
          obj = JSON.parse(repairJSON(slice))
        } catch {
          obj = null
        }
      }
      if (obj && typeof obj === 'object') out.push(obj)
    }
    i = end + 1
  }
  return out
}

// ---------- 富媒体代码生成（/api/media-ai：编辑器 AI 助理 / AI 修复） ----------

export type MediaCodegenKind = 'mermaid' | 'svg' | 'html' | 'table' | 'formula' | 'code'

export interface MediaCodegenHistoryItem {
  role: 'user' | 'assistant'
  content: string
}

export interface MediaCodegenParams {
  kind: MediaCodegenKind
  /** 现有代码：空 = 从零生成；非空 = 在其基础上按指令修改 */
  currentCode: string
  instruction: string
  /** 最近对话（用户指令 + AI 代码），最多 20 条 */
  history?: MediaCodegenHistoryItem[]
  /** 可选附图（data:image/ URI，最多 2 张）— 走视觉模型，AI 可「看图生成代码」
   *  （如根据手绘草图生成 SVG / mermaid） */
  images?: string[]
  /** 可选采样温度（0~1.5）；不传时不发送，走服务端默认 */
  temperature?: number
}

const MEDIA_KIND_DESC: Record<MediaCodegenKind, string> = {
  mermaid: 'mermaid 图表源码（mindmap 思维导图 或 graph/flowchart 流程图/树状图）',
  svg: 'SVG 图形源码（单个 <svg>…</svg>，禁止 <script> 与 on* 事件）',
  html: '自包含 HTML 片段（单根元素、内联样式、不依赖外部资源，禁止 <script>）',
  table: 'markdown 表格源码（| 表头 | … |，含 |---| 分隔行）',
  formula: 'LaTeX 公式源码（不含 $$ / $ 定界符，可用 \\ce{} 化学式）',
  code: '纯代码内容（不带 markdown 围栏）',
}

/** 剥掉 LLM 回复中常见的 markdown 围栏（```lang\n…```），返回纯代码。 */
export function stripCodeFence(text: string): string {
  let t = (text || '').trim()
  if (!t) return ''
  // 1) 完整围栏整体包裹：```lang\n…\n``` → 直接取内容
  const full = t.match(/^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*$/)
  if (full) return full[1].replace(/\s+$/, '')
  // 2) 前后带解释文字、代码在围栏里：取第一个围栏块的内容
  const anyFence = t.match(/```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```/)
  if (anyFence && anyFence[1].trim() !== '') return anyFence[1].replace(/\s+$/, '')
  // 3) 只开不闭：```lang\n…
  const open = t.match(/^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*)$/)
  if (open) t = open[1]
  // 4) 散落的首尾围栏行
  t = t.replace(/^```[A-Za-z0-9_-]*[ \t]*\r?\n?/, '').replace(/\r?\n?```[ \t]*$/, '')
  return t.trim() !== '' ? t : (text || '').trim()
}

/** media-ai 附图上限（张）与单张 base64 长度上限（字符）。 */
const MEDIA_AI_MAX_IMAGES = 2
const MEDIA_AI_MAX_IMAGE_LEN = 2 * 1024 * 1024

/** HTML 生成结果的服务端加固：去 <script> / on* 事件 / javascript: 链接
 *  （与 rich-content 沙盒 sanitizeEmbeddedHtml 同一规则，双保险）。 */
function sanitizeHtmlCode(code: string): string {
  return code
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/((?:xlink:)?href\s*=\s*)(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '$1"#"')
}

/**
 * 富媒体代码生成/修改（供 /api/media-ai 调用）。
 * 提示词强制「只返回完整最终代码」，服务端再剥一次围栏兜底；
 * 超时控制由调用方（route）用 Promise.race 实现。
 */
export async function mediaCodegen(
  params: MediaCodegenParams,
  config?: AIConfig,
): Promise<string> {
  const kind = params.kind
  const currentCode = (params.currentCode || '').trim()
  const instruction = (params.instruction || '').trim() || '生成一段示例代码'
  const history = (params.history || [])
    .filter(
      (m) =>
        !!m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim() !== '',
    )
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }))
  const isEdit = currentCode !== ''
  // 附图（视觉模型链路）：仅保留合法 data:image/ 前缀，限 2 张、单张 ≤2MB
  const images = (params.images || [])
    .filter(
      (img): img is string =>
        typeof img === 'string' &&
        img.startsWith('data:image/') &&
        img.length <= MEDIA_AI_MAX_IMAGE_LEN,
    )
    .slice(0, MEDIA_AI_MAX_IMAGES)
  // 温度：有限数才下发（normalizeSampling 内部会裁剪到 0~2）
  const options =
    typeof params.temperature === 'number' && Number.isFinite(params.temperature)
      ? { temperature: params.temperature }
      : undefined

  const sys = `你是背诵学习应用的富媒体代码助手，当前任务类型：${MEDIA_KIND_DESC[kind]}。
要求：
- ${
    isEdit
      ? '用户给出了现有代码：在保留其主体结构与内容的前提下，按用户指令做最小必要修改，不要大幅重写。'
      : '用户没有现成代码：按用户指令从零生成完整代码。'
  }${
    images.length > 0
      ? '\n- 用户消息附带了图片（可能是手绘草图、示意图、截图等）：请仔细观察图中的文字、图形与结构，把图的内容忠实地转成代码。'
      : ''
  }
- 只返回最终的完整代码本身：不要任何解释、说明、前后缀文字，不要用代码围栏（\`\`\`）包裹。${
    kind === 'mermaid'
      ? '\n- 输出合法 mermaid 源码，第一行必须是 mindmap 或 graph TD/TB/LR/RL/BT 或 flowchart TD/TB/LR/RL/BT 声明。'
      : ''
  }${
    kind === 'svg'
      ? '\n- 输出单个完整 <svg xmlns="http://www.w3.org/2000/svg" viewBox="…" …>…</svg>，图形布局清晰、大小适中（viewBox 约 600x400）。'
      : ''
  }${
    kind === 'html'
      ? '\n- 输出自包含的 HTML 片段（或完整小页面）：最外层只用一个根元素包裹全部内容；全部样式用内联 style 属性，不依赖任何外部 CSS/JS/图片资源；内容宽度必须适配移动端（确保在 600px 宽容器内不溢出，元素 max-width:100%）；严禁 <script>、on* 事件属性与 javascript: 链接。'
      : ''
  }${
    kind === 'table'
      ? '\n- 输出 markdown 表格：首行表头、第二行 | --- | 分隔行，之后每行一个数据行。'
      : ''
  }${
    kind === 'formula'
      ? '\n- 输出纯 LaTeX 公式源码，绝不包含 $$ 或 $ 定界符。'
      : ''
  }${
    kind === 'code'
      ? '\n- 输出纯代码内容本身（不带围栏、不带语言标注）。'
      : ''
  }
- 内容文字使用中文（代码关键字除外）。`

  const userMsg = `${isEdit ? `【现有代码】\n${currentCode.slice(0, 12000)}\n\n` : ''}【指令】\n${instruction.slice(0, 4000)}`

  const reply = await chatComplete(
    [
      { role: 'system', content: sys },
      ...history,
      // 附图挂在用户消息上（chatComplete 检测到 images 自动升级视觉模型请求）
      images.length > 0
        ? { role: 'user' as const, content: userMsg, images }
        : { role: 'user' as const, content: userMsg },
    ],
    config,
    options,
  )

  let code = stripCodeFence(reply || '')
  if (kind === 'formula') {
    code = code
      .replace(/^\$\$([\s\S]*?)\$\$\s*$/, '$1')
      .replace(/^\$([\s\S]*?)\$\s*$/, '$1')
      .trim()
  }
  if (kind === 'svg') {
    const m = code.match(/<svg[\s\S]*<\/svg\s*>/i)
    if (m) code = m[0]
  }
  if (kind === 'html') {
    // 服务端加固：剥离 script / on* / javascript:（沙盒渲染侧还有一道同样规则）
    code = sanitizeHtmlCode(code)
  }
  return code
}

// ---------- AI 智能排版（/api/autoformat：导入内容段落/标题/列表整理） ----------

/** AI 智能排版单次输入上限（超长截断，保留前 8000 字）。
 *  导出供 /api/autoformat 做同口径的原文保真对比（原文与结果须同长度口径）。 */
export const AUTO_FORMAT_MAX_CHARS = 8000

/**
 * AI 智能排版：把混乱的导入文本（拍照识别 / 复制粘贴 / 文件解析得到的）
 * 整理为结构清晰的 Markdown（标题层级 / 列表 / 分段）。
 * 最高规则是原文逐字保留，只允许添加 Markdown 结构符号与换行。
 * 直接返回整理后的文本（trim 后）；失败时 throw。
 * 超时控制由调用方（route）用 Promise.race 实现。
 *
 * @param opts.strict 首次结果未通过保真校验时的重试模式：提示词附加更严格
 *   的「逐字保留」硬约束（禁止增删改任何原文字符 / 禁止翻译总结 / 禁止纠错）。
 */
export async function autoFormatText(
  content: string,
  instruction?: string,
  config?: AIConfig,
  opts?: { strict?: boolean },
): Promise<string> {
  const text = (content || '').slice(0, AUTO_FORMAT_MAX_CHARS)
  const extra = (instruction || '').trim().slice(0, 1000)

  const sys = [
    '你是排版整理专家。用户会给你一段混乱的文本（可能来自拍照识别、复制粘贴），请把它整理为结构清晰的 Markdown：',
    '1. 识别主题句/小节主旨，转换为 # / ## / ### 标题，形成清晰的标题层级（全文主旨用一个 #，其下逐级使用 ## / ###）。',
    '2. 并列的内容整理为 - 无序列表（一项一行）；原文自带序号（如「一、」「1.」「①」）时，序号文字按原样保留在条目里，不要再叠加 - 等多余的项目符号，避免出现「- 1. …」这类冗余双重符号。',
    '3. 合理分段：一段只讲一件事，段落之间用空行分隔。',
    '4. 最高规则：逐字保留原文每一个字符。绝对禁止增、删、改原文的任何字符；绝对禁止翻译、总结、缩写、扩写、同义替换；绝对禁止纠正错别字与标点；只允许添加 Markdown 结构符号（#、-）、换行与空行。',
    '5. 原文已有的 Markdown 语法（表格、公式、图片、围栏代码块）必须原样保留，不要嵌套破坏，也不要重新包裹。特别注意：```svg、```html、```mermaid 围栏代码块必须整块逐字原样保留（围栏标记、语言标注、内部代码一字不改，SVG 不得被改写为 html 或拆散）。',
    '6. 输出中的富媒体引用（如 ![图片](url)、[[audio:...]]）必须保持完整一行，绝不拆断、绝不改动其中的链接与语法。',
    '7. 输出前自检：把你的输出与原文逐字对照一遍，确认没有遗漏段落、没有改动任何内容字符、没有新增任何原文没有的内容文字；发现差异必须修正后再输出。',
    '只输出整理后的全文本身：不要任何解释、前后缀文字，不要用代码围栏（```）包裹。',
    ...(opts?.strict
      ? [
          '【重要：上一次输出未通过原文保真校验】你上一次的输出改动/丢失/新增了原文的内容字符，这是绝对禁止的。这次必须：把原文当作只读数据，除了添加 #、-、换行、空行这四类纯排版符号之外，原文的每一个字符（含错别字、标点、数字、英文、空格）都必须原样出现在输出中，且不得新增任何原文没有的文字。逐段复制原文再插入排版符号，是唯一正确的做法。',
        ]
      : []),
  ].join('\n')

  const userMsg = extra
    ? `【补充要求】${extra}\n\n【待排版文本】\n${text}`
    : `【待排版文本】\n${text}`

  const reply = await chatComplete(
    [
      { role: 'system', content: sys },
      { role: 'user', content: userMsg },
    ],
    config,
  )

  const out = (reply || '').trim()
  if (!out) throw new Error('AI 排版返回为空，请重试')
  return out
}

/**
 * AI 识别「与内容无关的片段」（v2.10.0+ 排版审批流第一步）。
 * 识别目标：拍照识别混入的页码 / 页眉页脚 / 水印文字 / 广告 / 推广语 /
 * 二维码提示语 / OCR 乱码符号 / 重复的目录行 / 与正文无关的模板文字。
 * 返回候选片段列表 [{ from, to, reason }] —— 全部必须是原文中逐字存在的
 * 子串（服务端逐条 indexOf 校验，不存在的直接丢弃，保证绝不误删不存在的东西）。
 * 只做「识别」，不做删除 —— 删哪些由用户审批勾选决定。
 */
export async function stripIrrelevantCandidates(
  content: string,
  config?: AIConfig,
): Promise<Array<{ from: string; to: number; reason: string }>> {
  const text = (content || '').slice(0, AUTO_FORMAT_MAX_CHARS)

  const sys = [
    '你是文本清洁专家。用户给你一段背诵材料的文本（可能来自拍照识别或复制粘贴），其中可能混入了与背诵内容无关的噪声片段。',
    '请逐段检查，找出所有与正文内容无关的噪声片段，例如：',
    '- 页码 / 页眉 / 页脚 / 章节导航行',
    '- OCR 识别混入的乱码、重复杂讯、无意义符号串',
    '- 广告 / 推广语 / 二维码提示 / 关注提示 / 水印文字',
    '- 与主题完全无关的模板文字（如免责声明、版权页残留）',
    '严格规则：',
    '1. 每个候选片段必须是原文中逐字连续存在的子串（会被程序 indexOf 精确校验，改一个字都不行）。',
    '2. 宁缺毋滥：拿不准的不要列；正文内容、标题、序号、公式、表格一律不算噪声。',
    '3. 围栏代码块（```svg / ```html / ```mermaid 等）、表格、公式、图片引用是正文内容，绝对不算噪声，绝不能列为候选。',
    '4. 片段尽量短而准（只包住噪声本身，不要把前后正文带进去）。',
    '5. 与内容无关且重复出现的同类行（如每一页的页码）逐一列出。',
    '只输出 JSON 数组（不要任何解释、不要围栏）：[{ "from": "噪声片段原文", "to": 1, "reason": "页码" }, …]。没有噪声时输出 []。',
  ].join('\n')

  const reply = await chatComplete(
    [
      { role: 'system', content: sys },
      { role: 'user', content: `【待检查文本】\n${text}` },
    ],
    config,
  )

  // 解析 JSON（宽容：剥围栏、找第一个 [ 到最后一个 ]）
  const raw = (reply || '').trim()
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const start = cleaned.indexOf('[')
  const end = cleaned.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  let arr: unknown = null
  try {
    arr = JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(arr)) return []
  const out: Array<{ from: string; to: number; reason: string }> = []
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const ri = item as Record<string, unknown>
    const from = typeof ri.from === 'string' ? ri.from : ''
    if (!from.trim() || from.length > 300) continue
    // 逐字校验：片段必须真实存在于原文（防 AI 杜撰 → 误删正文）
    if (!text.includes(from)) continue
    const reason = typeof ri.reason === 'string' ? ri.reason.slice(0, 120) : '无关内容'
    out.push({ from, to: 1, reason })
  }
  return out
}
