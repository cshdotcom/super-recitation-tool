'use client'
import { safeFetch } from '@/lib/api'

import * as React from 'react'
import {
  Loader2,
  FileQuestion,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  CheckCircle2,
  XCircle,
  Eye,
  EyeOff,
  RotateCcw,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  Minus,
  Save,
  Star,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react'
import { toast } from 'sonner'

import { cn } from '@/lib/utils'
import type { QuizQuestion } from '@/lib/types'
import { putState, getState, deleteState } from '@/lib/server-state'
import { VoiceInput } from '@/components/recitation/voice-input'
import { PapersView } from '@/components/recitation/papers-view'
import { TextSelectionMenu } from '@/components/recitation/text-selection-menu'
import { useSettingsLite } from '@/lib/voice-prefs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

// ---------- AI 输出富媒体统一渲染 ----------
// RichContent 懒加载（模块级定义一次，参照 cloze-text.tsx 的写法）：
// markdown / LaTeX / mermaid / 表格 / SVG / HTML / 代码块统一渲染，纯文本同样兼容；
// 懒加载避免给纯文字作答场景增加首屏体积。
const RichContentLazy = React.lazy(
  () => import('@/components/recitation/rich-content').then((m) => ({ default: m.RichContent })),
)

/** AI 生成文本统一富媒体渲染入口（Suspense 兜底 + RichContentLazy）。 */
function RichAI({ content, className }: { content: string; className?: string }) {
  if (!content) return null
  return (
    <React.Suspense
      fallback={<div className="py-2 text-center text-xs text-muted-foreground">渲染中…</div>}
    >
      <RichContentLazy content={content} className={className} />
    </React.Suspense>
  )
}

// ---------- 扩展题型：两步出题新增 多选(multi) / 判断(judge) ----------
export type QuizTypeX = QuizQuestion['type'] | 'multi' | 'judge'

export interface QuizQuestionX {
  type: QuizTypeX
  question: string
  answer: string
  options?: string[]
}

const TYPE_LABEL: Record<QuizTypeX, string> = {
  fill: '填空',
  short: '简答',
  choice: '单选',
  multi: '多选',
  judge: '判断',
}

const VALID_TYPES: readonly string[] = ['fill', 'short', 'choice', 'multi', 'judge']

// ---------- AI 批改结果（/api/quiz action:'grade'） ----------
type GradeCorrect = 'right' | 'partial' | 'wrong'

interface GradeResult {
  correct: GradeCorrect
  score: number
  comment: string
  keyPoints: string[]
}

/** 判定等级 → 中文标签 */
function gradeLabel(c: GradeCorrect): string {
  return c === 'right' ? '对' : c === 'partial' ? '部分对' : '错'
}

/** 判定等级 → 徽标配色 */
function gradeBadgeTone(c: GradeCorrect): string {
  return c === 'right'
    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
    : c === 'partial'
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
      : 'bg-destructive/15 text-destructive'
}

/** 由判定等级 + 得分推导布尔对错（用于错题统计与得分计算）：
 *  right → true；wrong → false；partial → 得分≥60 视为对。 */
function gradeToRight(g: GradeResult): boolean {
  if (g.correct === 'right') return true
  if (g.correct === 'wrong') return false
  return g.score >= 60
}

/** 多选题多个选项在同一字符串中的内部分隔符 */
const MULTI_SEP = '\u0001'

// ---------- 图片出题（Step1 可选上传课文图片，先 OCR 再提炼知识点） ----------
const MAX_POINT_IMAGES = 3
/** 服务端 /api/quiz-points 单图 base64 上限（与路由一致）。 */
const IMAGE_B64_LIMIT = 400 * 1024
/** /api/quiz-points 的 images 参数上限（服务端 MAX_IMAGES，与路由一致）。 */
const MAX_QUIZ_IMAGES = 5
/** 自动提取卡内容课文图片的上限（补充在手动上传之后）。 */
const MAX_AUTO_IMAGES = 3

interface QuizImageItem {
  id: string
  dataUrl: string
}

/** 加载图片元素（dataURL / 任意同源 url）。 */
function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解析失败，请换一张试试'))
    img.src = src
  })
}

/** 多档尺寸逐级缩小 + 逐级降质，压缩到 ≤400KB base64（手动上传 / 自动带图共用）。 */
function compressImageElToLimit(img: HTMLImageElement): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const scales = [1024, 768, 512, 384]
      for (const maxSide of scales) {
        let w = img.width
        let h = img.height
        if (w > maxSide || h > maxSide) {
          const scale = Math.min(maxSide / w, maxSide / h)
          w = Math.round(w * scale)
          h = Math.round(h * scale)
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('无法处理图片，请换一张试试'))
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        let quality = 0.85
        let out = canvas.toDataURL('image/jpeg', quality)
        while (out.length > IMAGE_B64_LIMIT && quality > 0.4) {
          quality -= 0.15
          out = canvas.toDataURL('image/jpeg', quality)
        }
        if (out.length <= IMAGE_B64_LIMIT) {
          resolve(out)
          return
        }
      }
      reject(new Error('图片过大压缩后仍超限，请裁剪或换一张更小的图片'))
    } catch {
      reject(new Error('图片压缩失败，请换一张试试'))
    }
  })
}

/** 读取图片文件并压缩为 ≤1024px 的 JPEG dataURL（canvas 压缩，同 chat-tool 模式）。 */
function compressQuizImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败，请换一张试试'))
    reader.onload = () => {
      loadImageEl(String(reader.result))
        .then((img) => compressImageElToLimit(img))
        .catch((err) => reject(err instanceof Error ? err : new Error('图片压缩失败，请换一张试试')))
    }
    reader.readAsDataURL(file)
  })
}

/** 从卡内容中提取图片引用（![alt](url)，去重；仅本站 / 相对 / http(s) 地址，跳过 data: 内联）。
 *  用于 AI 出题时自动把课文图片放入视觉上下文。 */
function extractCardImageUrls(content: string, limit: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const re = /!\[([^\]]*)\]\(([^)\s]+)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const url = m[2]
    if (!url || url.startsWith('data:')) continue
    if (!(url.startsWith('/') || url.startsWith('http://') || url.startsWith('https://'))) continue
    if (seen.has(url)) continue
    seen.add(url)
    out.push(url)
    if (out.length >= limit) break
  }
  return out
}

/** fetch 站内图片 URL → 压缩 dataURI；失败返回 null（自动带图链路静默跳过，不阻塞出题）。 */
async function urlToQuizImage(url: string): Promise<string | null> {
  try {
    const res = await safeFetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) return null
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(new Error('read fail'))
      r.readAsDataURL(blob)
    })
    const img = await loadImageEl(dataUrl)
    return await compressImageElToLimit(img)
  } catch {
    return null
  }
}

/** 把 /api/quiz、/api/quiz-points 的报错转成可读中文
 *  （服务端 500 会透传上游原始英文错误，直接展示对用户不友好）。 */
function friendlyQuizError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '')
  if (!msg) return 'AI 服务暂时不可用，请稍后重试'
  if (/API request failed|Failed to fetch|fetch failed|NetworkError|ECONN|socket|network/i.test(msg)) {
    return 'AI 服务暂时不可用，请稍后重试；多次失败请到「设置 → AI 配置」检查'
  }
  if (/timeout|timed out|aborted/i.test(msg)) return '请求超时，请检查网络后重试'
  if (/Unexpected|JSON|parse/i.test(msg)) return 'AI 返回格式异常，请重试一次'
  return msg
}

// ---------- 知识点 ----------
interface PointItem {
  id: string
  text: string
  importance: 'core' | 'secondary'
  source: 'ai' | 'manual'
}

// ---------- 题型配置（Step 2） ----------
// 可选题型与 /api/quiz 的 VALID_TYPES 对齐：单选/多选/判断/填空/简答；
// 连线题（match）API 暂不支持，不列入。
const QUESTION_TYPES = [
  { key: 'choice', label: '单选题', hint: '四选一', def: 5 },
  { key: 'multi', label: '多选题', hint: '多个正确答案', def: 3 },
  { key: 'judge', label: '判断题', hint: '正确 / 错误', def: 4 },
  { key: 'fill', label: '填空题', hint: '补全空缺内容', def: 5 },
  { key: 'short', label: '简答题', hint: '简答要点 · 自评对错', def: 3 },
] as const
type QuestionTypeKey = (typeof QUESTION_TYPES)[number]['key']
const MAX_PER_TYPE = 100

/** 压缩答题图片为 dataURL（≤800px 宽，JPEG 0.8）——简答题上传图片作答用 */
async function compressAnswerImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) {
    // 回退：FileReader 直读
    return new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(new Error('图片读取失败'))
      r.readAsDataURL(file)
    })
  }
  const maxW = 800
  const scale = Math.min(1, maxW / bitmap.width)
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  return canvas.toDataURL('image/jpeg', 0.8)
}
/** 题目个数选择器上限（1–100，按用户要求放开自定义个数）；/api/quiz 两步模式另有
 *  单题型≤100、总数≤100 的服务端限制（与客户端一致） */
const MAX_TOTAL_QUESTIONS = 100

// ---------- 出题期间进度文案 ----------
const POINT_STAGES = ['正在阅读课文…', '正在提炼核心考点…', '正在整理知识点…', '即将完成…']
const GEN_STAGES = ['正在回顾知识点…', '正在编写题目…', '正在核对答案…', '即将完成…']

// ---------- 作答记录（错题本展示「我的答案」用，key = cardId::question） ----------
// 服务端为主（/api/state key=quiz:user-answers），localStorage 仅作离线镜像。
const USER_ANSWERS_KEY = 'sb:quiz:user-answers:v1'
const SERVER_ANSWERS_KEY = 'quiz:user-answers'

export interface QuizUserAnswer {
  userAnswer: string
  at: number
}

export function userAnswerKey(cardId: string, question: string): string {
  return `${cardId}::${question}`
}

/** 内存缓存（避免每次作答都重新拉取）。 */
let answersCache: Record<string, QuizUserAnswer> | null = null

function readLocalAnswers(): Record<string, QuizUserAnswer> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(USER_ANSWERS_KEY)
    return raw
      ? (JSON.parse(raw) as Record<string, QuizUserAnswer>)
      : {}
  } catch {
    return {}
  }
}

function writeLocalAnswers(all: Record<string, QuizUserAnswer>) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(USER_ANSWERS_KEY, JSON.stringify(all))
  } catch {
    /* ignore */
  }
}

function trimAnswers(all: Record<string, QuizUserAnswer>) {
  const keys = Object.keys(all)
  if (keys.length <= 300) return all
  const out: Record<string, QuizUserAnswer> = {}
  for (const k of keys.slice(keys.length - 300)) out[k] = all[k]
  return out
}

/** 服务端优先加载作答记录（首次调用时自动把本地旧数据迁移上服务端）。 */
export async function fetchQuizUserAnswers(): Promise<Record<string, QuizUserAnswer>> {
  if (answersCache) return answersCache
  const local = readLocalAnswers()
  try {
    const values = await getState([SERVER_ANSWERS_KEY])
    const raw = values[SERVER_ANSWERS_KEY]
    if (raw) {
      const server = JSON.parse(raw) as Record<string, QuizUserAnswer>
      const merged = { ...local, ...server }
      answersCache = merged
      // 本地有而服务端没有（旧版本数据）→ 迁移上传
      if (Object.keys(local).some((k) => !(k in server))) {
        void putState(SERVER_ANSWERS_KEY, JSON.stringify(trimAnswers(merged)))
      }
      return merged
    }
    if (Object.keys(local).length > 0) {
      // 服务端为空但本地有 → 全量迁移
      void putState(SERVER_ANSWERS_KEY, JSON.stringify(trimAnswers(local)))
    }
  } catch {
    /* 解析失败 → 使用本地镜像 */
  }
  answersCache = local
  return local
}

/** 记录一次作答（同步写入内存 + 异步落库服务端 + 本地镜像）。 */
export function recordQuizUserAnswer(cardId: string, question: string, userAnswer: string) {
  if (typeof window === 'undefined' || !cardId || !question) return
  void (async () => {
    const all = await fetchQuizUserAnswers()
    all[userAnswerKey(cardId, question)] = {
      userAnswer: userAnswer.slice(0, 500000),
      at: Date.now(),
    }
    writeLocalAnswers(all)
    await putState(SERVER_ANSWERS_KEY, JSON.stringify(trimAnswers(all)))
  })()
}

// ---------- 作答草稿（key 含 cardId，服务端为主 + localStorage 镜像） ----------
const draftKey = (cardId?: string) => `sb:quiz:draft:${cardId || 'adhoc'}`
const draftStateKey = (cardId?: string) => `quiz:draft:${cardId || 'adhoc'}`

interface QuizDraft {
  v: 1
  savedAt: number
  prompted?: boolean
  questions: QuizQuestionX[]
  answers: Record<number, string>
  revealed: number[]
  favorites: number[]
  checkMode: 'all' | 'each'
}

// ---------- 判定 ----------
function normText(s: string): string {
  return s
    .replace(/\s+/g, '')
    .replace(/[。．.，,、；;：:！!？?"'「」『』（）()【】[\]]/g, '')
}

function normJudge(s: string): string {
  const t = (s || '').trim()
  if (['对', '正确', '√', '是', 'T', 'true'].includes(t)) return '正确'
  if (['错', '错误', '×', 'X', '否', 'F', 'false'].includes(t)) return '错误'
  return t
}

/** choice/judge 的标准答案归一：
 *  judge → 「正确/错误」二值；choice → 若 LLM 违约返回「A」-「H」字母，则映射到对应选项全文。 */
function resolveChoiceAnswer(q: QuizQuestionX): string {
  if (q.type === 'judge') return normJudge(q.answer)
  const ans = (q.answer || '').trim()
  const opts = q.options ?? []
  if (opts.length > 0 && /^[A-Ha-h]$/.test(ans)) {
    const idx = ans.toUpperCase().charCodeAt(0) - 65
    if (idx >= 0 && idx < opts.length) return opts[idx]
  }
  return ans
}

/** 多选题正确答案解析：兼容「选项文本、选项文本」与「A、C」字母两种 LLM 输出。 */
function parseMultiCorrect(q: QuizQuestionX): string[] {
  const parts = (q.answer || '')
    .split(/[、,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const opts = q.options ?? []
  if (opts.length > 0 && parts.length > 0 && parts.every((p) => /^[A-Ha-h]$/.test(p))) {
    const mapped = parts.map((p) => opts[p.toUpperCase().charCodeAt(0) - 65])
    if (mapped.length === parts.length && mapped.every(Boolean)) return mapped
  }
  return parts
}

/** null = 需要自评（简答题） */
function gradeAnswer(q: QuizQuestionX, userAns: string): boolean | null {
  const ans = (userAns || '').trim()
  if (!ans) return false
  switch (q.type) {
    case 'choice':
      return ans === resolveChoiceAnswer(q)
    case 'judge':
      return normJudge(ans) === normJudge(q.answer)
    case 'multi': {
      const picked = ans
        .split(MULTI_SEP)
        .map((s) => s.trim())
        .filter(Boolean)
      const correct = parseMultiCorrect(q)
      if (picked.length === 0 || picked.length !== correct.length) return false
      return [...picked].sort().join('\u0002') === [...correct].sort().join('\u0002')
    }
    case 'fill': {
      if (normText(ans) === normText(q.answer)) return true
      const ua = ans
        .split(/[、,，;；]/)
        .map((s) => normText(s))
        .filter(Boolean)
      const ca = q.answer
        .split(/[、,，;；]/)
        .map((s) => normText(s))
        .filter(Boolean)
      return ua.length > 1 && ua.length === ca.length && ua.every((x, i) => x === ca[i])
    }
    case 'short':
    default:
      return null
  }
}

function formatDraftAge(ts: number): string {
  const min = Math.max(1, Math.round((Date.now() - ts) / 60000))
  if (min < 60) return `${min} 分钟前`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} 小时前`
  return `${Math.round(h / 24)} 天前`
}

/** 试卷默认标题：「试卷 M月D日 HH:mm」 */
function defaultPaperTitle(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `试卷 ${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`
}

interface QuizPanelProps {
  content: string
  keywords: string[]
  /** 错题/收藏上报归属卡 */
  cardId?: string
  cardTitle?: string
  /** 答对后自动移除错题 — 答对N次后 */
  autoRemove?: number
  /** AI 出题后自动存入试卷夹（未传时挂载自取 /api/settings，默认开） */
  quizAutoPaper?: boolean
}

type Step = 'idle' | 'points' | 'types' | 'generating' | 'answering'

export function QuizPanel({
  content,
  keywords,
  cardId,
  cardTitle,
  autoRemove = 2,
  quizAutoPaper,
}: QuizPanelProps) {
  // ---- 划词浮动菜单（容器 = 面板根 div，朗读音色随设置懒取） ----
  const settings = useSettingsLite()
  const rootRef = React.useRef<HTMLDivElement>(null)

  // ---- AI 出题自动存试卷夹（props 未传时挂载自取设置，默认开） ----
  const [autoPaperSelf, setAutoPaperSelf] = React.useState(true)
  const autoPaperOn = quizAutoPaper ?? autoPaperSelf
  React.useEffect(() => {
    if (quizAutoPaper !== undefined) return
    let alive = true
    void (async () => {
      try {
        const res = await safeFetch('/api/settings')
        if (!res.ok) return
        const data = (await res.json()) as { quizAutoPaper?: unknown }
        if (alive && typeof data.quizAutoPaper === 'boolean') {
          setAutoPaperSelf(data.quizAutoPaper)
        }
      } catch {
        /* 读取失败保持默认（开） */
      }
    })()
    return () => {
      alive = false
    }
  }, [quizAutoPaper])
  // ---- 向导步骤 ----
  // 始终从 idle 开始：必须由用户点「开始出题」显式触发，
  // 不再因背书卡有内容就自动进入 points 步骤（避免每次打开都自动弹题）。
  const [step, setStep] = React.useState<Step>('idle')
  /** Step2 生成题目失败的友好错误（留在出题中视图，可重试）。 */
  const [genError, setGenError] = React.useState<string | null>(null)

  // ---- Step1 知识点 ----
  const [points, setPoints] = React.useState<PointItem[]>([])
  const [selectedPoints, setSelectedPoints] = React.useState<Set<string>>(new Set())
  const [pointsLoading, setPointsLoading] = React.useState(false)
  const [pointsError, setPointsError] = React.useState<string | null>(null)
  /** 图片出题：随知识点提取一起上传的课文图片（≤3 张）。 */
  const [pointImages, setPointImages] = React.useState<QuizImageItem[]>([])
  const [editingPoint, setEditingPoint] = React.useState<PointItem | null>(null)
  const [editText, setEditText] = React.useState('')
  const [editImportance, setEditImportance] = React.useState<'core' | 'secondary'>('core')
  const [addOpen, setAddOpen] = React.useState(false)
  const [addText, setAddText] = React.useState('')
  const [addImportance, setAddImportance] = React.useState<'core' | 'secondary'>('core')

  // ---- Step2 题型数量（题目类型多选 + 题目个数 1–20）----
  const [typeCounts, setTypeCounts] = React.useState<Record<QuestionTypeKey, number>>({
    choice: 5,
    multi: 3,
    judge: 4,
    fill: 5,
    short: 3,
  })
  const totalCount = React.useMemo(
    () => Object.values(typeCounts).reduce((a, b) => a + b, 0),
    [typeCounts],
  )

  // ---- 自定义出题要求（可选）：随 types + count 一起提交给 /api/quiz 的 requirements 字段 ----
  // 例：侧重第二章、题目要难、每题附解析、只用填空和简答。留空则按默认规则出题。
  const [requirements, setRequirements] = React.useState('')

  // ---- 自定义出题类型与个数：生成时随 types + count 一起提交给 /api/quiz ----
  /** 题型多选开关：勾选 → 恢复默认数量（不超总题数上限）；取消 → 清零 */
  const toggleTypeSelected = (key: QuestionTypeKey) => {
    if (typeCounts[key] > 0) {
      setTypeCounts((prev) => ({ ...prev, [key]: 0 }))
      return
    }
    const room = MAX_TOTAL_QUESTIONS - totalCount
    if (room <= 0) {
      toast.warning(`总题数已达上限 ${MAX_TOTAL_QUESTIONS} 道，请先减少其他题型的数量`)
      return
    }
    const def = QUESTION_TYPES.find((t) => t.key === key)?.def ?? 1
    setTypeCounts((prev) => ({ ...prev, [key]: Math.max(1, Math.min(def, room)) }))
  }

  /** 总题数 +1：加给当前数量最少且未满的已选题型，保持均衡 */
  const increaseTotal = () => {
    if (totalCount >= MAX_TOTAL_QUESTIONS) return
    const active = QUESTION_TYPES.filter((t) => typeCounts[t.key] > 0)
    if (active.length === 0) {
      toast.warning('请先选择至少一种题型')
      return
    }
    const withRoom = active.filter((t) => typeCounts[t.key] < MAX_PER_TYPE)
    if (withRoom.length === 0) {
      toast.warning(`单种题型最多 ${MAX_PER_TYPE} 道，可勾选更多题型来增加总题数`)
      return
    }
    const target = [...withRoom].sort((a, b) => typeCounts[a.key] - typeCounts[b.key])[0]
    setTypeCounts((prev) => ({ ...prev, [target.key]: prev[target.key] + 1 }))
  }

  /** 总题数 -1：从当前数量最多的已选题型减 1（减到 0 即自动取消该题型） */
  const decreaseTotal = () => {
    if (totalCount <= 1) return
    const active = QUESTION_TYPES.filter((t) => typeCounts[t.key] > 0)
    if (active.length === 0) return
    const target = [...active].sort((a, b) => typeCounts[b.key] - typeCounts[a.key])[0]
    setTypeCounts((prev) => ({ ...prev, [target.key]: Math.max(0, prev[target.key] - 1) }))
  }

  /** 直接设定总题数（1–100）：在已选题型间均衡分配，超出单题型上限的部分轮补给仍有余量的题型 */
  const setTotalQuestions = (n: number) => {
    const target = Math.max(1, Math.min(MAX_TOTAL_QUESTIONS, Math.floor(Number(n)) || 1))
    const active = QUESTION_TYPES.filter((t) => typeCounts[t.key] > 0)
    if (active.length === 0) {
      toast.warning('请先选择至少一种题型')
      return
    }
    const next = { ...typeCounts }
    const base = Math.floor(target / active.length)
    const rem = target % active.length
    active.forEach((t, i) => {
      next[t.key] = Math.min(MAX_PER_TYPE, base + (i < rem ? 1 : 0))
    })
    let left = target - active.reduce((a, t) => a + next[t.key], 0)
    while (left > 0) {
      const before = left
      for (const t of active) {
        if (left <= 0) break
        if (next[t.key] < MAX_PER_TYPE) {
          next[t.key] += 1
          left -= 1
        }
      }
      if (left === before) break // 所有已选题型均已满
    }
    setTypeCounts(next)
    if (left > 0) {
      toast(`当前 ${active.length} 种题型最多共出 ${target - left} 道题，可勾选更多题型`)
    }
  }

  // ---- 加载进度文案 ----
  const [stageIdx, setStageIdx] = React.useState(0)
  const stageLenRef = React.useRef(POINT_STAGES.length)
  const stageTimer = React.useRef<number | null>(null)
  const startStages = React.useCallback((len: number) => {
    stageLenRef.current = len
    setStageIdx(0)
    if (stageTimer.current) window.clearInterval(stageTimer.current)
    stageTimer.current = window.setInterval(() => {
      setStageIdx((i) => Math.min(i + 1, stageLenRef.current - 1))
    }, 2600)
  }, [])
  const stopStages = React.useCallback(() => {
    if (stageTimer.current) {
      window.clearInterval(stageTimer.current)
      stageTimer.current = null
    }
  }, [])
  React.useEffect(() => stopStages, [stopStages])

  // ---- 作答 ----
  const [questions, setQuestions] = React.useState<QuizQuestionX[]>([])
  const [answers, setAnswers] = React.useState<Record<number, string>>({})
  const [revealed, setRevealed] = React.useState<Set<number>>(new Set())
  const [favorites, setFavorites] = React.useState<Set<number>>(new Set())
  const [checkMode, setCheckMode] = React.useState<'all' | 'each'>('all')
  const [checked, setChecked] = React.useState(false)
  const [selfJudge, setSelfJudge] = React.useState<Record<number, boolean>>({})
  const [reported, setReported] = React.useState<Set<number>>(new Set())
  // 改判覆盖（手动或 AI 改题后翻转判定，覆盖规则匹配结果）
  const [override, setOverride] = React.useState<Record<number, boolean>>({})
  const [aiJudging, setAiJudging] = React.useState<Set<number>>(new Set())
  /** AI 批改（grade）返回的完整结果 — 题目卡片内富媒体展示得分/评语/要点 */
  const [aiGrades, setAiGrades] = React.useState<Record<number, GradeResult>>({})
  /** 「我不会」标记的题号 — 立即按答错上报并强制计错。 */
  const [dontKnow, setDontKnow] = React.useState<Set<number>>(new Set())
  const [quizStart, setQuizStart] = React.useState<number>(Date.now())

  // ---- 草稿恢复 ----
  const [pendingDraft, setPendingDraft] = React.useState<QuizDraft | null>(null)
  const draftCheckedRef = React.useRef(false)

  // ---- 试卷夹：存为试卷 / 打开试卷夹 / 答题图片放大 ----
  const [saveOpen, setSaveOpen] = React.useState(false)
  const [paperTitle, setPaperTitle] = React.useState(defaultPaperTitle)
  const [savingPaper, setSavingPaper] = React.useState(false)
  const [papersOpen, setPapersOpen] = React.useState(false)
  const [zoomImg, setZoomImg] = React.useState<string | null>(null)

  /** 把当前题目存为试卷（POST /api/papers，source:'ai'）
   *  opts.auto：出题后自动保存（成功 toast 带「打开试卷夹」入口）
   *  itemsOverride：生成后立刻保存时传入（此时 setQuestions 尚未提交，闭包里是旧值） */
  const saveAsPaper = async (
    title?: string,
    opts?: { auto?: boolean },
    itemsOverride?: QuizQuestionX[],
  ) => {
    const items = itemsOverride ?? questions
    if (items.length === 0) {
      toast.warning('当前没有题目，先生成题目再保存')
      return
    }
    if (!cardId) {
      toast.error('缺少书本信息，无法保存到试卷夹')
      return
    }
    setSavingPaper(true)
    try {
      const res = await safeFetch('/api/papers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardId,
          title: (title ?? '').trim() || defaultPaperTitle(),
          items,
          source: 'ai',
        }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(err.error || '保存失败')
      }
      setSaveOpen(false)
      if (opts?.auto) {
        toast.success('已生成并自动存入试卷夹', {
          description: '可在试卷夹中随时重练',
          action: {
            label: '打开试卷夹',
            onClick: () => setPapersOpen(true),
          },
        })
      } else {
        toast.success('已存入试卷夹，可随时重练')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSavingPaper(false)
    }
  }

  /** 试卷夹「开始练习」：把试卷题目载入当前作答流（富媒体题目按原样作答） */
  const practicePaper = React.useCallback(
    (items: unknown[], title: string) => {
      const qs = (Array.isArray(items) ? items : []).filter(
        (q): q is QuizQuestionX =>
          !!q &&
          typeof q === 'object' &&
          typeof (q as QuizQuestionX).question === 'string' &&
          typeof (q as QuizQuestionX).answer === 'string' &&
          VALID_TYPES.includes((q as QuizQuestionX).type),
      )
      if (qs.length === 0) {
        toast.error('这份试卷没有可练习的题目')
        return
      }
      setPapersOpen(false)
      setQuestions(qs)
      setAnswers({})
      setRevealed(new Set())
      setFavorites(new Set())
      setChecked(false)
      setSelfJudge({})
      setReported(new Set())
      setDontKnow(new Set())
      setOverride({})
      setAiGrades({})
      setAiJudging(new Set())
      setQuizStart(Date.now())
      setStep('answering')
      toast.success(`已载入试卷「${title}」，共 ${qs.length} 题`)
    },
    [],
  )

  // ---- Step1：AI 提炼知识点（可附带课文图片，服务端先 OCR 再提炼） ----
  // 出题时自动把卡内容里的课文图片（![alt](/api/upload/…)）转成 dataURI 随
  // images 参数发出（≤MAX_AUTO_IMAGES 张，失败静默跳过）；与手动上传的图片合并后
  // 不超过服务端 MAX_IMAGES（5 张）。
  const fetchPoints = React.useCallback(async () => {
    if (!content.trim() && pointImages.length === 0) return
    setPointsLoading(true)
    setPointsError(null)
    startStages(POINT_STAGES.length)
    try {
      const images: string[] = [...pointImages.map((i) => i.dataUrl)]
      const room = Math.max(0, Math.min(MAX_AUTO_IMAGES, MAX_QUIZ_IMAGES - images.length))
      if (room > 0 && content.trim()) {
        const urls = extractCardImageUrls(content, room)
        if (urls.length > 0) {
          const settled = await Promise.allSettled(urls.map((u) => urlToQuizImage(u)))
          for (const s of settled) {
            if (s.status === 'fulfilled' && s.value) images.push(s.value)
          }
        }
      }
      const res = await safeFetch('/api/quiz-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          ...(images.length > 0 ? { images } : {}),
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || '知识点生成失败')
      }
      const data = (await res.json()) as {
        points?: { text: string; importance: 'core' | 'secondary' }[]
      }
      const pts: PointItem[] = (data.points ?? []).map((p, i) => ({
        id: `pt-${i}-${p.text.slice(0, 8)}`,
        text: p.text,
        importance: p.importance === 'core' ? 'core' : 'secondary',
        source: 'ai' as const,
      }))
      if (pts.length === 0) throw new Error('AI 未返回知识点，请重试')
      setPoints(pts)
      setSelectedPoints(new Set(pts.map((p) => p.id)))
    } catch (err) {
      const friendly = friendlyQuizError(err)
      // 图片识别链路失败时给出「可退回文字出题」的引导，避免用户卡死在图片模式
      setPointsError(
        pointImages.length > 0 && /暂时不可用|超时|格式异常/.test(friendly)
          ? `${friendly}；也可以移除图片，改用课文文字直接出题`
          : friendly,
      )
    } finally {
      stopStages()
      setPointsLoading(false)
    }
  }, [content, pointImages, startStages, stopStages])

  // ---- 图片出题：选择 / 压缩 / 移除 ----
  const handlePointImagesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // allow re-picking the same file
    if (files.length === 0) return
    const room = MAX_POINT_IMAGES - pointImages.length
    if (room <= 0) {
      toast.warning(`图片最多上传 ${MAX_POINT_IMAGES} 张`)
      return
    }
    if (files.length > room) {
      toast.warning(`图片最多上传 ${MAX_POINT_IMAGES} 张，已保留前 ${room} 张`)
    }
    const results = await Promise.allSettled(
      files.slice(0, room).map((f) => compressQuizImage(f)),
    )
    const urls: string[] = []
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') urls.push(r.value)
      else toast.error(`第 ${i + 1} 张图片处理失败`)
    })
    if (urls.length > 0) {
      setPointImages((prev) => [
        ...prev,
        ...urls.map((dataUrl) => ({
          id: `pimg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
        })),
      ])
      toast.success(`已添加 ${urls.length} 张图片，将随知识点一起识别`)
    }
  }

  const removePointImage = (id: string) => {
    setPointImages((prev) => prev.filter((p) => p.id !== id))
  }

  // 打开出题面板 / 切换向导步骤时，通知阅读器关闭划词弹层（避免遮挡）
  React.useEffect(() => {
    window.dispatchEvent(new CustomEvent('sb-close-selection'))
  }, [step])

  // 首次进入：从服务端检测同卡片的作答草稿 → 弹「恢复上次作答？」
  // （服务端为主，localStorage 只作离线镜像；发现仅本地有旧草稿时自动迁移上传）
  React.useEffect(() => {
    draftCheckedRef.current = true
    let alive = true
    void (async () => {
      const validate = (d: unknown): d is QuizDraft => {
        const x = d as QuizDraft
        const ok =
          x?.v === 1 &&
          Array.isArray(x.questions) &&
          x.questions.some(
            (q) =>
              q &&
              typeof q.question === 'string' &&
              typeof q.answer === 'string' &&
              VALID_TYPES.includes(q.type),
          ) &&
          !x.prompted
        return ok
      }
      // 1) 服务端草稿
      try {
        const values = await getState([draftStateKey(cardId)])
        const raw = values[draftStateKey(cardId)]
        if (raw) {
          const d = JSON.parse(raw) as QuizDraft
          if (alive && validate(d)) setPendingDraft(d)
          return
        }
      } catch {
        /* 服务端不可用 → 回退本地 */
      }
      // 2) 本地旧草稿（迁移上传后仍可恢复）
      try {
        const raw = window.localStorage.getItem(draftKey(cardId))
        if (!raw) return
        const d = JSON.parse(raw) as QuizDraft
        if (validate(d)) {
          if (alive) setPendingDraft(d)
          void putState(draftStateKey(cardId), raw) // 迁移到服务端
        }
      } catch {
        /* ignore */
      }
    })()
    return () => {
      alive = false
    }
  }, [cardId])

  // 进入 Step1 且尚无知识点数据时自动拉取（含草稿取消后的进入）
  React.useEffect(() => {
    if (!draftCheckedRef.current) return
    if (step === 'points' && points.length === 0 && !pointsLoading && !pointsError) {
      void fetchPoints()
    }
  }, [step, points.length, pointsLoading, pointsError, fetchPoints])

  const clearDraftStorage = React.useCallback(() => {
    void deleteState(draftStateKey(cardId))
    try {
      window.localStorage.removeItem(draftKey(cardId))
    } catch {
      /* ignore */
    }
  }, [cardId])

  const dismissDraft = () => {
    setPendingDraft(null)
    // 标记「已提示过」并写回服务端（+本地镜像），不再重复弹窗
    void (async () => {
      let d: QuizDraft | null = null
      try {
        const values = await getState([draftStateKey(cardId)])
        const raw = values[draftStateKey(cardId)]
        if (raw) d = JSON.parse(raw) as QuizDraft
      } catch {}
      if (!d) {
        try {
          const raw = window.localStorage.getItem(draftKey(cardId))
          if (raw) d = JSON.parse(raw) as QuizDraft
        } catch {}
      }
      if (d) {
        d.prompted = true
        const s = JSON.stringify(d)
        void putState(draftStateKey(cardId), s)
        try {
          window.localStorage.setItem(draftKey(cardId), s)
        } catch {}
      }
    })()
  }

  const restoreDraft = (d: QuizDraft) => {
    const qs = (d.questions || []).filter(
      (q): q is QuizQuestionX =>
        !!q &&
        typeof q.question === 'string' &&
        typeof q.answer === 'string' &&
        VALID_TYPES.includes(q.type),
    )
    setPendingDraft(null)
    if (qs.length === 0) return
    setQuestions(qs)
    setAnswers(d.answers ?? {})
    setRevealed(new Set(Array.isArray(d.revealed) ? d.revealed : []))
    setFavorites(new Set(Array.isArray(d.favorites) ? d.favorites : []))
    setCheckMode(d.checkMode === 'each' ? 'each' : 'all')
    setChecked(false)
    setSelfJudge({})
    setReported(new Set())
    setDontKnow(new Set())
    setAiGrades({})
    setQuizStart(Date.now())
    setStep('answering')
    toast.success('已恢复上次作答')
  }

  const saveDraft = () => {
    if (questions.length === 0) return
    const draft: QuizDraft = {
      v: 1,
      savedAt: Date.now(),
      questions,
      answers,
      revealed: [...revealed],
      favorites: [...favorites],
      checkMode,
    }
    const s = JSON.stringify(draft)
    // 服务端为主 + 本地镜像（离线兜底）
    void putState(draftStateKey(cardId), s)
    try {
      window.localStorage.setItem(draftKey(cardId), s)
    } catch {
      /* ignore */
    }
    toast.success('已添加到草稿（已存服务端），下次打开可恢复')
  }

  // ---- Step2 → 生成题目 ----
  const generate = async () => {
    const sel = points.filter((p) => selectedPoints.has(p.id))
    if (sel.length === 0) {
      toast.warning('请至少选择一个知识点')
      return
    }
    setStep('generating')
    setGenError(null)
    startStages(GEN_STAGES.length)
    try {
      const res = await safeFetch('/api/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          keywords,
          points: sel.map((p) => ({ text: p.text, importance: p.importance })),
          // 题目类型多选结果 + 各题型数量（/api/quiz 两步模式字段：数量为 0 的题型不出题）
          types: typeCounts,
          // 题目个数（总题数，兼容字段：两步模式按 types 各项之和出题）
          count: totalCount,
          // 自定义出题要求（可选）：追加到 AI 系统提示，影响生成题目的侧重点/难度/格式
          requirements: requirements.trim(),
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || '出题失败')
      }
      const data = (await res.json()) as { questions?: QuizQuestionX[] }
      const qs = (data.questions ?? []).filter(
        (q): q is QuizQuestionX =>
          !!q && typeof q.question === 'string' && typeof q.answer === 'string',
      )
      if (qs.length === 0) throw new Error('AI 未返回有效题目，请重试')
      setQuestions(qs)
      setAnswers({})
      setRevealed(new Set())
      setFavorites(new Set())
      setChecked(false)
      setSelfJudge({})
      setReported(new Set())
      setDontKnow(new Set())
      setAiGrades({})
      setQuizStart(Date.now())
      clearDraftStorage()
      setStep('answering')
      toast.success(`已生成 ${qs.length} 道题`)
      // 出题后存试卷夹：设置开启 → 自动保存（默认）；关闭 → 弹手动保存弹窗
      if (autoPaperOn) {
        void saveAsPaper(undefined, { auto: true }, qs)
      } else {
        setPaperTitle(defaultPaperTitle())
        setSaveOpen(true)
      }
    } catch (err) {
      // 友好中文错误（含服务端消息）留在「出题中」视图，提供重试 / 返回
      setGenError(friendlyQuizError(err))
    } finally {
      stopStages()
    }
  }

  // ---- 错题/收藏上报 ----
  const reportItem = (q: QuizQuestionX, right: boolean, userAns: string, silent = false) => {
    const isJudge = q.type === 'judge'
    void fetch('/api/quiz-items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId,
        cardTitle,
        // 判断题按双选项单选上报、多选按填空上报（答案即选项文本），便于错题本重练
        type: isJudge ? 'choice' : q.type,
        question: q.question,
        answer: isJudge ? normJudge(q.answer) : q.answer,
        options: isJudge ? ['正确', '错误'] : q.type === 'multi' ? [] : (q.options ?? []),
        result: right ? 'right' : 'wrong',
        autoRemove,
        durationSec: Math.min(600, Math.round((Date.now() - quizStart) / 1000)),
        userAnswer: userAns.slice(0, 500000),
      }),
    }).catch(() => {})
    recordQuizUserAnswer(cardId || '', q.question, userAns)
    if (!silent && !right) toast.warning('已加入错题本')
  }

  // ---- 逐题检查：查看答案 ----
  const toggleReveal = (idx: number) => {
    const q = questions[idx]
    if (!q) return
    const willReveal = !revealed.has(idx)
    setRevealed((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
    if (!willReveal || reported.has(idx)) return
    const g = gradeAnswer(q, answers[idx] || '')
    if (g === null) return // 简答题：等自评
    setReported((prev) => new Set(prev).add(idx))
    reportItem(q, g, answers[idx] || '')
  }

  // ---- 简答题自评（对/错计入错题） ----
  const judgeSelf = (idx: number, right: boolean) => {
    setSelfJudge((prev) => ({ ...prev, [idx]: right }))
    if (reported.has(idx)) return
    setReported((prev) => new Set(prev).add(idx))
    const q = questions[idx]
    if (q) reportItem(q, right, answers[idx] || '')
  }

  // ---- 改判：规则批改过严时手动翻转对/错（覆盖原判定，静默重报） ----
  const manualOverride = (idx: number, right: boolean) => {
    setOverride((prev) => ({ ...prev, [idx]: right }))
    // 手动改判后清掉旧 AI 批改结果，避免展示与当前判定矛盾的说明
    setAiGrades((prev) => {
      const next = { ...prev }
      delete next[idx]
      return next
    })
    if (!reported.has(idx)) {
      setReported((prev) => new Set(prev).add(idx))
    }
    const q = questions[idx]
    if (q) reportItem(q, right, answers[idx] || '', true)
    toast.success(right ? '已改判为「答对」' : '已改判为「答错」')
  }

  // ---- AI 批改：把题目/学生答案/标准答案交给 AI 判定并给分 + 评语 + 要点 ----
  // 适用于所有题型：填空/简答/选择/判断/多选统一走 /api/quiz action:'grade'。
  // 客观题（选择/判断/多选）由 AI 解释为什么对/错；主观题（填空/简答）由 AI
  // 判定对错程度（right/partial/wrong）并给分，替代/补充规则匹配的过严判定。
  const aiRejudge = async (idx: number) => {
    const q = questions[idx]
    if (!q) return
    const userAns = answers[idx] || ''
    setAiJudging((prev) => new Set(prev).add(idx))
    const tid = toast.loading('AI 正在批改…')
    try {
      const res = await safeFetch('/api/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'grade',
          question: q.question,
          userAnswer: userAns,
          correctAnswer: q.type === 'judge' ? normJudge(q.answer) : q.answer,
          type: q.type,
          options: q.type === 'judge' ? ['正确', '错误'] : q.options ?? [],
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'AI 批改失败')
      }
      const data = (await res.json()) as GradeResult
      const right = gradeToRight(data)
      setOverride((prev) => ({ ...prev, [idx]: right }))
      // AI 批改完整结果落状态 → 答案卡片内展示得分徽标 + 评语 + 要点
      setAiGrades((prev) => ({ ...prev, [idx]: data }))
      if (!reported.has(idx)) {
        setReported((prev) => new Set(prev).add(idx))
      }
      reportItem(q, right, userAns, true)
      const label = gradeLabel(data.correct)
      toast.success(`${label} · ${data.score}分：${data.comment || 'AI 已批改'}`, { id: tid })
    } catch (err) {
      toast.error('AI 批改失败：' + (err instanceof Error ? err.message : '未知错误'), { id: tid })
    } finally {
      setAiJudging((prev) => {
        const n = new Set(prev)
        n.delete(idx)
        return n
      })
    }
  }

  // ---- 「我不会」：立即按答错上报，展示答案并锁定输入 ----
  const markDontKnow = (idx: number) => {
    const q = questions[idx]
    if (!q || revealed.has(idx) || reported.has(idx)) return
    setDontKnow((prev) => new Set(prev).add(idx))
    setReported((prev) => new Set(prev).add(idx))
    setRevealed((prev) => new Set(prev).add(idx))
    reportItem(q, false, (answers[idx] || '').trim() || '（我不会）')
  }

  // ---- 统一检查：全部作答完一次性判分 ----
  const runUnifiedCheck = () => {
    const unanswered = questions.filter(
      (_, i) => !reported.has(i) && !(answers[i] || '').trim(),
    ).length
    if (unanswered > 0) {
      toast.warning(`还有 ${unanswered} 道题未作答，请先完成`)
      return
    }
    setChecked(true)
    setRevealed(new Set(questions.map((_, i) => i)))
    let wrong = 0
    const newReported = new Set<number>()
    questions.forEach((q, i) => {
      if (reported.has(i)) {
        newReported.add(i) // 「我不会」等已上报的题保持原判，不重复上报
        return
      }
      if (q.type === 'short') return // 简答题等待自评
      const right = gradeAnswer(q, answers[i] || '') === true
      newReported.add(i)
      if (!right) wrong++
      reportItem(q, right, answers[i] || '', true)
    })
    setReported(newReported)
    const shortCount = questions.filter((q) => q.type === 'short').length
    if (shortCount > 0) {
      toast(
        `${wrong > 0 ? `答错 ${wrong} 题；` : ''}${shortCount} 道简答题请对照参考答案自评`,
      )
    } else if (wrong > 0) {
      toast.warning(`${wrong} 道题已加入错题本`)
    } else {
      toast.success('全部答对，太棒了！')
    }
  }

  const answeredCount = questions.filter(
    (_, i) => (answers[i] || '').trim() || dontKnow.has(i),
  ).length

  const score = React.useMemo(() => {
    let total = 0
    let right = 0
    questions.forEach((q, i) => {
      if (!reported.has(i)) return
      total++
      if (override[i] !== undefined) {
        if (override[i]) right++
      } else if (q.type === 'short') {
        if (selfJudge[i]) right++
      } else if (!dontKnow.has(i) && gradeAnswer(q, answers[i] || '') === true) {
        right++
      }
    })
    return { total, right }
  }, [questions, reported, selfJudge, answers, dontKnow, override])

  const clearAnswers = () => {
    setAnswers({})
    setRevealed(new Set())
    setChecked(false)
    setSelfJudge({})
    setReported(new Set())
    setDontKnow(new Set())
    setOverride({})
    setAiGrades({})
    setAiJudging(new Set())
    setQuizStart(Date.now())
  }

  // ---- 收藏 ----
  const toggleFavorite = (idx: number) => {
    const q = questions[idx]
    if (!q) return
    const willFav = !favorites.has(idx)
    setFavorites((prev) => {
      const next = new Set(prev)
      if (willFav) next.add(idx)
      else next.delete(idx)
      return next
    })
    const isJudge = q.type === 'judge'
    void fetch('/api/quiz-items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId,
        cardTitle,
        type: isJudge ? 'choice' : q.type,
        question: q.question,
        answer: isJudge ? normJudge(q.answer) : q.answer,
        options: isJudge ? ['正确', '错误'] : q.type === 'multi' ? [] : (q.options ?? []),
        favorite: willFav,
      }),
    })
      .then(() => toast.success(willFav ? '已收藏题目' : '已取消收藏'))
      .catch(() => toast.error('收藏失败，请重试'))
  }

  // ---- 知识点操作 ----
  const allSelected = points.length > 0 && points.every((p) => selectedPoints.has(p.id))
  const toggleAllPoints = () => {
    setSelectedPoints(allSelected ? new Set() : new Set(points.map((p) => p.id)))
  }
  const togglePoint = (id: string) => {
    setSelectedPoints((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  // 反选：已选的取消、未选的勾上
  const invertPoints = () => {
    setSelectedPoints(
      (prev) => new Set(points.filter((p) => !prev.has(p.id)).map((p) => p.id)),
    )
  }
  const openEditPoint = (p: PointItem) => {
    setEditingPoint(p)
    setEditText(p.text)
    setEditImportance(p.importance)
  }
  const saveEditPoint = () => {
    const text = editText.trim()
    if (!text) {
      toast.warning('知识点内容不能为空')
      return
    }
    if (editingPoint) {
      setPoints((prev) =>
        prev.map((p) =>
          p.id === editingPoint.id ? { ...p, text, importance: editImportance } : p,
        ),
      )
    }
    setEditingPoint(null)
    toast.success('已更新知识点')
  }
  const addPoint = () => {
    const text = addText.trim()
    if (!text) {
      toast.warning('请输入知识点内容')
      return
    }
    const item: PointItem = {
      id: `pt-m-${Date.now()}`,
      text,
      importance: addImportance,
      source: 'manual',
    }
    setPoints((prev) => [...prev, item])
    setSelectedPoints((prev) => new Set(prev).add(item.id))
    setAddText('')
    setAddImportance('core')
    setAddOpen(false)
    toast.success('已添加知识点')
  }

  const setAnswer = (idx: number, val: string) => {
    setAnswers((prev) => ({ ...prev, [idx]: val }))
  }

  const toggleMultiOption = (idx: number, opt: string) => {
    setAnswers((prev) => {
      const cur = (prev[idx] || '').split(MULTI_SEP).filter(Boolean)
      const next = cur.includes(opt) ? cur.filter((o) => o !== opt) : [...cur, opt]
      return { ...prev, [idx]: next.join(MULTI_SEP) }
    })
  }

  return (
    <div ref={rootRef} className="flex min-h-[62vh] flex-col">
      {/* ================= 空闲入口 ================= */}
      {step === 'idle' && (
        <IdleView
          canStart={!!content.trim() || pointImages.length > 0}
          onStart={() => setStep('points')}
          onOpenPapers={() => setPapersOpen(true)}
          extra={
            !content.trim() ? (
              <PointImagesRow
                images={pointImages}
                onFilesChange={handlePointImagesChange}
                onRemove={removePointImage}
                className="w-full max-w-xs"
              />
            ) : null
          }
        />
      )}

      {/* ================= Step 1 选择知识点 ================= */}
      {step === 'points' && (
        <div className="flex flex-1 flex-col">
          <StepHeader
            title="选择知识点"
            onBack={() => setStep('idle')}
            right={
              <div className="flex items-center gap-2 text-xs">
                {/* 试卷夹入口：知识点步骤右上角直接可见 */}
                <button
                  type="button"
                  aria-label="试卷夹"
                  title="打开试卷夹"
                  onClick={() => setPapersOpen(true)}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <FolderOpen className="size-4" />
                </button>
                {points.length > 0 && !pointsLoading ? (
                  <>
                    <button
                      type="button"
                      onClick={toggleAllPoints}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {allSelected ? '取消全选' : '全选'}
                    </button>
                    <span className="text-muted-foreground/40">·</span>
                    <button
                      type="button"
                      onClick={invertPoints}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      反选
                    </button>
                  </>
                ) : null}
              </div>
            }
          />
          <PointImagesRow
            images={pointImages}
            disabled={pointsLoading}
            showRegen={pointImages.length > 0 && points.length > 0 && !pointsLoading}
            onRegen={() => void fetchPoints()}
            onFilesChange={handlePointImagesChange}
            onRemove={removePointImage}
            className="mb-2"
          />
          {pointsLoading || (!pointsError && points.length === 0) ? (
            <ProgressView
              text={POINT_STAGES[Math.min(stageIdx, POINT_STAGES.length - 1)]}
              sub="AI 正在从课文中提炼知识点"
            />
          ) : pointsError ? (
            <ErrorView message={pointsError} onRetry={() => void fetchPoints()} />
          ) : (
            <>
              <p className="px-1 pb-2 text-xs text-muted-foreground">
                AI 从课文提炼出 {points.length} 个知识点，勾选出题范围
              </p>
              <div className="flex flex-col gap-2">
                {points.map((p, i) => (
                  <PointCard
                    key={p.id}
                    index={i}
                    point={p}
                    selected={selectedPoints.has(p.id)}
                    onToggle={() => togglePoint(p.id)}
                    onEdit={() => openEditPoint(p)}
                  />
                ))}
              </div>
              <div className="sticky bottom-0 mt-6 rounded-2xl border border-border bg-card/95 p-3 shadow-lg shadow-black/5 backdrop-blur">
                <p className="pb-2 text-center text-xs text-muted-foreground">
                  已选 {selectedPoints.size} / {points.length} 个知识点
                </p>
                <div className="flex gap-2.5">
                  <Button
                    variant="outline"
                    className="h-12 flex-1 rounded-2xl text-base"
                    onClick={() => setAddOpen(true)}
                  >
                    <Plus className="size-4" /> 添加知识点
                  </Button>
                  <Button
                    className="h-12 flex-[1.3] rounded-full bg-zinc-900 text-base font-semibold text-white hover:bg-zinc-800"
                    disabled={selectedPoints.size === 0}
                    onClick={() => setStep('types')}
                  >
                    下一步 <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================= Step 2 选择题型 ================= */}
      {step === 'types' && (
        <div className="flex flex-1 flex-col">
          <StepHeader
            title="选择题型"
            onBack={() => setStep('points')}
            right={<span className="text-xs text-muted-foreground">共 {totalCount} 题</span>}
          />

          {/* 题目类型多选：勾选要出的题型（连线题 API 暂不支持，未列出） */}
          <div className="rounded-2xl border border-border bg-card px-4 py-3">
            <p className="text-sm font-bold">题目类型</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              多选要出的题型（连线题暂不支持），可在下方微调每种题的数量
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {QUESTION_TYPES.map((t) => {
                const on = typeCounts[t.key] > 0
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${on ? '取消' : '选择'}${t.label}`}
                    onClick={() => toggleTypeSelected(t.key)}
                    className={cn(
                      'rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors',
                      on
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border-border bg-card text-muted-foreground hover:bg-accent',
                    )}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 题目个数：1–100 步进器（+/- 均衡增减，可直接输入总题数） */}
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">题目个数</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                1–{MAX_TOTAL_QUESTIONS} 道题，自动均衡分配到已选题型
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SquareBtn label="减少总题数" disabled={totalCount <= 1} onClick={decreaseTotal}>
                <Minus className="size-4" />
              </SquareBtn>
              <span className="flex h-9 min-w-14 items-center justify-center rounded-full bg-muted px-1.5">
                <input
                  type="number"
                  min={1}
                  max={MAX_TOTAL_QUESTIONS}
                  value={totalCount}
                  onChange={(e) => setTotalQuestions(Number(e.target.value))}
                  aria-label="题目个数"
                  className="w-7 bg-transparent text-center text-sm font-bold text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-xs text-muted-foreground">题</span>
              </span>
              <SquareBtn
                label="增加总题数"
                disabled={totalCount >= MAX_TOTAL_QUESTIONS}
                onClick={increaseTotal}
              >
                <Plus className="size-4" />
              </SquareBtn>
            </div>
          </div>

          <p className="mt-3 px-1 text-xs text-muted-foreground">各题型数量微调</p>
          <div className="mt-1.5 flex flex-col gap-2.5">
            {QUESTION_TYPES.map((t) => {
              const n = typeCounts[t.key]
              return (
                <div
                  key={t.key}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold">{t.label}</p>
                    <p className="text-[11px] text-muted-foreground">{t.hint}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <SquareBtn
                      label={`减少${t.label}数量`}
                      disabled={n <= 0}
                      onClick={() =>
                        setTypeCounts((prev) => ({ ...prev, [t.key]: Math.max(0, n - 1) }))
                      }
                    >
                      <Minus className="size-4" />
                    </SquareBtn>
                    <span className="flex h-9 min-w-14 items-center justify-center rounded-full bg-muted px-1.5">
                      <input
                        type="number"
                        min={0}
                        max={MAX_PER_TYPE}
                        value={n}
                        onChange={(e) => {
                          // 单题型 ≤100，且总题数 ≤100（其他题型已占 totalCount - n）
                          const cap = Math.max(
                            0,
                            Math.min(MAX_PER_TYPE, MAX_TOTAL_QUESTIONS - (totalCount - n)),
                          )
                          const v = Math.max(
                            0,
                            Math.min(cap, Math.floor(Number(e.target.value) || 0)),
                          )
                          setTypeCounts((prev) => ({ ...prev, [t.key]: v }))
                        }}
                        aria-label={`${t.label}数量`}
                        className="w-7 bg-transparent text-center text-sm font-bold text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="text-xs text-muted-foreground">题</span>
                    </span>
                    <SquareBtn
                      label={`增加${t.label}数量`}
                      disabled={n >= MAX_PER_TYPE || totalCount >= MAX_TOTAL_QUESTIONS}
                      onClick={() =>
                        setTypeCounts((prev) => ({
                          ...prev,
                          [t.key]: Math.min(MAX_PER_TYPE, n + 1),
                        }))
                      }
                    >
                      <Plus className="size-4" />
                    </SquareBtn>
                  </div>
                </div>
              )
            })}
          </div>

          {/* 自定义出题要求（可选）：追加到 AI 系统提示，影响侧重点/难度/格式 */}
          <div className="mt-2.5 rounded-2xl border border-border bg-card px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold">自定义要求（可选）</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  例如：侧重第二章、题目要难、每题附解析、只用填空和简答
                </p>
              </div>
            </div>
            <Textarea
              value={requirements}
              onChange={(e) => setRequirements(e.target.value.slice(0, 1000))}
              rows={2}
              placeholder="输入对出题的自定义要求，留空则按默认规则出题…（可语音输入）"
              aria-label="自定义出题要求"
              className="mt-2 text-sm"
            />
            <div className="mt-1.5 flex items-center justify-end">
              <VoiceInput
                size="sm"
                context="quiz"
                onText={(t) =>
                  setRequirements((p) => (p + t).slice(0, 1000))
                }
              />
            </div>
          </div>

          <div className="sticky bottom-0 mt-6 rounded-2xl border border-border bg-card/95 p-3 shadow-lg shadow-black/5 backdrop-blur">
            <p className="pb-2 text-center text-xs text-muted-foreground">
              将根据已选的 {selectedPoints.size} 个知识点出 {totalCount} 道题
            </p>
            <Button
              className="h-12 w-full rounded-full bg-zinc-900 text-base font-semibold text-white hover:bg-zinc-800"
              disabled={totalCount === 0}
              onClick={() => void generate()}
            >
              下一步 <ChevronRight className="size-4" />
            </Button>
            {questions.length > 0 && (
              <button
                type="button"
                onClick={() => setStep('answering')}
                className="mt-2 w-full text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                返回已生成的 {questions.length} 道题
              </button>
            )}
          </div>
        </div>
      )}

      {/* ================= 出题中 ================= */}
      {step === 'generating' &&
        (genError ? (
          <ErrorView
            message={genError}
            onRetry={() => {
              setGenError(null)
              void generate()
            }}
            onBack={() => {
              setGenError(null)
              setStep('types')
            }}
            backLabel="返回修改题型"
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-5 py-16 text-center">
            <div className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10">
              <Loader2 className="size-8 animate-spin text-emerald-600" />
            </div>
            <div>
              <p className="text-sm font-bold">
                {GEN_STAGES[Math.min(stageIdx, GEN_STAGES.length - 1)]}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                AI 正在根据 {selectedPoints.size} 个知识点编写 {totalCount} 道题，请稍候…
              </p>
            </div>
            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/3 animate-pulse rounded-full bg-emerald-500/70" />
            </div>
          </div>
        ))}

      {/* ================= 作答 ================= */}
      {step === 'answering' && questions.length > 0 && (
        <div className="flex flex-1 flex-col">
          <StepHeader
            title="开始答题"
            onBack={() => setStep('types')}
            right={
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  aria-label="打开试卷夹"
                  title="打开试卷夹"
                  onClick={() => setPapersOpen(true)}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <FolderOpen className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="存为试卷"
                  onClick={() => {
                    setPaperTitle(defaultPaperTitle())
                    setSaveOpen(true)
                  }}
                  className="flex items-center gap-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <FolderPlus className="size-3.5" /> 存为试卷
                </button>
                <button
                  type="button"
                  aria-label="存草稿"
                  title="存草稿"
                  onClick={saveDraft}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Save className="size-4" />
                </button>
              </div>
            }
          />

          {/* 检查模式切换 + 进度 */}
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex rounded-full bg-muted p-0.5">
              {(
                [
                  { key: 'all', label: '统一检查' },
                  { key: 'each', label: '逐题检查' },
                ] as const
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setCheckMode(m.key)}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                    checkMode === m.key ? 'bg-zinc-900 text-white' : 'text-muted-foreground',
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted-foreground">
              已答 {answeredCount} / {questions.length}
            </span>
          </div>

          <ol className="flex flex-col gap-3">
            {questions.map((q, idx) => {
              const isJudge = q.type === 'judge'
              const isMulti = q.type === 'multi'
              const isChoice = q.type === 'choice'
              const isShort = q.type === 'short'
              const userAnswer = answers[idx] || ''
              const isRevealed = revealed.has(idx) || (checkMode === 'all' && checked)
              const isReported = reported.has(idx)
              const options = isJudge ? ['正确', '错误'] : (q.options ?? [])
              const pickedSet = isMulti
                ? new Set(userAnswer.split(MULTI_SEP).filter(Boolean))
                : null
              const hasOverride = override[idx] !== undefined
              const isRight = hasOverride
                ? override[idx]
                : dontKnow.has(idx)
                  ? false
                  : isShort
                    ? selfJudge[idx] === true
                    : gradeAnswer(q, userAnswer) === true
              const multiCorrect = isMulti ? parseMultiCorrect(q) : null
              // 展示用参考答案（判断归一 / 多选拼接）— 供 RichAI 富媒体渲染
              const answerText = isJudge
                ? normJudge(q.answer)
                : isMulti
                  ? (multiCorrect ?? []).join('、')
                  : q.answer

              return (
                <li key={idx}>
                  <Card className="gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <span className="shrink-0 pt-0.5 text-xs font-semibold text-muted-foreground">
                          {idx + 1}.
                        </span>
                        {/* 题干富媒体渲染（LaTeX/表格/加粗等；____ 填空位转虚线空位） */}
                        <RichAI
                          content={renderQuestionRich(q.question)}
                          className="min-w-0 flex-1"
                        />
                      </div>
                      <Badge variant="secondary" className={cn('shrink-0', badgeTone(q.type))}>
                        {TYPE_LABEL[q.type]}
                      </Badge>
                      <button
                        type="button"
                        aria-label={favorites.has(idx) ? '取消收藏' : '收藏题目'}
                        onClick={() => toggleFavorite(idx)}
                        className={cn(
                          'shrink-0 rounded-full p-1.5 transition-colors',
                          favorites.has(idx)
                            ? 'text-amber-400 hover:text-amber-500'
                            : 'text-muted-foreground/50 hover:text-amber-400',
                        )}
                      >
                        <Star
                          className="size-4"
                          strokeWidth={1.75}
                          fill={favorites.has(idx) ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>

                    {/* 选择 / 多选 / 判断 */}
                    {(isChoice || isJudge || isMulti) && (
                      <div className="flex flex-col gap-1.5">
                        {options.map((opt, oIdx) => {
                          const selected = isMulti
                            ? pickedSet?.has(opt) ?? false
                            : userAnswer === opt
                          const correctOpt = isRevealed
                            ? isMulti
                              ? multiCorrect?.includes(opt) ?? false
                              : opt === resolveChoiceAnswer(q)
                            : false
                          const wrongPick = isRevealed && selected && !correctOpt
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={isRevealed}
                              onClick={() =>
                                isMulti ? toggleMultiOption(idx, opt) : setAnswer(idx, opt)
                              }
                              className={cn(
                                'flex min-h-[44px] min-w-0 items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors',
                                !isRevealed && selected
                                  ? 'border-emerald-500/50 bg-emerald-500/10'
                                  : 'hover:bg-accent',
                                correctOpt &&
                                  'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                                wrongPick &&
                                  'border-destructive/40 bg-destructive/10 text-destructive',
                              )}
                            >
                              <span className="min-w-0 flex-1 break-words">
                                {isChoice && (
                                  <span className="mr-1.5 font-semibold text-muted-foreground">
                                    {String.fromCharCode(65 + oIdx)}.
                                  </span>
                                )}
                                {opt}
                              </span>
                              {correctOpt && (
                                <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                              )}
                              {wrongPick && <XCircle className="size-4 shrink-0 text-destructive" />}
                              {isMulti && !isRevealed && selected && (
                                <Check className="size-4 shrink-0 text-emerald-600" />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}

                    {/* 填空 / 简答（均支持语音输入 + 简答支持图片上传） */}
                    {(q.type === 'fill' || isShort) && (
                      <div className="flex flex-col gap-2">
                        {isShort ? (
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-end gap-1.5">
                              <Textarea
                                value={userAnswer}
                                onChange={(e) => setAnswer(idx, e.target.value)}
                                placeholder="在此输入你的答案…（可语音输入 / 上传图片）"
                                rows={3}
                                disabled={isRevealed}
                                className="min-w-0 flex-1 text-sm"
                              />
                              <VoiceInput
                                size="sm"
                                context="quiz"
                                disabled={isRevealed}
                                onText={(t) =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [idx]: (prev[idx] || '') + t,
                                  }))
                                }
                              />
                            </div>
                            {/* 简答题上传图片作答 */}
                            <label
                              className={cn(
                                'flex w-fit cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent',
                                isRevealed && 'pointer-events-none opacity-40',
                              )}
                            >
                              <ImagePlus className="size-3" strokeWidth={1.75} />
                              上传图片作答
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                disabled={isRevealed}
                                onChange={async (e) => {
                                  const f = e.target.files?.[0]
                                  e.target.value = ''
                                  if (!f) return
                                  if (!f.type.startsWith('image/')) {
                                    toast.error('请选择图片文件')
                                    return
                                  }
                                  const tid = toast.loading('正在处理图片…')
                                  try {
                                    const dataUrl = await compressAnswerImage(f)
                                    setAnswers((prev) => ({
                                      ...prev,
                                      [idx]: (prev[idx] || '') + `\n![答题图片](${dataUrl})`,
                                    }))
                                    toast.success('图片已附加', { id: tid })
                                  } catch {
                                    toast.error('图片处理失败', { id: tid })
                                  }
                                }}
                              />
                            </label>
                            {/* 已上传图片预览（不溢出，点击可全屏放大） */}
                            {userAnswer.includes('![答题图片]') && (
                              <div className="flex max-w-full flex-wrap gap-1.5">
                                {userAnswer
                                  .match(/!\[答题图片\]\(([^)]+)\)/g)
                                  ?.slice(0, 4)
                                  .map((m, i) => {
                                    const url = m.match(/\(([^)]+)\)/)?.[1] ?? ''
                                    return (
                                      <button
                                        key={i}
                                        type="button"
                                        aria-label={`放大答题图片${i + 1}`}
                                        onClick={() => setZoomImg(url)}
                                        className="max-w-full overflow-hidden rounded-lg"
                                      >
                                        <img
                                          src={url}
                                          alt={`答题图片${i + 1}`}
                                          className="h-16 max-w-full rounded-lg border border-border object-cover"
                                        />
                                      </button>
                                    )
                                  })}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <Input
                              value={userAnswer}
                              onChange={(e) => setAnswer(idx, e.target.value)}
                              placeholder="在此输入你的答案…（可语音输入）"
                              disabled={isRevealed}
                              className="min-w-0 flex-1"
                            />
                            <VoiceInput
                              size="sm"
                              context="quiz"
                              disabled={isRevealed}
                              onText={(t) =>
                                // 函数式追加：避免录音期间answers变化的闭包过期问题
                                setAnswers((prev) => ({
                                  ...prev,
                                  [idx]: (prev[idx] || '') + t,
                                }))
                              }
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* 答案 */}
                    {isRevealed && (
                      <div className="min-w-0 overflow-hidden break-words rounded-md border bg-muted/30 px-3 py-2 text-sm">
                        <p className="break-words">
                          <span className="text-muted-foreground">参考答案：</span>
                        </p>
                        {/* 参考答案富媒体渲染（AI 答案可含 LaTeX/表格/加粗等） */}
                        <RichAI
                          content={answerText}
                          className="break-words font-medium text-emerald-700 dark:text-emerald-300"
                        />
                        {isMulti && (
                          <p className="mt-1 break-words text-xs text-muted-foreground">
                            你的选择：
                            {userAnswer.split(MULTI_SEP).filter(Boolean).join('、') || '（未作答）'}
                          </p>
                        )}
                        {isShort && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            简答题请对照参考答案，自评对错
                          </p>
                        )}
                        {/* AI 批改结果 — 得分徽标 + 评语 + 正确答案要点（富媒体渲染） */}
                        {aiGrades[idx] ? (
                          <AIGradeBlock grade={aiGrades[idx]} />
                        ) : null}
                      </div>
                    )}

                    {/* 简答题自评 + AI 批改（自评前即可调用 AI 判定给分） */}
                    {isRevealed && isShort && !isReported && (
                      <div className="flex flex-col gap-2">
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            className="h-10 flex-1 rounded-full border-destructive/40 text-sm text-destructive hover:bg-destructive/10"
                            onClick={() => judgeSelf(idx, false)}
                          >
                            <XCircle className="size-4" /> 答错了
                          </Button>
                          <Button
                            className="h-10 flex-1 rounded-full bg-emerald-600 text-sm text-white hover:bg-emerald-700"
                            onClick={() => judgeSelf(idx, true)}
                          >
                            <CheckCircle2 className="size-4" /> 答对了
                          </Button>
                        </div>
                        <button
                          type="button"
                          disabled={aiJudging.has(idx) || !userAnswer.trim()}
                          onClick={() => void aiRejudge(idx)}
                          className="flex items-center justify-center gap-1 rounded-full border border-emerald-300 px-3 py-1.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-40 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/30"
                        >
                          {aiJudging.has(idx) ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Sparkles className="size-3" />
                          )}
                          AI 批改（自动判定 + 得分 + 评语）
                        </button>
                      </div>
                    )}

                    {/* 判定结果 + 改判/AI批改（规则批改过严时可纠正；多题型统一支持） */}
                    {isReported && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs font-medium">
                        {isRight ? (
                          <span className="flex items-center gap-1 text-emerald-600">
                            <CheckCircle2 className="size-3.5" /> 答对
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-destructive">
                            <XCircle className="size-3.5" /> 答错
                          </span>
                        )}
                        {hasOverride && (
                          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                            已改判
                          </span>
                        )}
                        {/* 改判按钮：手动翻转对/错（覆盖规则判定，静默重报错题统计） */}
                        <button
                          type="button"
                          disabled={aiJudging.has(idx)}
                          onClick={() => manualOverride(idx, !isRight)}
                          className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
                        >
                          改判为{isRight ? '错' : '对'}
                        </button>
                        {/* AI 批改：交给 AI 判定给分 + 评语 + 要点（所有题型统一） */}
                        <button
                          type="button"
                          disabled={aiJudging.has(idx)}
                          onClick={() => void aiRejudge(idx)}
                          className="flex items-center gap-0.5 rounded-full border border-emerald-300 px-2 py-0.5 text-[11px] text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-40 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/30"
                        >
                          {aiJudging.has(idx) ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Sparkles className="size-3" />
                          )}
                          AI 批改
                        </button>
                      </div>
                    )}

                    {/* 「我不会」+ 逐题检查按钮 */}
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isRevealed || isReported}
                        onClick={() => markDontKnow(idx)}
                        className="h-8 rounded-full border-destructive/40 px-3 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <XCircle className="size-3.5" /> 我不会
                      </Button>
                      {checkMode === 'each' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleReveal(idx)}
                          className="text-xs text-muted-foreground"
                        >
                          {isRevealed ? (
                            <>
                              <EyeOff className="size-3" /> 隐藏答案
                            </>
                          ) : (
                            <>
                              <Eye className="size-3" /> 查看答案
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </Card>
                </li>
              )
            })}
          </ol>

          {/* 得分 */}
          {score.total > 0 && (
            <div className="mt-3 flex items-center justify-between rounded-xl border bg-muted/30 px-4 py-2.5 text-sm">
              <span className="text-muted-foreground">
                练习得分{questions.some((q) => q.type === 'short') ? '（简答按自评计）' : ''}
              </span>
              <span className="font-bold">
                {score.right} / {score.total}
              </span>
            </div>
          )}

          {/* 底部操作 */}
          <div className="sticky bottom-0 mt-6 rounded-2xl border border-border bg-card/95 p-3 shadow-lg shadow-black/5 backdrop-blur">
            {checkMode === 'all' && !checked ? (
              <Button
                className="h-12 w-full rounded-full bg-zinc-900 text-base font-semibold text-white hover:bg-zinc-800"
                onClick={runUnifiedCheck}
              >
                <CheckCircle2 className="size-4" /> 检查答案
              </Button>
            ) : (
              <Button
                variant="outline"
                className="h-11 w-full rounded-full text-sm text-muted-foreground"
                onClick={clearAnswers}
              >
                <RotateCcw className="size-3.5" /> 清空答题
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ================= 编辑知识点 ================= */}
      <Dialog open={!!editingPoint} onOpenChange={(o) => !o && setEditingPoint(null)}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>编辑知识点</DialogTitle>
            <DialogDescription>修改知识点文字与重要度</DialogDescription>
          </DialogHeader>
          <Textarea
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            rows={3}
            className="text-sm"
            placeholder="知识点内容"
          />
          <div className="flex items-center justify-end">
            <VoiceInput
              size="sm"
              context="quiz"
              onText={(t) => setEditText((p) => (p ? p + t : t))}
            />
          </div>
          <ImportancePicker value={editImportance} onChange={setEditImportance} />
          <DialogFooter className="gap-2">
            <Button variant="outline" className="flex-1 rounded-full" onClick={() => setEditingPoint(null)}>
              取消
            </Button>
            <Button
              className="flex-1 rounded-full bg-zinc-900 text-white hover:bg-zinc-800"
              onClick={saveEditPoint}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================= 添加知识点 ================= */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>添加知识点</DialogTitle>
            <DialogDescription>手动补充一个需要考察的知识点</DialogDescription>
          </DialogHeader>
          <Textarea
            value={addText}
            onChange={(e) => setAddText(e.target.value)}
            rows={3}
            className="text-sm"
            placeholder="例如：本文的中心思想…（可语音输入）"
          />
          <div className="flex items-center justify-end">
            <VoiceInput
              size="sm"
              context="quiz"
              onText={(t) => setAddText((p) => (p ? p + t : t))}
            />
          </div>
          <ImportancePicker value={addImportance} onChange={setAddImportance} />
          <DialogFooter className="gap-2">
            <Button variant="outline" className="flex-1 rounded-full" onClick={() => setAddOpen(false)}>
              取消
            </Button>
            <Button
              className="flex-1 rounded-full bg-zinc-900 text-white hover:bg-zinc-800"
              onClick={addPoint}
            >
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================= 恢复草稿 ================= */}
      <Dialog
        open={!!pendingDraft}
        onOpenChange={(o) => {
          if (!o) dismissDraft()
        }}
      >
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>恢复上次作答？</DialogTitle>
            <DialogDescription>
              {pendingDraft &&
                `检测到 ${pendingDraft.questions.length} 道题的作答草稿（${formatDraftAge(pendingDraft.savedAt)}保存），可继续作答。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" className="flex-1 rounded-full" onClick={dismissDraft}>
              不恢复
            </Button>
            <Button
              className="flex-1 rounded-full bg-zinc-900 text-white hover:bg-zinc-800"
              onClick={() => pendingDraft && restoreDraft(pendingDraft)}
            >
              恢复作答
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================= 存为试卷 ================= */}
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>存为试卷</DialogTitle>
            <DialogDescription>
              把当前 {questions.length} 道题保存到试卷夹，可随时重练
            </DialogDescription>
          </DialogHeader>
          <Input
            value={paperTitle}
            onChange={(e) => setPaperTitle(e.target.value)}
            placeholder="试卷标题"
            aria-label="试卷标题"
            className="h-11 rounded-xl"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !savingPaper) void saveAsPaper(paperTitle)
            }}
          />
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              className="flex-1 rounded-full"
              onClick={() => setSaveOpen(false)}
              disabled={savingPaper}
            >
              取消
            </Button>
            <Button
              className="flex-1 rounded-full bg-zinc-900 text-white hover:bg-zinc-800"
              onClick={() => void saveAsPaper(paperTitle)}
              disabled={savingPaper || !paperTitle.trim() || questions.length === 0}
            >
              {savingPaper ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FolderPlus className="size-4" />
              )}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================= 答题图片全屏放大 ================= */}
      <Dialog open={!!zoomImg} onOpenChange={(o) => !o && setZoomImg(null)}>
        <DialogContent className="rounded-2xl p-4 sm:max-w-2xl [&>button:last-child]:z-10">
          <DialogHeader className="sr-only">
            <DialogTitle>答题图片</DialogTitle>
            <DialogDescription>放大查看答题图片</DialogDescription>
          </DialogHeader>
          {zoomImg && (
            <img
              src={zoomImg}
              alt="答题图片（放大）"
              className="max-h-[85dvh] w-full rounded-xl bg-muted/40 object-contain"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* ================= 试卷夹（按书本划分，含批量管理与重练） ================= */}
      <PapersView
        open={papersOpen}
        onOpenChange={setPapersOpen}
        cardId={cardId || ''}
        cardTitle={cardTitle || '当前书本'}
        onPractice={practicePaper}
      />

      {/* 划词浮动菜单：题干 / 答案 / AI 批改讲解选区 → 朗读 / 复制 / 搜索 */}
      <TextSelectionMenu containerRef={rootRef} settings={settings} ttsContext="reader" />
    </div>
  )
}

// ---------- 小组件 ----------

// 向导头部：返回箭头 + 居中标题 + 右侧动作
function StepHeader({
  title,
  onBack,
  right,
}: {
  title: string
  onBack?: () => void
  right?: React.ReactNode
}) {
  return (
    <div className="relative mb-3 flex items-center justify-between gap-2 py-2">
      {onBack ? (
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="-ml-1 shrink-0 rounded-full p-1.5 transition-colors hover:bg-accent"
        >
          <ChevronLeft className="size-5" strokeWidth={2} />
        </button>
      ) : (
        <span className="size-8 shrink-0" />
      )}
      <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-base font-bold">
        {title}
      </h2>
      <div className="flex min-w-8 shrink-0 items-center justify-end">{right}</div>
    </div>
  )
}

// 知识点卡片：黑色圆形勾选框 + 文字 + 标签 chips + 编辑铅笔
function PointCard({
  index,
  point,
  selected,
  onToggle,
  onEdit,
}: {
  index: number
  point: PointItem
  selected: boolean
  onToggle: () => void
  onEdit: () => void
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border bg-card p-3.5 transition-colors',
        selected ? 'border-zinc-900/60 dark:border-zinc-100/40' : 'border-border',
      )}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={`选择知识点${index + 1}：${point.text}`}
          onClick={onToggle}
          className={cn(
            'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
            selected
              ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
              : 'border-zinc-400 bg-transparent text-transparent dark:border-zinc-600',
          )}
        >
          <Check className="size-3" strokeWidth={3} />
        </button>
        <div className="min-w-0 flex-1 cursor-pointer select-none" onClick={onToggle}>
          {/* AI 提炼的知识点同样走富媒体渲染（纯文本兼容） */}
          <RichAI content={point.text} />
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {point.source === 'ai' ? 'AI生成' : '手动添加'}
            </span>
            {point.importance === 'core' ? (
              <span className="rounded-md bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                核心
              </span>
            ) : (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                次要
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label="编辑知识点"
          onClick={onEdit}
          className="shrink-0 rounded-full p-1.5 text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
        >
          <Pencil className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

// 白色圆角方形 − / + 按钮
function SquareBtn({
  children,
  label,
  disabled,
  onClick,
}: {
  children: React.ReactNode
  label: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  )
}

// 重要度选择（核心 / 次要）
function ImportancePicker({
  value,
  onChange,
}: {
  value: 'core' | 'secondary'
  onChange: (v: 'core' | 'secondary') => void
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs text-muted-foreground">重要度</p>
      <div className="flex gap-2">
        {(
          [
            { key: 'core', label: '核心' },
            { key: 'secondary', label: '次要' },
          ] as const
        ).map((o) => (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            className={cn(
              'h-10 flex-1 rounded-xl border text-sm font-medium transition-colors',
              value === o.key
                ? o.key === 'core'
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  : 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                : 'border-border bg-card text-muted-foreground hover:bg-accent',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// 加载进度视图
function ProgressView({ text, sub }: { text: string; sub?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-14 text-center">
      <div className="flex size-14 items-center justify-center rounded-full bg-emerald-500/10">
        <Loader2 className="size-7 animate-spin text-emerald-600" />
      </div>
      <div>
        <p className="text-sm font-bold">{text}</p>
        {sub && <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
    </div>
  )
}

// 错误重试视图（重试重新执行失败步骤，可选返回上一步修改）
function ErrorView({
  message,
  onRetry,
  onBack,
  backLabel = '返回',
}: {
  message: string
  onRetry: () => void
  onBack?: () => void
  backLabel?: string
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-14 text-center">
      <AlertCircle className="size-9 text-destructive/70" strokeWidth={1.5} />
      <p className="max-w-64 text-sm text-muted-foreground">{message}</p>
      <div className="flex items-center gap-2.5">
        {onBack && (
          <Button
            variant="outline"
            className="h-10 rounded-full px-6 text-sm"
            onClick={onBack}
          >
            {backLabel}
          </Button>
        )}
        <Button
          className="h-10 rounded-full bg-zinc-900 px-8 text-sm font-semibold text-white hover:bg-zinc-800"
          onClick={onRetry}
        >
          重试
        </Button>
      </div>
    </div>
  )
}

// 空闲入口视图
function IdleView({
  canStart,
  onStart,
  onOpenPapers,
  extra,
}: {
  canStart: boolean
  onStart: () => void
  /** 打开试卷夹（AI 出题主界面显眼的次级入口） */
  onOpenPapers?: () => void
  /** 附加内容（如图片出题上传行） */
  extra?: React.ReactNode
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 py-14 text-center">
      <FileQuestion className="size-10 text-muted-foreground/30" strokeWidth={1.5} />
      <div>
        <p className="text-sm font-bold">AI 智能出题</p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          先选择知识点，再选择题型与数量
          <br />
          统一检查 · 错题自动收集 · 支持存草稿
        </p>
      </div>
      <Button
        disabled={!canStart}
        onClick={onStart}
        className="h-12 rounded-full bg-zinc-900 px-10 text-base font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
      >
        <Sparkles className="size-4" /> 开始出题
      </Button>
      {/* 试卷夹入口：主按钮正下方的显眼次级按钮（历史试卷搜索/排序/批量管理/重练） */}
      {onOpenPapers && (
        <Button
          type="button"
          variant="outline"
          onClick={onOpenPapers}
          className="h-11 w-full max-w-[17rem] rounded-2xl border-border bg-card text-sm font-medium shadow-sm"
        >
          <FolderOpen className="size-4" /> 试卷夹 · 历史试卷
        </Button>
      )}
      {!canStart && <p className="text-xs text-destructive">当前背书卡内容为空，无法出题</p>}
      {extra}
    </div>
  )
}

// 图片出题上传行：选择课文图片（≤3张），AI 先 OCR 识别再提炼知识点
function PointImagesRow({
  images,
  onFilesChange,
  onRemove,
  onRegen,
  showRegen = false,
  disabled = false,
  className,
}: {
  images: QuizImageItem[]
  onFilesChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  onRemove: (id: string) => void
  onRegen?: () => void
  showRegen?: boolean
  disabled?: boolean
  className?: string
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  return (
    <div
      className={cn(
        'rounded-2xl border border-dashed border-border bg-card/60 p-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium">图片出题（可选）</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            上传课文照片（最多 {MAX_POINT_IMAGES} 张），AI 会先识别图中文字再提炼知识点
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {showRegen && (
            <button
              type="button"
              onClick={onRegen}
              className="rounded-full px-2 py-1 text-xs text-emerald-600 transition-colors hover:bg-emerald-500/10 dark:text-emerald-400"
            >
              重新提炼
            </button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 rounded-full text-xs"
            disabled={disabled || images.length >= MAX_POINT_IMAGES}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus className="size-3.5" /> 上传图片
          </Button>
        </div>
      </div>
      {images.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {images.map((img) => (
            <div key={img.id} className="relative">
              <img
                src={img.dataUrl}
                alt="课文图片"
                className="size-14 rounded-lg border border-border object-cover"
              />
              <button
                type="button"
                aria-label="移除图片"
                disabled={disabled}
                onClick={() => onRemove(img.id)}
                className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-destructive text-white shadow disabled:opacity-50"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={onFilesChange}
      />
    </div>
  )
}

// 题型徽标配色
function badgeTone(t: QuizTypeX): string {
  switch (t) {
    case 'choice':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    case 'multi':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
    case 'judge':
      return 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
    default:
      return 'bg-secondary'
  }
}

// AI 批改结果展示：判定等级徽标 + 得分徽标 + 评语 + 正确答案要点（富媒体渲染）
// 由 /api/quiz action:'grade' 返回的 GradeResult 渲染。简答/填空给出对错程度与得分；
// 选择/判断/多选则由 AI 解释为什么对/错（keyPoints 给出"正确选项是 X，因为…"）。
function AIGradeBlock({ grade }: { grade: GradeResult }) {
  const kpText =
    grade.keyPoints && grade.keyPoints.length > 0
      ? grade.keyPoints.map((p, i) => `${i + 1}. ${p}`).join('\n')
      : ''
  return (
    <div className="mt-2 min-w-0 rounded-md border border-emerald-300/60 bg-emerald-500/5 px-2.5 py-2 dark:border-emerald-800/60">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          <Sparkles className="size-3" /> AI 批改
        </span>
        <span
          className={cn(
            'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
            gradeBadgeTone(grade.correct),
          )}
        >
          {gradeLabel(grade.correct)}
        </span>
        <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white dark:bg-emerald-700">
          {grade.score}分
        </span>
      </div>
      {grade.comment ? (
        <RichAI content={grade.comment} className="text-xs" />
      ) : null}
      {kpText ? (
        <div className="mt-1.5">
          <p className="mb-0.5 text-[11px] font-medium text-muted-foreground">正确答案要点：</p>
          <RichAI content={kpText} className="text-xs" />
        </div>
      ) : null}
    </div>
  )
}

/** 题干传入 RichContent 前的预处理：
 *  ____ 填空占位 → 内联 HTML 虚线空位（RichContent 内 rehypeRaw 会原样渲染），
 *  其余内容（LaTeX/表格/加粗等）交给 RichContent 富媒体渲染。 */
function renderQuestionRich(text: string): string {
  if (!text) return ''
  return text.replace(
    /_{2,}/g,
    '<span class="mx-1 inline-block min-w-[3rem] border-b-2 border-dashed border-foreground/40 align-baseline"></span>',
  )
}
