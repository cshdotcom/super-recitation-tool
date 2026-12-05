'use client'

// ChatTool — AI督背 (supervise) & AI问问 (ask) chat panel.
// Features:
//   • 服务端持久化：全部对话（含附图）存 SQLite（/api/chat-log），
//     切卡片/刷新/换设备均从服务端加载历史；删除/清空同步服务端。
//   • 对话模式（conversationId prop，/api/conversations）：侧边栏对话的
//     载入/发送/批量入库/自动重命名；头部提供侧边栏开关、对话内搜索、
//     新建对话、全屏、消息多选、更多（分享/导出/重命名/清空）；监听
//     app:chatSend / app:newConversation 窗口事件；AI 回复的 <thinking> 块
//     渲染为可折叠「💭 思考过程」；追问弹层新建对话后自动补一条 AI 回复。
//   • 全屏模式：Maximize2 切换 fixed inset-0 z-[70] 覆盖层（Esc 退出，
//     消息区充分利用屏幕高度，Safe Area /软键盘适配），三种挂载点通用。
//   • 消息多选（ListChecks）：复制 / 批量删除（DELETE messages {ids}）/
//     导出（格式选择弹窗）/ 分享勾选消息（主对话唯一分享途径）。
//   • 主对话（isMain）：头部菜单隐藏 分享/重命名，仅保留 导出/清空消息。
//   • 语音输入：输入框与 AI 提问卡的自定义回答均支持麦克风一键转文字。
//   • per-reply actions: copy (copy icon) and delete (trash icon — also drops
//     the adjacent user message that this reply answers)
//   • 清空对话 header button with AlertDialog confirmation
//   • AI visual questions: the model may emit a ```ask fenced block with
//     {"question","options"} JSON — rendered as an emerald question card
//     instead of raw code. Tapping an option (or the custom input) sends that
//     text as the user message and marks the card as answered.
//   • long replies render via RichContent (markdown / tables / mermaid /
//     LaTeX / code)，消息区自然滚动（无单条高度限制）。
//   • TTS 朗读：每条 AI 回复可点击喇叭播放（useQuickTts，按 ask/supervise
//     上下文取音色）；顶栏可开关「自动朗读」（默认关，/api/state 记忆）与
//     「音色设置」（引擎/音色/倍速，PATCH /api/settings + sb-voice-prefs-changed）。
//   • 选中文字 / 长按消息菜单（SelectionToolbar）：一套菜单两个来源——选中
//     文字（朗读选中 / 复制 / 划重点 / 追问 / 取消）、长按消息（朗读 / 复制 /
//     导出本条 / 引用追问 / 多选 / 删除），同一时刻只出现一个。触屏走自研
//     选区（use-touch-selection）：关掉系统选词，长按取词、两端泪滴手柄自由
//     拉伸、拖到边缘自动滚动续选、CSS Highlight 画高亮（不改 DOM）；桌面保留
//     系统拖选。浮层可按住顶部把手拖走，偏移记在 localStorage；ask /
//     supervise / 对话模式通用，多选模式自动禁用，浮层无遮罩不阻挡滚动。
//   • 移动端：visualViewport 感知软键盘并等量收窄面板高度（输入框不被遮挡）；
//     小图标按钮用 after 伪元素把触控热区扩到 ≥44px（视觉不变）。
import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  Brain,
  Check,
  ChevronRight,
  Copy,
  Download,
  Highlighter,
  ImagePlus,
  ListChecks,
  Loader2,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  MoreVertical,
  PanelLeft,
  Pause,
  Pencil,
  Plus,
  Quote,
  Search,
  Send,
  Settings2,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { VoiceInput } from '@/components/recitation/voice-input'
import {
  convTypeMeta,
  shareConversationLink,
  type ConversationSummary,
} from '@/components/recitation/chat-sidebar'
import { ConversationShareDialog } from '@/components/recitation/conversation-share-dialog'
import { ConversationExportDialog } from '@/components/recitation/conversation-export-dialog'
import { ImageViewer } from '@/components/recitation/image-viewer'
import { exportMessages, messagesToMarkdown, safeFileName, type ExportMessage } from '@/lib/conversation-export'
import { FOLLOWUP_THINKING_KEY } from '@/components/recitation/followup-popover'

import { useTouchTextSelection } from '@/components/recitation/use-touch-selection'
import { useServerState } from '@/lib/use-server-state'
import { cn } from '@/lib/utils'
import type {
  ChatMessage,
  SettingsData,
  VoicePrefTTS,
  VoiceProvider,
} from '@/lib/types'
import { TTS_VOICES } from '@/lib/types'
import { clampSpeed, useSettingsLite } from '@/lib/voice-prefs'
import { getState, putState } from '@/lib/server-state'
import {
  useQuickTts,
  type QuickTtsPref,
} from '@/components/recitation/tts-player'
import { RichContent } from '@/components/recitation/rich-content'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { splitThinking, stripThinkingForCopy } from '@/lib/chat-text'

const MAX_IMAGES = 4
/** Files smaller than this keep their original data URL; larger get compressed. */
const COMPRESS_OVER = 300 * 1024
const MAX_IMAGE_DIM = 1024
/** 对话模式：传给 /api/chat 的最近消息窗口（含本次提问）。 */
const CONV_CONTEXT_WINDOW = 12
/** 对话打开时，末尾未回复的用户消息在多久内才自动补 AI 回复（追问场景）。 */
const AUTO_REPLY_FRESH_MS = 5 * 60 * 1000

/** 小图标按钮的触控热区扩展（after 伪元素，视觉不变、命中区 ≥44px）。 */
const HIT_AREA =
  "relative after:absolute after:-inset-2 after:rounded-[inherit] after:content-['']"
/** 更矮的文字按钮（如「清空对话」）用更大的外扩半径凑足 44px。 */
const HIT_AREA_LG =
  "relative after:absolute after:-inset-2.5 after:rounded-[inherit] after:content-['']"

/** 移动端图标按钮 ≥44px 触控尺寸，sm 及以上恢复紧凑视觉尺寸。 */
const TOUCH_SM = 'size-11 sm:size-9'
const TOUCH_XS = 'size-11 sm:size-8'
/** VoiceInput 的按钮在子元素上，用 arbitrary child variant 覆盖其尺寸。 */
const TOUCH_MIC = '[&>button]:size-11 sm:[&>button]:size-8'

/** 聚焦输入框后，等软键盘弹出动画结束再把元素滚入可视区（防遮挡兜底）。 */
function keepInputVisible(e: React.FocusEvent<HTMLElement>) {
  const el = e.currentTarget
  window.setTimeout(() => {
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, 350)
}

interface ChatToolProps {
  mode: 'supervise' | 'ask'
  content: string
  /** Ask mode allows attaching images (vision) to user messages. */
  allowImages?: boolean
  /** 当前卡片 id — 对话历史按 cardId+mode 存在服务端。 */
  cardId?: string
  /** App settings（含 voicePrefs）。不传时组件自行拉取 /api/settings 兜底。 */
  settings?: SettingsData | null
  /**
   * 对话模式：绑定 /api/conversations 的对话 id（侧边栏对话）。
   * 设置后历史从 /api/conversations/:id 载入，消息成对入库，
   * 持久化优先于 cardId 的 ChatLog 通道。
   */
  conversationId?: string
  /** 侧边栏开关回调；未传时 dispatch window 'app:toggleChatSidebar'。 */
  onOpenSidebar?: () => void
  /** 活动对话变化通知（组件内新建/切换对话后上报 page.tsx）。 */
  onConversationChange?: (id: string | null) => void
}

interface UIMessage {
  id: string
  /** 服务端 ChatLog 行 id（历史消息与已同步的新消息）。 */
  sid?: string
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  /** 引用原文（选中文字追问 / 引用追问）：展示时折叠，发给 AI 时前置。 */
  quote?: string
  /** 对话模式：服务端消息时间（自动补回复的新鲜度判断用）。 */
  createdAt?: string
}

interface ServerChatMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: string[]
}

/** /api/conversations/:id 返回的消息行。 */
interface ServerConvMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  quote?: string
  createdAt: string
}

interface PendingImage {
  id: string
  dataUrl: string
}

/** Parsed ```ask question block emitted by the AI. */
interface AskBlock {
  question: string
  options: string[]
}

type AskSegment =
  | { kind: 'md'; value: string }
  | { kind: 'ask'; ask: AskBlock }

/** 把一条消息写入服务端 ChatLog，返回行 id（失败返回 null，静默降级）。 */
async function persistMessage(
  cardId: string,
  mode: 'supervise' | 'ask',
  m: UIMessage,
): Promise<string | null> {
  try {
    const res = await fetch('/api/chat-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId,
        mode,
        role: m.role,
        // 卡片模式没有单独的 quote 列：把引用写进正文，重载后仍能看到引用了什么
        content: m.quote ? `【引用原文】\n${m.quote}\n\n${m.content}` : m.content,
        images: m.images ?? [],
      }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { id?: string }
    return data.id ?? null
  } catch {
    return null
  }
}

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Lenient parse of an ```ask payload: tolerates surrounding prose,
 *  pretty-printed newlines and trailing commas. Returns null when the
 *  payload is unusable (caller degrades to plain-text rendering). */
function tryParseAskBlock(raw: string): AskBlock | null {
  const candidates = [raw.trim()]
  const brace = raw.match(/\{[\s\S]*\}/)
  if (brace) candidates.push(brace[0])
  for (const c of candidates) {
    // second pass: strip trailing commas (common model slip)
    for (const t of [c, c.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const obj = JSON.parse(t) as { question?: unknown; options?: unknown }
        if (typeof obj?.question === 'string' && Array.isArray(obj.options)) {
          const options = obj.options
            .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
            .map((o) => o.trim())
            .slice(0, 6)
          const question = obj.question.trim()
          if (question && options.length > 0) {
            return { question, options }
          }
        }
      } catch {
        // try the next candidate
      }
    }
  }
  return null
}

/** Split assistant content into markdown and ```ask segments.
 *  Invalid ask JSON degrades to the raw fenced code block (plain text). */
function splitAskSegments(content: string): AskSegment[] {
  const parts = content.split(/```ask[ \t]*\r?\n?([\s\S]*?)```/g)
  const segs: AskSegment[] = []
  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 0) {
      segs.push({ kind: 'md', value: parts[i] })
      continue
    }
    const ask = tryParseAskBlock(parts[i])
    if (ask) {
      segs.push({ kind: 'ask', ask })
    } else {
      segs.push({ kind: 'md', value: `\`\`\`ask\n${parts[i]}\`\`\`` })
    }
  }
  return segs
}


/** Convert a picked image file to a data URL, compressing oversized ones. */
function processImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.onload = () => {
      const dataUrl = reader.result as string
      if (file.size < COMPRESS_OVER) {
        resolve(dataUrl)
        return
      }
      // client-side compression: canvas, max 1024px, JPEG 0.85
      const img = new Image()
      img.onerror = () => reject(new Error('图片解析失败'))
      img.onload = () => {
        let w = img.width
        let h = img.height
        if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
          const scale = Math.min(MAX_IMAGE_DIM / w, MAX_IMAGE_DIM / h)
          w = Math.round(w * scale)
          h = Math.round(h * scale)
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('无法处理图片'))
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}

// ---------- TTS 朗读（AI 回复播放 / 自动朗读 / 音色设置） ----------

/** 自动朗读开关的服务端 KV key（/api/state，value: 'on' | 'off'）。 */
const autoSpeakKey = (mode: 'supervise' | 'ask') => `chat:autospeak:${mode}`

/** 轻量剥离 markdown 语法用于朗读：去代码围栏标记/图片/链接/强调等，保留文字。 */
function speakableText(raw: string): string {
  let t = raw || ''
  // 自我思考块整块跳过，不朗读
  t = t.replace(/<thinking>[\s\S]*?(<\/thinking>|$)/gi, ' ')
  // 交互式 ask 卡片（JSON）整块跳过，不朗读
  t = t.replace(/```ask[ \t]*\r?\n?[\s\S]*?```/g, ' ')
  // 其余代码围栏：去掉围栏标记，保留内容文字
  t = t.replace(/```[a-zA-Z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/g, '$1')
  // 图片 → 去掉；链接 → 保留文字
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  // 标题 / 引用 / 列表标记
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, '')
  t = t.replace(/^\s*>\s?/gm, '')
  t = t.replace(/^\s*[-*+]\s+/gm, '')
  // 粗斜体 / 行内代码
  t = t.replace(/(\*\*|__)(.*?)\1/g, '$2')
  t = t.replace(/(\*|_)(.*?)\1/g, '$2')
  t = t.replace(/`([^`]+)`/g, '$1')
  // 表格竖线
  t = t.replace(/\|/g, ' ')
  return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function sortVoicesZhFirst(a: SpeechSynthesisVoice, b: SpeechSynthesisVoice): number {
  const az = a.lang.toLowerCase().startsWith('zh') ? 0 : 1
  const bz = b.lang.toLowerCase().startsWith('zh') ? 0 : 1
  if (az !== bz) return az - bz
  return a.name.localeCompare(b.name)
}

/** 加载系统 speechSynthesis 音色（中文优先，SSR 安全，监听 voiceschanged）。 */
function useBrowserVoiceList(active: boolean): SpeechSynthesisVoice[] {
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([])
  React.useEffect(() => {
    if (!active) return
    const synth = window.speechSynthesis
    if (!synth) return
    const load = () => {
      const vs = synth.getVoices()
      if (vs.length > 0) setVoices([...vs].sort(sortVoicesZhFirst))
    }
    load()
    synth.addEventListener('voiceschanged', load)
    return () => {
      synth.removeEventListener('voiceschanged', load)
    }
  }, [active])
  return voices
}

// ---------- ask question card ----------

function AskCard({
  ask,
  answered,
  busy,
  onSend,
}: {
  ask: AskBlock
  /** Text chosen by the user, when this card has been answered. */
  answered?: string
  busy: boolean
  onSend: (text: string) => void
}) {
  const [custom, setCustom] = React.useState('')
  const done = typeof answered === 'string'

  const submitCustom = () => {
    const t = custom.trim()
    if (!t || done || busy) return
    onSend(t)
  }

  return (
    <div
      className={cn(
        'w-[85%] rounded-2xl border-2 p-3 transition-colors',
        done
          ? 'border-emerald-600/30 bg-emerald-500/5'
          : 'border-emerald-500/60 bg-emerald-500/5 shadow-sm',
      )}
      aria-label="AI 提问卡片"
    >
      {done ? (
        // 已回答后折叠为单行提示：不再持续展示问题/选项/输入框，
        // 避免每次渲染都像「弹出提问框」一样重新冒出来。
        <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
          <Check className="size-3.5 shrink-0" strokeWidth={2.5} />
          <span className="min-w-0 break-words">已回答：{answered}</span>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-start gap-2">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="size-3.5" strokeWidth={2} />
            </span>
            <p className="text-sm font-medium leading-relaxed">{ask.question}</p>
          </div>
          <div className="space-y-1.5">
            {ask.options.map((opt) => (
              <button
                key={opt}
                type="button"
                disabled={busy}
                onClick={() => onSend(opt)}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/10 disabled:pointer-events-none disabled:opacity-50 sm:min-h-0"
              >
                <span className="min-w-0 break-words">{opt}</span>
              </button>
            ))}
          </div>
          <form
            className="mt-2 flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              submitCustom()
            }}
          >
            <Input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onFocus={keepInputVisible}
              placeholder="自定义回答…"
              disabled={busy}
              className="h-10 bg-card text-xs sm:h-8"
              aria-label="自定义回答"
            />
            <VoiceInput
              size="sm"
              context="ask"
              disabled={busy}
              className={TOUCH_MIC}
              onText={(t) => setCustom((p) => (p ? p + t : t))}
            />
            <Button
              type="submit"
              size="icon"
              className={TOUCH_XS}
              disabled={busy || !custom.trim()}
              aria-label="发送自定义回答"
            >
              <Send className="size-3.5" />
            </Button>
          </form>
        </>
      )}
    </div>
  )
}

// ---------- thinking disclosure ----------

/** AI 回复的 <thinking> 块 → 可折叠「💭 思考过程」（默认收起）。 */
function ThinkingBlock({ text }: { text: string }) {
  return (
    <Collapsible className="w-[85%]">
      <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/5 px-2.5 py-1 text-xs text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-300">
        <Brain className="size-3.5" strokeWidth={2} />
        思考过程
        <ChevronRight
          className="size-3.5 transition-transform group-data-[state=open]:rotate-90"
          strokeWidth={2}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-violet-400/20 bg-violet-500/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border">
          {text}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

// ---------- 选中文字 / 长按消息菜单（SelectionToolbar） ----------

/** 长按/右键消息时由 data-mid 反查出的消息信息。 */
interface SelectionMessageInfo {
  id: string
  role: 'user' | 'assistant'
  content: string
  /** 在 messages 数组中的下标（删除/朗读定位用）。 */
  index: number
}

/** 选择浮动条状态（fixed 视口坐标 + 选中文本快照）。 */
interface SelectionBarState {
  text: string
  /** 选区所在消息 id（划重点写回用）。 */
  mid?: string
  top: number
  left: number
}

/** 消息长按/右键菜单状态。 */
interface MessageMenuState {
  msg: SelectionMessageInfo
  top: number
  left: number
}

type MessageMenuKey = 'speak' | 'copy' | 'export' | 'followup' | 'select' | 'delete'

interface SelectionToolbarProps {
  /** 消息滚动容器：选区/长按目标必须位于其中才弹菜单。 */
  containerRef: { readonly current: HTMLDivElement | null }
  /** 多选模式等场景整体禁用。 */
  disabled?: boolean
  /** 朗读选中文字（复用消息级 TTS，音色/倍速一致）。 */
  onSpeak: (text: string) => void
  /** 停止朗读选中文字。 */
  onStopSpeak: () => void
  /** 正在朗读选中文字（「朗读」按钮切换为「停止」）。 */
  reading: boolean
  /** 追问选中文字（对话模式弹追问层 / 卡片模式预填输入框）。 */
  onFollowup: (text: string) => void
  /** 按 data-mid 反查消息（返回 null 则不弹长按菜单）。 */
  resolveMessage: (mid: string) => SelectionMessageInfo | null
  /** 长按/右键菜单动作分发。 */
  onMessageAction: (key: MessageMenuKey, msg: SelectionMessageInfo) => void
  /** 是否提供「多选消息」动作（对话模式）。 */
  canSelectMessages?: boolean
  /** 正在朗读的消息 id（长按菜单中该消息显示「停止朗读」）。 */
  speakingMessageId?: string | null
  /** 把选中文字写回消息并高亮（mid 为空时调用方回退为复制语法）。 */
  onHighlight: (mid: string | undefined, text: string, color: string) => void
}

/** 选择浮层（竖排菜单）尺寸与避让距离：留出手柄 + 手指热区。 */
const SEL_MENU_W = 176
const SEL_MENU_H = 5 * 40 + 12
const SEL_MENU_GAP = 56
const SEL_BAR_H = 46
const SEL_BAR_GAP = 10
/** 触屏长按取词延时：短于系统长按（~500ms），抢在系统菜单之前。 */
const TOUCH_SELECT_MS = 420
/** 长按消息菜单尺寸（与 long-press-menu 视觉一致）。 */
const MSG_MENU_W = 176
const MSG_ROW_H = 42
const MSG_MENU_PAD = 14
/** 长按延时：晚于系统选词（~500-700ms），避免长按文字时选区菜单与消息菜单同时弹出。 */
const LONG_PRESS_MS = 800
const MOVE_TOLERANCE = 10
const VIEWPORT_INSET = 8

/** 选择条按钮（≥36px 触控高度，图标 + 文字）。
 *  onMouseDown preventDefault 防止点按钮时选区被清空（按钮级，不影响外层）。 */
/**
 * 消息区自定义文本选择菜单 + 消息长按/右键菜单（portal 到 body，z-[92]）。
 *
 * 选择浮动条：桌面拖选（mouseup 确认）/ 移动端长按选词、拖动手柄
 * （selectionchange 防抖 300ms）→ 在选区附近弹出横向滚动浮动条
 * （朗读 / 复制 / 追问 / 划重点 / 取消）；选区收起、滚动、Esc 自动隐藏。
 * 消息菜单：移动端长按消息无选区处（600ms，避开系统选词）、桌面右键 →
 * 竖排菜单（朗读 / 复制 / 引用追问 / 多选 / 删除）。
 * 全部监听挂在 document/window 并按 containerRef 过滤，多实例互不干扰。
 */
function SelectionToolbar({
  containerRef,
  disabled = false,
  onSpeak,
  onStopSpeak,
  reading,
  onFollowup,
  resolveMessage,
  onMessageAction,
  canSelectMessages = false,
  speakingMessageId = null,
  onHighlight,
}: SelectionToolbarProps) {
  /** 桌面：系统选区 → 浮层。 */
  const [bar, setBar] = React.useState<SelectionBarState | null>(null)
  const [msgMenu, setMsgMenu] = React.useState<MessageMenuState | null>(null)
  const [hlOpen, setHlOpen] = React.useState(false)
  const [mounted, setMounted] = React.useState(false)
  const [isTouch, setIsTouch] = React.useState(false)
  /** 触屏自研选区开关：触屏 + 内核支持 Highlight API 时接管选择。 */
  const [engineOn, setEngineOn] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const checkTimerRef = React.useRef<number | null>(null)
  const pressTimerRef = React.useRef<number | null>(null)
  const pressStartRef = React.useRef<{ x: number; y: number } | null>(null)
  const coarseRef = React.useRef(false)
  const suppressClickUntilRef = React.useRef(0)
  const lastMenuOpenRef = React.useRef(0)
  /** 手指/鼠标按在浮层按钮上的时间窗：期间不因选区塌陷、滚动而收起浮层。 */
  const tbGuardUntilRef = React.useRef(0)
  /** 超时/事件闭包里需要读取的最新 props 与浮层状态（effect 镜像，避免渲染期写 ref）。 */
  const latestRef = React.useRef({ disabled, resolveMessage, canSelectMessages })
  const barRef = React.useRef<SelectionBarState | null>(null)
  const msgMenuRef = React.useRef<MessageMenuState | null>(null)
  /** 当前按下的菜单项 key：触屏用 pointerup 触发，避免 click 被选区塌陷吞掉。 */
  const pressedItemRef = React.useRef<string | null>(null)

  const engine = useTouchTextSelection(containerRef, engineOn && !disabled)
  /** 浮层被手指拖开的偏移：存服务端 /api/state（换设备也在），localStorage 只做镜像。 */
  const [selOff, setSelOff] = useServerState<{ dx: number; dy: number }>('chat:selmenu-offset', {
    dx: 0,
    dy: 0,
  })
  const [msgOff, setMsgOff] = useServerState<{ dx: number; dy: number }>('chat:msgmenu-offset', {
    dx: 0,
    dy: 0,
  })
  const menuDragRef = React.useRef<{
    px: number
    py: number
    dx: number
    dy: number
    target: 'sel' | 'msg'
  } | null>(null)
  /** effect 里读最新引擎状态，避免把 engine 放进依赖导致反复重订阅。 */
  const engineRef = React.useRef(engine)

  React.useEffect(() => {
    latestRef.current = { disabled, resolveMessage, canSelectMessages }
    barRef.current = bar
    msgMenuRef.current = msgMenu
    engineRef.current = engine
  })

  // 拖动浮层：选中菜单与长按消息菜单各自记忆偏移
  const beginMenuDrag = (target: 'sel' | 'msg') => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      /* 忽略 */
    }
    const base = target === 'sel' ? selOff : msgOff
    menuDragRef.current = { px: e.clientX, py: e.clientY, dx: base.dx, dy: base.dy, target }
  }
  const moveMenuDrag = (e: React.PointerEvent) => {
    const d = menuDragRef.current
    if (!d) return
    e.preventDefault()
    const next = { dx: d.dx + (e.clientX - d.px), dy: d.dy + (e.clientY - d.py) }
    if (d.target === 'sel') setSelOff(next)
    else setMsgOff(next)
  }
  const endMenuDrag = (e: React.PointerEvent) => {
    if (!menuDragRef.current) return
    menuDragRef.current = null
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      /* 忽略 */
    }
  }

  React.useEffect(() => {
    setMounted(true)
    const touch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        (navigator.maxTouchPoints ?? 0) > 0)
    setIsTouch(touch)
    coarseRef.current = touch
    // 高亮改由自绘矩形层渲染（不依赖 CSS Custom Highlight），
    // 因此所有触屏内核都走同一套自研选区，彻底避开系统选区的双套冲突。
    setEngineOn(touch)
    return () => setMounted(false)
  }, [])

  // 接管触屏选择：容器关掉系统选择与长按呼出菜单（自研手柄才有意义）
  React.useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const on = engineOn && !disabled
    el.style.setProperty('user-select', on ? 'none' : '')
    el.style.setProperty('-webkit-user-select', on ? 'none' : '')
    el.style.setProperty('-webkit-touch-callout', on ? 'none' : '')
    // 再补一道：部分安卓 WebView 在 user-select:none 下仍会派发 selectstart
    const onSelectStart = (e: Event) => {
      if (on) e.preventDefault()
    }
    el.addEventListener('selectstart', onSelectStart)
    return () => {
      el.removeEventListener('selectstart', onSelectStart)
      el.style.removeProperty('user-select')
      el.style.removeProperty('-webkit-user-select')
      el.style.removeProperty('-webkit-touch-callout')
    }
  }, [containerRef, engineOn, disabled])

  // 禁用（多选模式等）时立即收起全部浮层
  React.useEffect(() => {
    if (disabled) {
      setBar(null)
      setMsgMenu(null)
      engineRef.current.clear()
    }
  }, [disabled])

  /** 读取位于消息区内、且与消息行相交的非空系统选区（桌面路径）。 */
  const readSelection = React.useCallback((): { text: string; mid?: string; rect: DOMRect } | null => {
    const container = containerRef.current
    if (!container) return null
    const s = window.getSelection()
    if (!s || s.isCollapsed || s.rangeCount === 0) return null
    const text = s.toString().trim()
    if (!text) return null
    const range = s.getRangeAt(0)
    const node = range.commonAncestorContainer
    const el = node instanceof Element ? node : node.parentElement
    if (!el || !container.contains(el)) return null
    const rows = container.querySelectorAll('[data-mid]')
    let hitsMessage = false
    for (const row of rows) {
      if (range.intersectsNode(row)) {
        hitsMessage = true
        break
      }
    }
    if (!hitsMessage) return null
    const rect = range.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) return null
    const mid = el.closest('[data-mid]')?.getAttribute('data-mid') || undefined
    return { text, mid, rect }
  }, [containerRef])

  /** 视口内定位（顶部优先，放不下放下方，最后钳制）。 */
  const placeAt = React.useCallback((rect: { top: number; bottom: number; left: number; right: number }) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const estW = Math.min(vw - VIEWPORT_INSET * 2, SEL_MENU_W)
    const centerX = (rect.left + rect.right) / 2
    const left = Math.max(
      VIEWPORT_INSET,
      Math.min(centerX - estW / 2, Math.max(VIEWPORT_INSET, vw - estW - VIEWPORT_INSET)),
    )
    const estH = SEL_MENU_H
    const clampTop = (t: number) => Math.max(VIEWPORT_INSET, Math.min(t, vh - estH - VIEWPORT_INSET))
    const above = rect.top - SEL_MENU_GAP - estH
    const below = rect.bottom + SEL_MENU_GAP
    const top = above >= VIEWPORT_INSET ? above : below + estH <= vh - VIEWPORT_INSET ? below : clampTop(above)
    return { top, left }
  }, [])

  // ---------- 桌面：系统选区 → 浮层 ----------
  React.useEffect(() => {
    if (engineOn) return // 触屏由自研引擎接管
    const clearCheck = () => {
      if (checkTimerRef.current !== null) {
        window.clearTimeout(checkTimerRef.current)
        checkTimerRef.current = null
      }
    }
    const hideAll = () => {
      clearCheck()
      setBar(null)
      setMsgMenu(null)
    }
    const scheduleCheck = (delay: number) => {
      clearCheck()
      checkTimerRef.current = window.setTimeout(() => {
        checkTimerRef.current = null
        const r = readSelection()
        if (r) {
          setMsgMenu(null)
          setBar({ text: r.text, mid: r.mid, ...placeAt(r.rect) })
        } else {
          setBar(null)
        }
      }, delay)
    }
    const openMessageMenu = (info: SelectionMessageInfo, x: number, y: number) => {
      const rows = 4 + (latestRef.current.canSelectMessages ? 1 : 0)
      const menuH = rows * MSG_ROW_H + MSG_MENU_PAD
      const left = Math.max(VIEWPORT_INSET, Math.min(x, window.innerWidth - MSG_MENU_W - VIEWPORT_INSET))
      const top = Math.max(VIEWPORT_INSET, Math.min(y, window.innerHeight - menuH - VIEWPORT_INSET))
      suppressClickUntilRef.current = Date.now() + 350
      setBar(null)
      setMsgMenu({ msg: info, top, left })
    }
    const onSelectionChange = () => {
      if (Date.now() < tbGuardUntilRef.current) return
      const s = window.getSelection()
      if (s && !s.isCollapsed && s.rangeCount > 0) {
        scheduleCheck(80)
        return
      }
      if (barRef.current) scheduleCheck(220)
    }
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return
      scheduleCheck(40)
    }
    const onScrollOrResize = (e?: Event) => {
      if (Date.now() < tbGuardUntilRef.current) return
      if (!barRef.current && !msgMenuRef.current) return
      if (e && e.target instanceof Element && e.target.closest('[data-toolbar-root]')) return
      hideAll()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (!barRef.current && !msgMenuRef.current) return
      e.preventDefault()
      e.stopPropagation()
      hideAll()
      try {
        window.getSelection()?.removeAllRanges()
      } catch {
        /* 忽略 */
      }
    }
    const onContextMenu = (e: MouseEvent) => {
      const container = containerRef.current
      const target = e.target
      if (!container || !(target instanceof Element) || !container.contains(target)) return
      if (latestRef.current.disabled) return
      const cur = readSelection()
      if (cur) {
        const inside =
          e.clientX >= cur.rect.left &&
          e.clientX <= cur.rect.right &&
          e.clientY >= cur.rect.top &&
          e.clientY <= cur.rect.bottom
        if (inside) {
          e.preventDefault()
          setMsgMenu(null)
          setBar({ text: cur.text, mid: cur.mid, ...placeAt(cur.rect) })
          return
        }
      }
      const row = target.closest('[data-mid]')
      if (!(row instanceof HTMLElement)) return
      const info = latestRef.current.resolveMessage(row.getAttribute('data-mid') ?? '')
      if (!info) return
      e.preventDefault()
      openMessageMenu(info, e.clientX, e.clientY)
    }
    const onDocPointerDown = (e: PointerEvent) => {
      const t0 = e.target
      if (t0 instanceof Element && t0.closest('[data-toolbar-root]')) {
        tbGuardUntilRef.current = Date.now() + 700
        return
      }
      if (!msgMenuRef.current) return
      setMsgMenu(null)
    }
    const onClickCapture = (e: MouseEvent) => {
      if (!msgMenuRef.current) return
      if (Date.now() > suppressClickUntilRef.current) return
      const t = e.target
      if (!(t instanceof Node)) return
      if (t instanceof Element && t.closest('[data-toolbar-root]')) return
      const container = containerRef.current
      if (!container || !container.contains(t)) return
      e.preventDefault()
      e.stopPropagation()
    }

    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('mouseup', onMouseUp)
    const scrollHost = containerRef.current
    scrollHost?.addEventListener('scroll', onScrollOrResize, { passive: true })
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('pointerdown', onDocPointerDown)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      clearCheck()
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('mouseup', onMouseUp)
      scrollHost?.removeEventListener('scroll', onScrollOrResize)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('pointerdown', onDocPointerDown)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [containerRef, engineOn, placeAt, readSelection])

  // ---------- 触屏：自研选区 + 长按 ----------
  React.useEffect(() => {
    if (!engineOn) return
    const clearPress = () => {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current)
        pressTimerRef.current = null
      }
      pressStartRef.current = null
    }
    const openMessageMenu = (info: SelectionMessageInfo, x: number, y: number) => {
      const rows = 4 + (latestRef.current.canSelectMessages ? 1 : 0)
      const menuH = rows * MSG_ROW_H + MSG_MENU_PAD
      const left = Math.max(VIEWPORT_INSET, Math.min(x, window.innerWidth - MSG_MENU_W - VIEWPORT_INSET))
      const top = Math.max(VIEWPORT_INSET, Math.min(y, window.innerHeight - menuH - VIEWPORT_INSET))
      lastMenuOpenRef.current = Date.now()
      suppressClickUntilRef.current = Date.now() + 350
      setMsgMenu({ msg: info, top, left })
    }
    const resolveRow = (target: Element | null) => {
      const row = target?.closest('[data-mid]')
      if (!(row instanceof HTMLElement)) return null
      return latestRef.current.resolveMessage(row.getAttribute('data-mid') ?? '')
    }
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || latestRef.current.disabled) return
      const container = containerRef.current
      const target = e.target
      if (!container || !(target instanceof Element) || !container.contains(target)) return
      if (target.closest('[data-toolbar-root]')) return
      clearPress()
      const p = { x: e.clientX, y: e.clientY }
      pressStartRef.current = p
      pressTimerRef.current = window.setTimeout(() => {
        pressTimerRef.current = null
        pressStartRef.current = null
        if (latestRef.current.disabled) return
        // 长按取词：命中文字 → 自研选区；没文字 → 消息菜单
        if (engineRef.current.selectAtPoint(p.x, p.y)) {
          setMsgMenu(null)
          try {
            navigator.vibrate?.(16)
          } catch {
            /* 忽略 */
          }
          return
        }
        if (Date.now() - lastMenuOpenRef.current < 600) return
        const info = resolveRow(target)
        if (!info) return
        try {
          navigator.vibrate?.(20)
        } catch {
          /* 忽略 */
        }
        openMessageMenu(info, p.x, p.y)
      }, TOUCH_SELECT_MS)
    }
    const onPointerMove = (e: PointerEvent) => {
      const p = pressStartRef.current
      if (!p || pressTimerRef.current === null) return
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE) clearPress()
    }
    const onPointerEnd = () => clearPress()
    // 安卓长按会先派发 contextmenu：拦掉系统菜单/系统选词，改走自研选区
    const onContextMenu = (e: Event) => {
      const container = containerRef.current
      const target = e.target
      if (!container || !(target instanceof Element) || !container.contains(target)) return
      e.preventDefault()
      clearPress()
      if (latestRef.current.disabled) return
      if (target.closest('[data-toolbar-root]')) return
      engineRef.current.selectAtPoint(
        e instanceof MouseEvent ? e.clientX : 0,
        e instanceof MouseEvent ? e.clientY : 0,
      )
    }
    // 点空白处 / 点消息别处：收起选区与菜单
    const onDocPointerDown = (e: PointerEvent) => {
      const t = e.target
      if (t instanceof Element && t.closest('[data-toolbar-root]')) {
        tbGuardUntilRef.current = Date.now() + 700
        return
      }
      if (msgMenuRef.current) setMsgMenu(null)
      if (engineRef.current.sel) engineRef.current.clear()
    }
    // 长按后紧跟的 click 吞掉，避免误触消息里的按钮/提问卡
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() > suppressClickUntilRef.current) return
      const t = e.target
      if (!(t instanceof Node)) return
      if (t instanceof Element && t.closest('[data-toolbar-root]')) return
      const container = containerRef.current
      if (!container || !container.contains(t)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (!engineRef.current.sel && !msgMenuRef.current) return
      e.preventDefault()
      e.stopPropagation()
      setMsgMenu(null)
      engineRef.current.clear()
    }
    // 容器滚动：选区跟着内容走，坐标重算（不收起）
    const scrollHost = containerRef.current
    const onScroll = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('[data-toolbar-root]')) return
      if (engineRef.current.sel) engineRef.current.refresh()
    }
    const onResize = () => {
      if (engineRef.current.sel) engineRef.current.refresh()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointermove', onPointerMove, true)
    document.addEventListener('pointerup', onPointerEnd, true)
    document.addEventListener('pointercancel', onPointerEnd, true)
    document.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('pointerdown', onDocPointerDown)
    document.addEventListener('click', onClickCapture, true)
    window.addEventListener('keydown', onKey, true)
    scrollHost?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      clearPress()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerup', onPointerEnd, true)
      document.removeEventListener('pointercancel', onPointerEnd, true)
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('pointerdown', onDocPointerDown)
      document.removeEventListener('click', onClickCapture, true)
      window.removeEventListener('keydown', onKey, true)
      scrollHost?.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [containerRef, engineOn])

  /** 收起全部浮层并清除选区（系统 + 自研）。 */
  const closeAll = React.useCallback(() => {
    setBar(null)
    setMsgMenu(null)
    setHlOpen(false)
    engine.clear()
    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      /* 忽略 */
    }
  }, [engine])

  /** 复制选中文字（划重点 = 包上 ==高亮== 语法）。 */
  const copySelection = async (text: string, highlight: boolean) => {
    const out = highlight ? `==${text}==` : text
    try {
      await navigator.clipboard.writeText(out)
      toast.success(highlight ? '已复制划重点格式（==高亮==）' : '已复制选中文字')
    } catch {
      toast.error('复制失败')
    }
  }

  if (!mounted) return null

  const isSpeakingMsg = !!msgMenu && speakingMessageId === msgMenu.msg.id
  const msgActions: Array<{ key: MessageMenuKey; label: string; icon: React.ReactNode; danger?: boolean }> = msgMenu
    ? [
        {
          key: 'speak',
          label: isSpeakingMsg ? '停止朗读' : '朗读',
          icon: isSpeakingMsg ? (
            <Pause className="size-4" strokeWidth={2} />
          ) : (
            <Volume2 className="size-4" strokeWidth={1.75} />
          ),
        },
        { key: 'copy', label: '复制', icon: <Copy className="size-4" strokeWidth={1.75} /> },
        {
          key: 'export',
          label: '导出本条',
          icon: <Download className="size-4" strokeWidth={1.75} />,
        },
        {
          key: 'followup',
          label: '引用追问',
          icon: <MessageCircleQuestion className="size-4" strokeWidth={1.75} />,
        },
        ...(canSelectMessages
          ? [
              {
                key: 'select' as const,
                label: '多选消息',
                icon: <ListChecks className="size-4" strokeWidth={1.75} />,
              },
            ]
          : []),
        {
          key: 'delete',
          label: msgMenu.msg.role === 'assistant' ? '删除问答' : '删除消息',
          icon: <Trash2 className="size-4" strokeWidth={1.75} />,
          danger: true,
        },
      ]
    : []

  /** 触屏自研选区 → 浮层视图（与桌面共用同一套菜单）。 */
  const touchSel = engine.sel
  const clampMenu = (p: { top: number; left: number }) => ({
    top: Math.max(VIEWPORT_INSET, Math.min(p.top + selOff.dy, window.innerHeight - SEL_MENU_H - VIEWPORT_INSET)),
    left: Math.max(VIEWPORT_INSET, Math.min(p.left + selOff.dx, window.innerWidth - SEL_MENU_W - VIEWPORT_INSET)),
  })
  const selView: SelectionBarState | null = touchSel
    ? {
        text: touchSel.text,
        ...clampMenu(placeAt({ top: touchSel.top, bottom: touchSel.bottom, left: touchSel.left, right: touchSel.right })),
      }
    : bar

  /** 选中文字时的动作（与消息菜单共用同一套 UI，不再出来两条重复的条）。 */
  const selActions: Array<{
    key: string
    label: string
    icon: React.ReactNode
    danger?: boolean
    onClick: () => void
  }> = selView
    ? [
        {
          key: 'sel-speak',
          label: reading ? '停止朗读' : '朗读选中',
          icon: reading ? (
            <Pause className="size-4" strokeWidth={2} />
          ) : (
            <Volume2 className="size-4" strokeWidth={1.75} />
          ),
          onClick: () => (reading ? onStopSpeak() : onSpeak(selView.text)),
        },
        {
          key: 'sel-copy',
          label: '复制',
          icon: <Copy className="size-4" strokeWidth={1.75} />,
          onClick: () => {
            void copySelection(selView.text, false)
            closeAll()
          },
        },
        {
          key: 'sel-hl',
          label: '划重点',
          icon: <Highlighter className="size-4" strokeWidth={1.75} />,
          onClick: () => setHlOpen(true),
        },
        {
          key: 'sel-fu',
          label: '追问',
          icon: <MessageCircleQuestion className="size-4" strokeWidth={1.75} />,
          onClick: () => {
            onFollowup(selView.text)
            closeAll()
          },
        },
        { key: 'sel-cancel', label: '取消', icon: <X className="size-4" strokeWidth={1.75} />, onClick: closeAll },
      ]
    : []

  const msgMenuPos = msgMenu
    ? {
        top: Math.max(
          VIEWPORT_INSET,
          Math.min(msgMenu.top + msgOff.dy, window.innerHeight - SEL_MENU_H - VIEWPORT_INSET),
        ),
        left: Math.max(
          VIEWPORT_INSET,
          Math.min(msgMenu.left + msgOff.dx, window.innerWidth - SEL_MENU_W - VIEWPORT_INSET),
        ),
      }
    : null
  const activeMenu = selView ? { top: selView.top, left: selView.left } : msgMenuPos

  const menuItems = selView
    ? selActions
    : msgMenu
      ? msgActions.map((a) => ({
          key: a.key as string,
          label: a.label,
          icon: a.icon,
          danger: a.danger,
          onClick: () => {
            const m = msgMenu.msg
            setMsgMenu(null)
            onMessageAction(a.key, m)
          },
        }))
      : []

  return createPortal(
    <>
      {/* 自绘高亮层：不依赖 CSS Custom Highlight（旧内核对 ::highlight 不支持），
          用选区每一行的矩形铺一层半透明蓝，任何浏览器/WebView 都能看到高亮。 */}
      {engine.rects.length > 0 && (
        <div
          data-toolbar-root="highlight"
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[92]"
        >
          {engine.rects.map((r, i) => (
            <div
              key={i}
              className="absolute rounded-[3px] bg-sky-400/30"
              style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
            />
          ))}
        </div>
      )}
      {touchSel && (
        <>
          {/* 起点泪滴：40×48 触控区，蓝点贴住选区首字左上角 */}
          <div
            data-toolbar-root="handle"
            role="button"
            aria-label="调整选区起点"
            className="pointer-events-auto fixed z-[94] h-12 w-10 cursor-grab touch-none select-none active:cursor-grabbing"
            style={{ left: touchSel.start.x - 20, top: touchSel.start.y - 46 }}
            onPointerDown={engine.beginDrag('start')}
            onPointerMove={engine.moveDrag}
            onPointerUp={engine.endDrag}
            onPointerCancel={engine.endDrag}
          >
            <span className="pointer-events-none absolute bottom-2 left-1/2 h-6 w-0.5 -translate-x-1/2 rounded-full bg-sky-500" />
            <span className="pointer-events-none absolute bottom-0 left-1/2 size-4 -translate-x-1/2 rounded-full border-2 border-white bg-sky-500 shadow-md" />
          </div>
          {/* 终点泪滴：蓝点贴住选区末字右下角 */}
          <div
            data-toolbar-root="handle"
            role="button"
            aria-label="调整选区终点"
            className="pointer-events-auto fixed z-[94] h-12 w-10 cursor-grab touch-none select-none active:cursor-grabbing"
            style={{ left: touchSel.end.x - 20, top: touchSel.end.y }}
            onPointerDown={engine.beginDrag('end')}
            onPointerMove={engine.moveDrag}
            onPointerUp={engine.endDrag}
            onPointerCancel={engine.endDrag}
          >
            <span className="pointer-events-none absolute left-1/2 top-0 size-4 -translate-x-1/2 rounded-full border-2 border-white bg-sky-500 shadow-md" />
            <span className="pointer-events-none absolute left-1/2 top-2 h-6 w-0.5 -translate-x-1/2 rounded-full bg-sky-500" />
          </div>
        </>
      )}
      {activeMenu && hlOpen && selView && !engine.dragging && (
        <div
          data-toolbar-root="menu"
          role="menu"
          aria-label="选择高亮颜色"
          className="fixed z-[93] w-52 animate-in fade-in zoom-in-95 duration-150 rounded-2xl border border-white/10 bg-zinc-900/95 p-2 text-white shadow-2xl backdrop-blur pointer-events-auto"
          style={{ top: Math.max(VIEWPORT_INSET, activeMenu.top - 64), left: activeMenu.left }}
        >
          <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] text-white/60">
            <span>选择高亮颜色</span>
            <button type="button" className="text-white/60" onMouseDown={(e) => e.preventDefault()} onClick={() => setHlOpen(false)}>
              返回
            </button>
          </div>
          <div className="flex items-center gap-2 px-1">
            {[
              ['#fde68a', '黄'],
              ['#bbf7d0', '绿'],
              ['#bfdbfe', '蓝'],
              ['#fbcfe8', '粉'],
              ['#fed7aa', '橙'],
              ['#ddd6fe', '紫'],
            ].map(([c, name]) => (
              <button
                key={c}
                type="button"
                aria-label={`${name}色高亮`}
                title={name}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onHighlight(selView.mid, selView.text, c)
                  closeAll()
                }}
                className="size-7 rounded-full border-2 border-white/80 shadow"
                style={{ backgroundColor: c }}
              />
            ))}
            <label className="relative flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-white/40 text-[10px]" title="自定义颜色">
              自定
              <input
                type="color"
                defaultValue="#fde68a"
                className="absolute inset-0 cursor-pointer opacity-0"
                onChange={(e) => {
                  onHighlight(selView.mid, selView.text, e.target.value)
                  closeAll()
                }}
              />
            </label>
          </div>
          <button
            type="button"
            className="mt-2 w-full rounded-lg px-2 py-1.5 text-left text-[12px] text-white/80 hover:bg-white/10"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onHighlight(selView.mid, selView.text, '')
              closeAll()
            }}
          >
            取消高亮
          </button>
        </div>
      )}
      {activeMenu && !hlOpen && !engine.dragging && menuItems.length > 0 && (
        <div
          ref={menuRef}
          data-toolbar-root="menu"
          role="menu"
          aria-label="操作"
          className="fixed z-[93] w-44 animate-in fade-in zoom-in-95 duration-150 rounded-2xl border border-white/10 bg-zinc-900/95 p-1.5 text-white shadow-2xl backdrop-blur pointer-events-auto"
          style={activeMenu}
        >
          <div
            role="presentation"
            aria-hidden="true"
            className="mb-1 flex h-4 cursor-grab touch-none items-center justify-center rounded-lg bg-white/5 active:cursor-grabbing"
            onPointerDown={beginMenuDrag(selView ? 'sel' : 'msg')}
            onPointerMove={moveMenuDrag}
            onPointerUp={endMenuDrag}
            onPointerCancel={endMenuDrag}
          >
            <span className="h-0.5 w-8 rounded-full bg-white/25" />
          </div>
          {menuItems.map((a) => (
            <button
              key={a.key}
              type="button"
              role="menuitem"
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                // 保住 700ms 的点击窗口，系统选区塌陷/自研选区重建都不收浮层
                tbGuardUntilRef.current = Date.now() + 700
                pressedItemRef.current = a.key
                // 触屏：压掉随后的兼容 click，改为 pointerup 触发一次
                if (e.pointerType !== 'mouse') e.preventDefault()
              }}
              onPointerUp={(e) => {
                if (pressedItemRef.current !== a.key) return
                pressedItemRef.current = null
                if (e.pointerType !== 'mouse') {
                  e.preventDefault()
                  e.stopPropagation()
                  a.onClick()
                }
              }}
              onPointerCancel={() => {
                if (pressedItemRef.current === a.key) pressedItemRef.current = null
              }}
              onClick={(e) => {
                // 键盘（detail === 0）或鼠标路径：点击一次
                if (e.detail === 0) a.onClick()
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] transition-colors',
                a.danger ? 'text-red-400 hover:bg-red-500/15' : 'text-zinc-100 hover:bg-white/10',
              )}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">{a.icon}</span>
              <span className="truncate">{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </>,
    document.body,
  )
}

// ---------- main component ----------

export function ChatTool({
  mode,
  content,
  allowImages = false,
  cardId,
  settings,
  conversationId,
  onOpenSidebar,
  onConversationChange,
}: ChatToolProps) {
  const [messages, setMessages] = React.useState<UIMessage[]>([])
  // 对话收藏（服务端持久化；收藏按钮和收藏面板共用）
  const [chatFavs, setChatFavs] = React.useState<Array<{
    id: string
    conversationId: string
    messageId: string
    conversationTitle: string
    role: string
    content: string
    segment: string
    category?: string
    createdAt: string
  }>>([])
  const [favOpen, setFavOpen] = React.useState(false)
  /** 收藏列表：搜索 / 分类 / 排序 / 批量选择。 */
  const [favQuery, setFavQuery] = React.useState('')
  const [favCategory, setFavCategory] = React.useState('全部')
  const [favSort, setFavSort] = React.useState<'newest' | 'oldest' | 'conversation' | 'role'>('newest')
  const [favSelectMode, setFavSelectMode] = React.useState(false)
  const [favSelected, setFavSelected] = React.useState<Set<string>>(new Set())
  /** 收藏列表分批渲染，避免几百条富文本一次性挂载卡顿。 */
  const [favLimit, setFavLimit] = React.useState(50)
  /** 自定义分类（本地保存；收藏本身持久化在服务端）。 */
  const [customFavCats, setCustomFavCats] = React.useState<string[]>([])
  const [favNewCatOpen, setFavNewCatOpen] = React.useState(false)
  const [favNewCat, setFavNewCat] = React.useState('')
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem('srt-fav-categories')
      const arr = raw ? (JSON.parse(raw) as unknown) : []
      if (Array.isArray(arr)) {
        setCustomFavCats(arr.filter((x): x is string => typeof x === 'string' && !!x.trim()))
      }
    } catch {
      /* 隐私模式忽略 */
    }
  }, [])
  const [askAnswered, setAskAnswered] = React.useState<Record<string, string>>({})
  const [copiedId, setCopiedId] = React.useState<string | null>(null)
  const [input, setInput] = React.useState('')
  /** 引用原文（选中文字追问）：不做独立弹窗，直接挂在输入框上方，随下一条消息发送。 */
  const [quoted, setQuoted] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState<PendingImage[]>([])
  const [loading, setLoading] = React.useState(false)
  /** 服务端历史是否已加载完成（防止自动打招呼与历史重复）。 */
  const [historyReady, setHistoryReady] = React.useState(false)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  /** 输入框（选中文字追问预填后聚焦）。 */
  const inputRef = React.useRef<HTMLInputElement>(null)
  const seededRef = React.useRef(false)
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const idRef = React.useRef(0)

  // ---------- 对话模式（conversationId，/api/conversations） ----------
  // 有效对话 id：组件内新建的（Plus/侧边栏事件）优先，其次 prop。
  const [localConvId, setLocalConvId] = React.useState<string | null>(null)
  const convId = localConvId ?? conversationId ?? null
  const favSet = React.useMemo(() => new Set(chatFavs.map((f) => f.messageId)), [chatFavs])
  const FAV_CATEGORIES = React.useMemo(() => ['默认', '重点', '易错', '待复习', '灵感'], [])
  const favCategories = React.useMemo(() => {
    const extra = chatFavs
      .map((f) => (f.category || '默认').trim())
      .filter((c) => c && !FAV_CATEGORIES.includes(c))
    return [
      '全部',
      ...FAV_CATEGORIES,
      ...customFavCats,
      ...Array.from(new Set(extra)).filter((c) => !customFavCats.includes(c)),
    ]
  }, [chatFavs, FAV_CATEGORIES, customFavCats])
  React.useEffect(() => {
    setFavLimit(50)
  }, [favQuery, favCategory, favSort])
  /** 收藏面板的搜索 / 分类 / 排序结果。 */
  const visibleFavs = React.useMemo(() => {
    const q = favQuery.trim().toLowerCase()
    const rows = chatFavs.filter((f) => {
      const cat = (f.category || '默认').trim()
      if (favCategory !== '全部' && cat !== favCategory) return false
      if (!q) return true
      return (
        f.content.toLowerCase().includes(q) ||
        (f.conversationTitle || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      )
    })
    const arr = [...rows]
    if (favSort === 'oldest') arr.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
    else if (favSort === 'conversation')
      arr.sort((a, b) => (a.conversationTitle || '').localeCompare(b.conversationTitle || '', 'zh-CN'))
    else if (favSort === 'role') arr.sort((a, b) => (a.role === 'user' ? -1 : 1) - (b.role === 'user' ? -1 : 1))
    else arr.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    return arr
  }, [chatFavs, favQuery, favCategory, favSort])
  /** 收藏是全局的：跨对话共用一份列表（搜索/分类/排序都在面板里做）。 */
  const loadChatFavs = React.useCallback(async () => {
    try {
      const res = await fetch('/api/chat-favorites')
      const data = (await res.json()) as { favorites?: typeof chatFavs }
      setChatFavs(Array.isArray(data.favorites) ? data.favorites : [])
    } catch {
      /* 收藏加载失败不影响对话 */
    }
  }, [])
  React.useEffect(() => {
    void loadChatFavs()
  }, [loadChatFavs])
  const inConvMode = !!convId
  const convIdRef = React.useRef<string | null>(null)
  convIdRef.current = convId
  /** 跨对话收藏跳转：目标对话消息渲染完成后定位并高亮。 */
  React.useEffect(() => {
    const mid = pendingFavJumpRef.current
    if (!mid || !historyReady) return
    const el = document.querySelector(`[data-mid="${CSS.escape(mid)}"]`)
    if (!el) return
    pendingFavJumpRef.current = null
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightId(mid)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightId(null), 2200)
  }, [messages, historyReady, convId])
  /** 对话元信息（标题/类型/cardId）。 */
  const [convMeta, setConvMeta] = React.useState<ConversationSummary | null>(null)
  const convMetaRef = React.useRef<ConversationSummary | null>(null)
  convMetaRef.current = convMeta
  /** 对话来源卡片内容缓存（cardId → content）。 */
  const convCardContentRef = React.useRef<Map<string, string>>(new Map())
  /** 对话内搜索。 */
  const [convSearchOpen, setConvSearchOpen] = React.useState(false)
  const [convSearchQ, setConvSearchQ] = React.useState('')
  const [convSearching, setConvSearching] = React.useState(false)
  const [convSearchDone, setConvSearchDone] = React.useState(false)
  /** 搜索时排除代码块（只看正文）。 */
  const [convSearchExcludeCode, setConvSearchExcludeCode] = React.useState(false)
  const [convSearchHits, setConvSearchHits] = React.useState<
    { messageId: string; snippet: string; role: string; createdAt: string }[]
  >([])
  /** 搜索定位高亮的消息 id。 */
  const [highlightId, setHighlightId] = React.useState<string | null>(null)
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 跨对话点击收藏后，待定位的消息 id。 */
  const pendingFavJumpRef = React.useRef<string | null>(null)
  /** 图片放大预览。 */
  const [zoomImage, setZoomImage] = React.useState<string | null>(null)
  /** 重命名 / 清空确认。 */
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const [renaming, setRenaming] = React.useState(false)
  const [confirmClearOpen, setConfirmClearOpen] = React.useState(false)
  /** 自动补回复的一次性开关（防止重复触发）。 */
  const autoRepliedRef = React.useRef<string | null>(null)
  /** 全屏模式（fixed inset-0 覆盖层，Esc / 按钮退出）。 */
  const [fullscreen, setFullscreen] = React.useState(false)
  /** 消息多选模式（复制 / 删除 / 导出 / 分享勾选的消息）。 */
  const [selectMode, setSelectMode] = React.useState(false)
  /** 多选模式内的消息过滤（边选边搜）。 */
  const [selectQuery, setSelectQuery] = React.useState('')
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  /** 导出对话框（导出列表 = 全部消息或勾选消息）。 */
  const [exportOpen, setExportOpen] = React.useState(false)
  const [exportList, setExportList] = React.useState<ExportMessage[]>([])
  /** 分享对话框：整对话 / 勾选消息。 */
  const [shareConvOpen, setShareConvOpen] = React.useState(false)
  const [shareSelOpen, setShareSelOpen] = React.useState(false)

  // prop 绑定的对话变化时清除组件内覆盖（避免旧 override 遮蔽新对话）
  React.useEffect(() => {
    setLocalConvId(null)
  }, [conversationId])

  // 活动对话变化上报（page.tsx 用于标题 / FollowupPopover 当前对话判断）
  React.useEffect(() => {
    onConversationChange?.(convId)
  }, [convId, onConversationChange])

  // ---------- 移动端软键盘适配 ----------
  // 键盘弹出压缩 visualViewport 时把面板高度等量收窄，输入框始终可见
  // （layout viewport 不随键盘变化，仅靠 CSS 无法解决，需 JS 补偿）。
  const [kbOffset, setKbOffset] = React.useState(0)
  React.useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const hidden = Math.max(
        0,
        Math.round(window.innerHeight - vv.height - vv.offsetTop),
      )
      setKbOffset(hidden)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])

  // Esc 退出全屏：document 捕获阶段拦截，阻止外层 Sheet/Dialog 同步响应 Esc；
  // 有弹层打开时放行（先关弹层，不退出全屏）。
  React.useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (
        zoomImage ||
        renameOpen ||
        confirmClearOpen ||
        exportOpen ||
        shareConvOpen ||
        shareSelOpen
      ) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      setFullscreen(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [fullscreen, zoomImage, renameOpen, confirmClearOpen, exportOpen, shareConvOpen, shareSelOpen])

  const stateKey = React.useMemo(
    () =>
      convId
        ? `chat:conv:${mode}:${convId}`
        : cardId
          ? `chat:ask:${mode}:${cardId}`
          : '',
    [convId, mode, cardId],
  )

  // ---------- TTS 朗读 ----------
  // settings 优先用父级传入；未传时自行拉取一次（useSettingsLite）。
  const fallbackSettings = useSettingsLite()
  const effectiveSettings = settings !== undefined ? settings : fallbackSettings
  const voiceCtx = mode // 'ask' | 'supervise' — 与 voicePrefs 上下文 key 一致
  const tts = useQuickTts(voiceCtx, effectiveSettings)
  /** 正在朗读的消息 id（用于切换播放/暂停图标）。 */
  const [speakingId, setSpeakingId] = React.useState<string | null>(null)
  /** 正在朗读「选中文字」（选择菜单里的朗读按钮状态）。 */
  const [speakingSelection, setSpeakingSelection] = React.useState(false)
  /** 收藏面板里正在朗读的收藏 id。 */
  const [speakingFavId, setSpeakingFavId] = React.useState<string | null>(null)
  /** 自动朗读：默认关闭（避免打扰），尊重服务端记忆。 */
  const [autoSpeak, setAutoSpeak] = React.useState(false)
  const autoSpeakRef = React.useRef(false)
  const [voiceOpen, setVoiceOpen] = React.useState(false)
  const voiceDirtyRef = React.useRef(false)
  const browserVoices = useBrowserVoiceList(voiceOpen && tts.pref.provider === 'browser')

  // 朗读结束 / 失败 → 清除播放中图标（含选中文字朗读）
  React.useEffect(() => {
    if (!tts.speaking) {
      setSpeakingId(null)
      setSpeakingSelection(false)
      setSpeakingFavId(null)
    }
  }, [tts.speaking])

  // 加载自动朗读开关（服务端记忆，默认关）
  React.useEffect(() => {
    let alive = true
    void (async () => {
      const values = await getState([autoSpeakKey(mode)])
      if (!alive) return
      const on = values[autoSpeakKey(mode)] === 'on'
      setAutoSpeak(on)
      autoSpeakRef.current = on
    })()
    return () => {
      alive = false
    }
  }, [mode])

  const toggleAutoSpeak = () => {
    const next = !autoSpeak
    setAutoSpeak(next)
    autoSpeakRef.current = next
    void putState(autoSpeakKey(mode), next ? 'on' : 'off')
  }

  const speakMessage = (m: UIMessage) => {
    if (speakingId === m.id) {
      tts.stop()
      setSpeakingId(null)
      return
    }
    tts.stop()
    const text = speakableText(m.content)
    if (!text) {
      toast.error('没有可朗读的内容')
      return
    }
    setSpeakingId(m.id)
    tts.speak(text)
  }

  /** 朗读一条收藏（与消息朗读共用音色 / 倍速）。 */
  const speakFavorite = (f: (typeof chatFavs)[number]) => {
    if (speakingFavId === f.id) {
      tts.stop()
      setSpeakingFavId(null)
      return
    }
    tts.stop()
    const text = speakableText(f.content)
    if (!text) {
      toast.error('这条收藏没有可朗读的内容')
      return
    }
    setSpeakingFavId(f.id)
    tts.speak(text)
  }

  const changeTtsPref = (p: QuickTtsPref) => {
    voiceDirtyRef.current = true
    tts.setPref(p)
  }

  // 关闭音色设置弹层时提交保存：PATCH 该上下文的完整合并 voicePrefs
  // （服务端按上下文整体替换，必须带上原 asr 等字段），并广播
  // sb-voice-prefs-changed 让父级应用同步状态。
  const handleVoiceOpenChange = (open: boolean) => {
    setVoiceOpen(open)
    if (open || !voiceDirtyRef.current) return
    voiceDirtyRef.current = false
    const p = tts.pref
    const ctx = voiceCtx
    const ttsPref: VoicePrefTTS = {
      provider: p.provider,
      voice: p.provider === 'browser' ? '' : p.voice.trim(),
      speed: p.speed,
      ...(p.provider === 'browser' && p.voiceURI ? { voiceURI: p.voiceURI } : {}),
    }
    void (async () => {
      try {
        const res = await fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            voicePrefs: {
              [ctx]: { ...(effectiveSettings?.voicePrefs?.[ctx] ?? {}), tts: ttsPref },
            },
          }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(err.error || '保存失败')
        }
        window.dispatchEvent(
          new CustomEvent('sb-voice-prefs-changed', {
            detail: { context: ctx, tts: ttsPref },
          }),
        )
        toast.success('音色设置已保存')
      } catch (err) {
        toast.error('保存音色设置失败：' + (err instanceof Error ? err.message : '未知错误'))
      }
    })()
  }

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    }
  }, [])

  // ---------- 对话模式：内容解析 / 请求 / 入库 ----------

  /** 解析 /api/chat 的 content：优先对话来源卡片内容，回退对话首条用户消息 / 本次提问。 */
  const resolveConvContent = React.useCallback(
    async (fallbackText: string, list: UIMessage[] = []): Promise<string> => {
      const meta = convMetaRef.current
      const convCardId = meta?.cardId ?? ''
      // 对话未绑卡片，或绑定的就是当前传入卡 → 直接用父级 content
      if (!convCardId || (cardId && convCardId === cardId)) {
        if (content.trim()) return content
      } else {
        // 对话绑定了其他卡片 → 拉取该卡内容（带缓存）
        const cached = convCardContentRef.current.get(convCardId)
        if (cached !== undefined) {
          if (cached.trim()) return cached
        } else {
          try {
            const res = await fetch(`/api/cards/${encodeURIComponent(convCardId)}`)
            if (res.ok) {
              const card = (await res.json()) as { content?: string }
              const c = typeof card?.content === 'string' ? card.content : ''
              convCardContentRef.current.set(convCardId, c)
              if (c.trim()) return c
            } else {
              convCardContentRef.current.set(convCardId, '')
            }
          } catch {
            /* 拉取失败走回退 */
          }
        }
      }
      // 回退：对话首条用户消息
      const firstUser = list.find((m) => m.role === 'user')
      if (firstUser?.content.trim()) return firstUser.content
      // 最后回退：本次提问文本
      return fallbackText
    },
    [cardId, content],
  )

  /** /api/chat 请求核心（对话模式与追问共用）。 */
  const requestReply = React.useCallback(
    async (
      windowMsgs: UIMessage[],
      effContent: string,
      selfThinking?: boolean,
    ): Promise<string> => {
      // supervise mode (allowImages=false) strips images entirely
      const payload: ChatMessage[] = windowMsgs.map((m) => ({
        role: m.role,
        content: m.quote ? `【引用原文】\n${m.quote}\n\n${m.content}` : m.content,
        ...(allowImages && m.images && m.images.length > 0
          ? { images: m.images }
          : {}),
      }))
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          messages: payload,
          content: effContent,
          ...(typeof selfThinking === 'boolean' ? { selfThinking } : {}),
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || '请求失败')
      }
      const data = (await res.json()) as { reply: string }
      return (data.reply || '').trim() || '（无回复）'
    },
    [mode, allowImages],
  )

  /** 对话消息批量入库；成功后回填服务端 id。 */
  const persistConvMessages = React.useCallback(
    async (cid: string, msgs: UIMessage[]): Promise<void> => {
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: msgs.map((m) => ({
              role: m.role,
              content: m.content,
              ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
              ...(m.quote ? { quote: m.quote } : {}),
            })),
          }),
        })
        if (!res.ok) return
        const data = (await res.json()) as { messages?: { id: string }[] }
        const created = data.messages ?? []
        if (created.length === msgs.length) {
          setMessages((prev) =>
            prev.map((x) => {
              const i = msgs.findIndex((m) => m.id === x.id)
              return i >= 0 && created[i]?.id ? { ...x, sid: created[i].id } : x
            }),
          )
        }
      } catch {
        /* 入库失败静默（本地对话不受影响） */
      }
    },
    [],
  )

  /** 首次问答后自动 AI 重命名（消息数≥2 且标题仍为默认「新对话」）。 */
  const maybeAutoRename = React.useCallback(
    async (cid: string, prevCount: number) => {
      const meta = convMetaRef.current
      if (!meta || prevCount >= 2) return
      if (meta.isMain) return // 主对话不可改名（服务端也会 400 拒绝）
      if (meta.title && meta.title !== '新对话') return
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(cid)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ autoRename: true }),
        })
        if (!res.ok) return
        const data = (await res.json()) as { conversation?: ConversationSummary }
        if (data.conversation?.title) {
          setConvMeta(data.conversation)
          convMetaRef.current = data.conversation
        }
      } catch {
        /* 重命名失败静默 */
      }
    },
    [],
  )

  /** 对话模式：为末尾“未回复的用户消息”补一条 AI 回复（追问弹层新建对话后打开）。 */
  const replyToLast = React.useCallback(
    async (list: UIMessage[], selfThinking?: boolean) => {
      const cid = convIdRef.current
      if (!cid) return
      const last = list[list.length - 1]
      if (!last || last.role !== 'user') return
      setLoading(true)
      try {
        const effContent = await resolveConvContent('', list)
        const reply = await requestReply(
          list.slice(-CONV_CONTEXT_WINDOW),
          effContent,
          selfThinking,
        )
        idRef.current += 1
        const aiMsg: UIMessage = {
          id: `a-${idRef.current}-${Date.now().toString(36)}`,
          role: 'assistant',
          content: reply,
        }
        setMessages((prev) => [...prev, aiMsg])
        if (autoSpeakRef.current && reply !== '（无回复）') {
          setSpeakingId(aiMsg.id)
          tts.speak(speakableText(reply))
        }
        await persistConvMessages(cid, [aiMsg])
      } catch (err) {
        toast.error(mode === 'supervise' ? '督背请求失败' : '追问回复失败')
        toast.error(err instanceof Error ? err.message : '未知错误')
      } finally {
        setLoading(false)
      }
    },
    [mode, resolveConvContent, requestReply, persistConvMessages, tts.speak],
  )

  // 供历史加载 effect 调用（避免把 replyToLast 加进 effect 依赖导致重加载）
  const replyToLastRef = React.useRef(replyToLast)
  replyToLastRef.current = replyToLast

  /** 新建空对话（头部 Plus / 'app:newConversation' 事件），组件内切换。 */
  const createConversation = React.useCallback(
    async (type?: string) => {
      try {
        const res = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: type || 'chat', cardId: cardId ?? '' }),
        })
        if (!res.ok) {
          const e = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(e.error || '新建对话失败')
        }
        const data = (await res.json()) as { conversation?: ConversationSummary }
        const conv = data.conversation
        if (!conv?.id) throw new Error('新建对话失败')
        setMessages([])
        setAskAnswered({})
        setConvSearchOpen(false)
        setConvSearchQ('')
        setConvSearchHits([])
        setLocalConvId(conv.id)
        setConvMeta(conv)
        convMetaRef.current = conv
        toast.success('已新建对话')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '新建对话失败')
      }
    },
    [cardId],
  )

  /**
   * 从当前 AI 讲解创建新对话：取最近一条 AI 回复作为首条用户消息写入新对话，
   * 切换到新对话后由历史加载流程自动补 AI 回复（承接讲解继续讨论）。
   * 用于「从此讲解创建对话 / 移到新对话」一键入口。
   */
  const createFromExplanation = React.useCallback(async () => {
    // 取最近一条 AI 回复（讲解）；没有则提示
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
    if (!lastAssistant) {
      toast.info('还没有 AI 讲解可以承接，先发一条消息吧')
      return
    }
    const explanation = lastAssistant.content.trim()
    if (!explanation) {
      toast.info('AI 讲解为空，无法承接')
      return
    }
    // 用 「承接讲解」前缀让 AI 知道这是要继续讨论之前的讲解内容
    const seedText = `（以下是之前的 AI 讲解，请基于此继续深入讨论）\n\n${explanation}`
    try {
      const convRes = await fetch('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'analysis',
          cardId: cardId ?? '',
          title: explanation.slice(0, 12),
        }),
      })
      if (!convRes.ok) {
        const e = (await convRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(e.error || '新建对话失败')
      }
      const convData = (await convRes.json()) as { conversation?: ConversationSummary }
      const conv = convData.conversation
      if (!conv?.id) throw new Error('新建对话失败')
      // 写入首条用户消息（讲解内容作为种子）
      const msgRes = await fetch(`/api/conversations/${encodeURIComponent(conv.id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: seedText }],
        }),
      })
      if (!msgRes.ok) throw new Error('写入讲解失败')
      // 切换到新对话（历史加载会检测末尾新鲜用户消息 → 自动补 AI 回复）
      setMessages([])
      setAskAnswered({})
      setConvSearchOpen(false)
      setConvSearchQ('')
      setConvSearchHits([])
      setLocalConvId(conv.id)
      setConvMeta(conv)
      convMetaRef.current = conv
      toast.success('已创建新对话并承接讲解')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建对话失败')
    }
  }, [cardId, messages])

  // ---------- 服务端历史加载 ----------
  React.useEffect(() => {
    // ---- 对话模式：/api/conversations/:id ----
    if (convId) {
      let alive = true
      setHistoryReady(false)
      seededRef.current = false
      setConvSearchOpen(false)
      setConvSearchQ('')
      setConvSearchHits([])
      ;(async () => {
        try {
          const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}`)
          if (!res.ok) return
          const data = (await res.json()) as {
            conversation?: ConversationSummary
            messages?: ServerConvMsg[]
          }
          if (!alive || !data.conversation) return
          setConvMeta(data.conversation)
          convMetaRef.current = data.conversation
          const list: UIMessage[] = (data.messages || []).map((m) => ({
            id: m.id,
            sid: m.id,
            role: m.role,
            content: m.content,
            createdAt: m.createdAt,
            ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
            ...(m.quote ? { quote: m.quote } : {}),
          }))
          setMessages(list)
          if (list.length > 0) seededRef.current = true
          // 追问弹层新建的对话：末尾是刚写入的用户消息 → 自动补 AI 回复
          const last = list[list.length - 1]
          if (last && last.role === 'user' && autoRepliedRef.current !== last.id) {
            const created = last.createdAt ? Date.parse(last.createdAt) : NaN
            const fresh =
              Number.isFinite(created) && Date.now() - created <= AUTO_REPLY_FRESH_MS
            if (fresh) {
              // 读取并清除追问弹层留下的一次性「自我思考」偏好
              let think: boolean | undefined
              try {
                const flag = window.sessionStorage.getItem(FOLLOWUP_THINKING_KEY)
                if (flag === '1') think = true
                else if (flag === '0') think = false
                if (flag !== null) {
                  window.sessionStorage.removeItem(FOLLOWUP_THINKING_KEY)
                }
              } catch {
                /* 隐私模式忽略 */
              }
              autoRepliedRef.current = last.id
              // 等一次渲染（消息入 state）再请求
              window.setTimeout(() => {
                if (alive) void replyToLastRef.current(list, think)
              }, 120)
            }
          }
        } catch {
          /* 加载失败 → 空对话，不影响使用 */
        } finally {
          if (alive) setHistoryReady(true)
        }
      })()
      return () => {
        alive = false
      }
    }
    // ---- 卡片模式（原 ChatLog 通道） ----
    if (!cardId) {
      setHistoryReady(true)
      return
    }
    let alive = true
    setHistoryReady(false)
    seededRef.current = false
    const key = stateKey
    ;(async () => {
      try {
        const res = await fetch(
          `/api/chat-log?cardId=${encodeURIComponent(cardId)}&mode=${mode}`,
        )
        if (!res.ok) return
        const data = (await res.json()) as { messages?: ServerChatMsg[] }
        if (!alive) return
        const list: UIMessage[] = (data.messages || []).map((m) => ({
          id: m.id,
          sid: m.id,
          role: m.role,
          content: m.content,
          ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
        }))
        setMessages(list)
        if (list.length > 0) seededRef.current = true // 有历史则不再自动打招呼
        // AI 提问卡的已回答状态
        if (key) {
          const stRes = await fetch(`/api/state?key=${encodeURIComponent(key)}`)
          if (stRes.ok) {
            const st = (await stRes.json()) as { values?: Record<string, string | null> }
            const raw = st.values?.[key]
            if (raw) {
              try {
                const parsed = JSON.parse(raw) as Record<string, string>
                if (alive && parsed && typeof parsed === 'object') setAskAnswered(parsed)
              } catch {}
            }
          }
        }
      } catch {
        /* 加载失败 → 空对话，不影响使用 */
      } finally {
        if (alive) setHistoryReady(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [convId, cardId, mode, stateKey])

  // 已回答状态同步到服务端
  React.useEffect(() => {
    if (!stateKey || !historyReady) return
    void fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: stateKey, value: JSON.stringify(askAnswered) }),
    }).catch(() => {})
  }, [askAnswered, stateKey, historyReady])

  const send = React.useCallback(
    async (text: string, images: string[] = [], selfThinking?: boolean) => {
      let trimmed = text.trim()
      const imgs = allowImages ? images.filter(Boolean) : []
      // allow sending images without any text
      if (!trimmed && imgs.length > 0) {
        trimmed = '请仔细看这几张图片：先说明你看到了什么，再结合课文进行讲解。'
      }
      if (!trimmed) return
      const cid = convIdRef.current
      if (!cid && !content.trim()) {
        toast.error('请先选择一张有内容的背书卡')
        return
      }
      const quote = quoted?.trim() || undefined
      idRef.current += 1
      const userMsg: UIMessage = {
        id: `u-${idRef.current}-${Date.now().toString(36)}`,
        role: 'user',
        content: trimmed,
        ...(imgs.length > 0 ? { images: imgs } : {}),
        ...(quote ? { quote } : {}),
      }
      const nextMessages: UIMessage[] = [...messages, userMsg]
      setMessages(nextMessages)
      setInput('')
      setQuoted(null)
      setPending([])
      setLoading(true)
      try {
        // ---- 对话模式：最近 N 条消息 + 解析后的 content，一问一答成对入库 ----
        if (cid) {
          const effContent = await resolveConvContent(trimmed, messages)
          const reply = await requestReply(
            nextMessages.slice(-CONV_CONTEXT_WINDOW),
            effContent,
            selfThinking,
          )
          idRef.current += 1
          const aiMsg: UIMessage = {
            id: `a-${idRef.current}-${Date.now().toString(36)}`,
            role: 'assistant',
            content: reply,
          }
          setMessages((prev) => [...prev, aiMsg])
          // 自动朗读（仅朗读新回复，不读历史；默认关闭）
          if (autoSpeakRef.current && reply !== '（无回复）') {
            setSpeakingId(aiMsg.id)
            tts.speak(speakableText(reply))
          }
          const prevCount = messages.length
          await persistConvMessages(cid, [userMsg, aiMsg])
          // 首次问答完成后自动 AI 重命名（消息数≥2 且标题仍为默认）
          void maybeAutoRename(cid, prevCount)
          return
        }
        // ---- 卡片/自由模式（原 ChatLog 通道） ----
        // supervise mode (allowImages=false) strips images entirely
        const payload: ChatMessage[] = nextMessages.map((m) => ({
          role: m.role,
          content: m.quote ? `【引用原文】\n${m.quote}\n\n${m.content}` : m.content,
          ...(allowImages && m.images && m.images.length > 0
            ? { images: m.images }
            : {}),
        }))
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, messages: payload, content }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || '请求失败')
        }
        const data = (await res.json()) as { reply: string }
        const reply = (data.reply || '').trim() || '（无回复）'
        idRef.current += 1
        const aiMsg: UIMessage = {
          id: `a-${idRef.current}-${Date.now().toString(36)}`,
          role: 'assistant',
          content: reply,
        }
        setMessages((prev) => [...prev, aiMsg])
        // 自动朗读（仅朗读新回复，不读历史；默认关闭）
        if (autoSpeakRef.current && reply !== '（无回复）') {
          setSpeakingId(aiMsg.id)
          tts.speak(speakableText(reply))
        }
        // 服务端持久化（user + assistant 两条）；失败静默，不影响使用
        if (cardId) {
          void (async () => {
            const sidU = await persistMessage(cardId, mode, userMsg)
            if (sidU) {
              setMessages((prev) =>
                prev.map((x) => (x.id === userMsg.id ? { ...x, sid: sidU } : x)),
              )
            }
            const sidA = await persistMessage(cardId, mode, aiMsg)
            if (sidA) {
              setMessages((prev) =>
                prev.map((x) => (x.id === aiMsg.id ? { ...x, sid: sidA } : x)),
              )
            }
          })()
        }
      } catch (err) {
        toast.error(
          mode === 'supervise' ? '督背请求失败' : '提问请求失败',
        )
        toast.error(
          err instanceof Error ? err.message : '未知错误',
        )
      } finally {
        setLoading(false)
      }
    },
    [
      messages,
      content,
      mode,
      allowImages,
      quoted,
      tts.speak,
      resolveConvContent,
      requestReply,
      persistConvMessages,
      maybeAutoRename,
    ],
  )

  // 监听 'app:chatSend'：在当前对话内追加用户消息并触发 AI 回复（追问弹层派发）。
  // 仅对话模式实例处理（携带 conversationId 时需匹配），避免工具面板的
  // cardId 模式实例重复消费同一事件。
  React.useEffect(() => {
    const onChatSend = (
      e: Event,
    ) => {
      const d = (e as CustomEvent<{ text?: string; images?: string[]; selfThinking?: boolean; conversationId?: string }>)
        .detail
      if (!d || typeof d.text !== 'string' || !d.text.trim()) return
      const cid = convIdRef.current
      if (!cid) return // 非对话模式实例不处理
      if (typeof d.conversationId === 'string' && d.conversationId && d.conversationId !== cid) {
        return // 目标对话不是本实例绑定的对话
      }
      const imgs = Array.isArray(d.images)
        ? d.images.filter((x): x is string => typeof x === 'string')
        : []
      void send(
        d.text,
        imgs,
        typeof d.selfThinking === 'boolean' ? d.selfThinking : undefined,
      )
    }
    window.addEventListener('app:chatSend', onChatSend)
    return () => {
      window.removeEventListener('app:chatSend', onChatSend)
    }
  }, [send])

  // 监听 'app:newConversation'：新建对话（本组件自建并切换；page.tsx 不应重复创建）
  React.useEffect(() => {
    const onNewConv = (e: Event) => {
      const d = (e as CustomEvent<{ type?: string }>).detail
      void createConversation(typeof d?.type === 'string' ? d.type : undefined)
    }
    window.addEventListener('app:newConversation', onNewConv)
    return () => {
      window.removeEventListener('app:newConversation', onNewConv)
    }
  }, [createConversation])

  // Auto-seed a greeting for supervise mode（仅在服务端历史为空时；对话模式不自动打招呼）
  React.useEffect(() => {
    if (!historyReady) return
    if (seededRef.current) return
    if (inConvMode) {
      seededRef.current = true
      return
    }
    if (!content.trim()) return
    if (mode === 'supervise' && messages.length === 0) {
      seededRef.current = true
      void send('开始背诵吧，请引导我。')
    } else {
      seededRef.current = true
    }
  }, [historyReady, mode, content, messages.length, send, inConvMode])

  React.useEffect(() => {
    const el = scrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages, loading, kbOffset])

  const removePending = (id: string) => {
    setPending((prev) => prev.filter((p) => p.id !== id))
  }

  const handleFilesChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // allow re-picking the same file
    if (files.length === 0) return
    const room = MAX_IMAGES - pending.length
    if (room <= 0) {
      toast.warning(`每条消息最多 ${MAX_IMAGES} 张图片`)
      return
    }
    if (files.length > room) {
      toast.warning(`每条消息最多 ${MAX_IMAGES} 张图片，已保留前 ${room} 张`)
    }
    const chosen = files.slice(0, room)
    const results = await Promise.allSettled(
      chosen.map((f) => processImageFile(f)),
    )
    const urls: string[] = []
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        urls.push(r.value)
      } else {
        toast.error(`第 ${i + 1} 张图片处理失败`)
      }
    })
    if (urls.length > 0) {
      setPending((prev) => [
        ...prev,
        ...urls.map((dataUrl) => {
          idRef.current += 1
          return { id: `img-${idRef.current}`, dataUrl }
        }),
      ])
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    const images = allowImages ? pending.map((p) => p.dataUrl) : []
    void send(input, images)
  }

  // ---------- per-reply actions ----------

  const copyReply = async (m: UIMessage) => {
    try {
      // 复制只给正文：<thinking> 块属于内部草稿，不进剪贴板
      await navigator.clipboard.writeText(stripThinkingForCopy(m.content))
      setCopiedId(m.id)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 1600)
    } catch {
      toast.error('复制失败')
    }
  }


  /** 收藏/取消收藏整条消息（对话内星标）。 */
  const toggleFavorite = React.useCallback(
    async (m: UIMessage) => {
      const mid = m.sid ?? m.id
      const cid = convIdRef.current
      if (!cid || !mid) {
        toast.error('消息尚未保存，稍后再试')
        return
      }
      const existing = chatFavs.find((f) => f.messageId === mid && !f.segment)
      if (existing) {
        setChatFavs((prev) => prev.filter((f) => f.id !== existing.id))
        try {
          await fetch(`/api/chat-favorites?id=${encodeURIComponent(existing.id)}`, { method: 'DELETE' })
          toast.success('已取消收藏')
        } catch {
          void loadChatFavs()
          toast.error('取消收藏失败')
        }
        return
      }
      const body = {
        conversationId: cid,
        messageId: mid,
        conversationTitle: convMeta?.title || '新对话',
        role: m.role,
        content: m.content,
        segment: '',
        category: '默认',
      }
      try {
        const res = await fetch('/api/chat-favorites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error('收藏失败')
        const data = (await res.json()) as { favorite: (typeof chatFavs)[number] }
        setChatFavs((prev) => [data.favorite, ...prev])
        toast.success('已收藏到对话收藏')
      } catch {
        toast.error('收藏失败')
      }
    },
    [chatFavs, convMeta?.title, loadChatFavs],
  )

  // ---------- 收藏面板：批量 / 分类 / 导出 / AI 问 ----------

  const toggleFavSelected = (id: string) =>
    setFavSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const exitFavSelect = () => {
    setFavSelectMode(false)
    setFavSelected(new Set())
  }

  const allVisibleFavsSelected =
    visibleFavs.length > 0 && visibleFavs.every((f) => favSelected.has(f.id))

  const toggleSelectAllFavs = () => {
    setFavSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleFavsSelected) for (const f of visibleFavs) next.delete(f.id)
      else for (const f of visibleFavs) next.add(f.id)
      return next
    })
  }

  /** 批量取消收藏（DELETE ?ids=，按 50 条分片避免 URL 过长）。 */
  const deleteFavs = React.useCallback(async (ids: string[]) => {
    if (ids.length === 0) return
    if (ids.length > 1 && !window.confirm(`确定取消收藏选中的 ${ids.length} 条？`)) return
    setChatFavs((prev) => prev.filter((f) => !ids.includes(f.id)))
    setFavSelected((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.delete(id)
      return next
    })
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50)
        const res = await fetch(`/api/chat-favorites?ids=${chunk.map(encodeURIComponent).join(',')}`, {
          method: 'DELETE',
        })
        if (!res.ok) throw new Error('取消收藏失败')
      }
      toast.success(`已取消收藏 ${ids.length} 条`)
      if (ids.length > 1) {
        setFavSelectMode(false)
        setFavSelected(new Set())
      }
    } catch {
      void loadChatFavs()
      toast.error('取消收藏失败')
    }
  }, [loadChatFavs])

  /** 单条 / 批量改分类。 */
  const moveFavsToCategory = React.useCallback(async (ids: string[], category: string) => {
    if (ids.length === 0) return
    const cat = category.trim() || '默认'
    setChatFavs((prev) => prev.map((f) => (ids.includes(f.id) ? { ...f, category: cat } : f)))
    try {
      const res = await fetch('/api/chat-favorites', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, category: cat }),
      })
      if (!res.ok) throw new Error('修改分类失败')
      toast.success(`已移到「${cat}」`)
    } catch {
      void loadChatFavs()
      toast.error('修改分类失败')
    }
  }, [loadChatFavs])

  /** 新建自定义分类（本地保存；至少选一条时顺带把选中项移过去）。 */
  const addFavCategory = () => {
    const name = favNewCat.trim()
    if (!name) {
      toast.info('请输入分类名称')
      return
    }
    if (name === '全部' || favCategories.includes(name)) {
      toast.info('该分类已存在')
      return
    }
    const next = [...customFavCats, name]
    setCustomFavCats(next)
    try {
      window.localStorage.setItem('srt-fav-categories', JSON.stringify(next))
    } catch {
      /* 隐私模式忽略 */
    }
    setFavNewCat('')
    setFavNewCatOpen(false)
    if (favSelected.size > 0) void moveFavsToCategory([...favSelected], name)
    else {
      setFavCategory(name)
      toast.success(`已新建分类「${name}」`)
    }
  }

  /** 导出收藏（复用现有导出对话框：Markdown / HTML / TXT / PNG / JSON 全格式）。 */
  const openFavExport = (rows: typeof chatFavs) => {
    const picked = rows.length > 0 ? rows : visibleFavs
    if (picked.length === 0) {
      toast.info('没有可导出的收藏')
      return
    }
    setExportList(
      picked.map((f) => ({
        id: f.id,
        role: f.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: `【收藏 · ${f.category || '默认'}】${f.conversationTitle ? `（${f.conversationTitle}）` : ''}\n\n${f.content}`,
      })),
    )
    setFavOpen(false)
    exitFavSelect()
    window.setTimeout(() => setExportOpen(true), 0)
  }

  /** 就收藏内容问 AI：新建对话并把收藏正文作为种子，切过去后自动补回复。 */
  const askFavorite = React.useCallback(async (f: (typeof chatFavs)[number]) => {
    const body = f.content.trim().slice(0, 12000)
    if (!body) {
      toast.info('这条收藏没有正文')
      return
    }
    const seed = `（以下是我收藏的对话内容，分类：${f.category || '默认'}${f.conversationTitle ? `，原对话：${f.conversationTitle}` : ''}。请基于它继续讲解并回答我的问题）\n\n${body}`
    try {
      const convRes = await fetch('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'chat', cardId: cardId ?? '', title: `收藏提问 · ${(f.conversationTitle || '对话').slice(0, 10)}` }),
      })
      if (!convRes.ok) throw new Error('新建对话失败')
      const convData = (await convRes.json()) as { conversation?: ConversationSummary }
      const conv = convData.conversation
      if (!conv?.id) throw new Error('新建对话失败')
      const msgRes = await fetch(`/api/conversations/${encodeURIComponent(conv.id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: seed }] }),
      })
      if (!msgRes.ok) throw new Error('写入收藏内容失败')
      setFavOpen(false)
      exitFavSelect()
      setMessages([])
      setAskAnswered({})
      setConvSearchOpen(false)
      setConvSearchQ('')
      setConvSearchHits([])
      setLocalConvId(conv.id)
      setConvMeta(conv)
      convMetaRef.current = conv
      toast.success('已就这条收藏新建对话')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提问失败')
    }
  }, [cardId])

  /** Delete an assistant reply together with the adjacent (preceding) user message. */
  const deleteReply = (idx: number) => {
    const target = messages[idx]
    if (!target || target.role !== 'assistant') return
    const prevUser = idx > 0 && messages[idx - 1]?.role === 'user' ? messages[idx - 1] : null
    if (speakingId === target.id) tts.stop() // 停掉正在朗读的被删回复
    const remaining: UIMessage[] = [...messages]
    remaining.splice(idx, 1)
    if (prevUser) remaining.splice(idx - 1, 1)
    setMessages(remaining)
    // 已回答状态按 question 记忆 — 清理被删回复中 ask 卡片对应的键
    setAskAnswered((prev) => {
      const keys = splitAskSegments(target.content).flatMap((s) =>
        s.kind === 'ask' ? [s.ask.question] : [],
      )
      const usable = keys.filter((q) => q in prev)
      if (usable.length === 0) return prev
      const next = { ...prev }
      for (const q of usable) delete next[q]
      return next
    })
    // 同步删除服务端记录
    const cid = convIdRef.current
    if (cid) {
      // 批量按 id 删除（DELETE /messages {ids}）
      const sids = [target.sid, prevUser?.sid].filter((x): x is string => !!x)
      if (sids.length > 0) {
        void fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: sids }),
        }).catch(() => {})
      }
      return
    }
    for (const sid of [target.sid, prevUser?.sid]) {
      if (sid) {
        void fetch(`/api/chat-log?id=${encodeURIComponent(sid)}`, {
          method: 'DELETE',
        }).catch(() => {})
      }
    }
  }

  // ---------- 选中文字 / 长按消息菜单（SelectionToolbar 回调） ----------

  /** 朗读选中文字（复用 useQuickTts：音色/倍速与消息朗读一致）。 */
  const speakSelection = (text: string) => {
    tts.stop()
    setSpeakingId(null)
    setSpeakingSelection(true)
    tts.speak(text)
  }

  const stopSpeakSelection = () => {
    tts.stop()
    setSpeakingSelection(false)
  }

  /**
   * 追问选中文字：不弹独立窗口（原来的全局追问层会跳出当前对话）。
   * 改为把引用挂在输入框上方，用户直接在原对话里接着问；发送时随消息入库
   * 并前置给 AI，气泡里以「引用」折叠块展示。
   */
  const handleSelectionFollowup = (text: string) => {
    const t = text.replace(/\u00a0/g, ' ').trim()
    if (!t) return
    setQuoted(t.slice(0, 2000))
    setInput('')
    window.setTimeout(() => inputRef.current?.focus(), 60)
    toast.info('已引用，接着问就行')
  }

  /** 长按/右键菜单：按 data-mid 反查消息。 */
  const resolveMessageByMid = React.useCallback(
    (mid: string): SelectionMessageInfo | null => {
      const idx = messages.findIndex((m) => (m.sid ?? m.id) === mid)
      if (idx < 0) return null
      const m = messages[idx]
      return { id: m.id, role: m.role, content: m.content, index: idx }
    },
    [messages],
  )


  /** 划重点写回消息：把选中文字包成 ==颜色|文字==（color 为空则取消高亮）。 */
  const applyHighlight = React.useCallback(
    async (mid: string | undefined, text: string, color: string) => {
      const raw = String(text || '').trim()
      if (!raw) return
      if (!mid) {
        // 没有消息上下文（例如卡片模式选中文字）：保留原来的复制语法
        try {
          await navigator.clipboard.writeText(color ? `==${color}|${raw}==` : `==${raw}==`)
          toast.success(color ? '高亮语法已复制' : '已复制')
        } catch {
          toast.error('复制失败')
        }
        return
      }
      const idx = messages.findIndex((m) => (m.sid ?? m.id) === mid)
      if (idx < 0) return
      const msg = messages[idx]
      const esc = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      let next = msg.content
      if (!color) {
        next = next.replace(new RegExp(`==(?:[^=|\\n]{1,32}\\|)?${esc}==`), raw)
      } else {
        if (next.includes(`==${color}|${raw}==`)) return
        if (!next.includes(raw)) {
          toast.error('原文位置已变化，请重新选择')
          return
        }
        next = next.replace(raw, `==${color}|${raw}==`)
      }
      if (next === msg.content) return
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, content: next } : m)))
      const cid = convIdRef.current
      if (cid && msg.sid) {
        try {
          const res = await fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: msg.sid, content: next }),
          })
          if (!res.ok) throw new Error('保存高亮失败')
        } catch {
          setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, content: msg.content } : m)))
          toast.error('保存高亮失败，已撤销')
        }
      }
    },
    [messages],
  )

  /** 删除单条用户消息（长按菜单；服务端同步，失败静默）。 */
  const deleteUserMessage = (m: UIMessage) => {
    if (speakingId === m.id) tts.stop()
    setMessages((prev) => prev.filter((x) => x.id !== m.id))
    const cid = convIdRef.current
    if (cid && m.sid) {
      void fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [m.sid] }),
      }).catch(() => {})
    } else if (!cid && cardId && m.sid) {
      void fetch(`/api/chat-log?id=${encodeURIComponent(m.sid)}`, {
        method: 'DELETE',
      }).catch(() => {})
    }
    toast.success('已删除该消息')
  }

  /** 长按/右键消息菜单动作分发（与选择菜单功能对齐）。 */
  const handleMessageMenuAction = (
    key: 'speak' | 'copy' | 'export' | 'followup' | 'select' | 'delete',
    msg: SelectionMessageInfo,
  ) => {
    const target = messages[msg.index]
    const same = target && target.id === msg.id ? target : undefined
    switch (key) {
      case 'speak':
        if (same) speakMessage(same)
        break
      case 'copy':
        if (same) void copyReply(same)
        break
      case 'export':
        // 导出本条（v2.10.0+）：单条消息直接下载 .md 文件（含图片 dataURL），
        // 不进编辑器/不进剪贴板，永不溢出。
        if (same) {
          void exportMessages(
            [
              {
                id: same.id,
                role: same.role,
                content: stripThinkingForCopy(same.content),
                ...(same.images && same.images.length > 0 ? { images: same.images } : {}),
                ...(same.createdAt ? { createdAt: same.createdAt } : {}),
              },
            ],
            { format: 'md', includeImages: true, includeMeta: true },
            safeFileName(`${convMeta?.title || 'AI对话'}-第${msg.index + 1}条`),
          )
        }
        break
      case 'followup': {
        const quote = msg.content.trim().slice(0, 2000)
        if (quote) handleSelectionFollowup(quote)
        break
      }
      case 'select':
        setSelectMode(true)
        setSelectedIds(new Set([msg.id]))
        break
      case 'delete':
        if (!same) break
        if (same.role === 'assistant') deleteReply(msg.index)
        else deleteUserMessage(same)
        break
    }
  }

  // ---------- 消息多选（复制 / 删除 / 导出 / 分享） ----------

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectedMessages = React.useMemo(
    () => messages.filter((m) => selectedIds.has(m.id)),
    [messages, selectedIds],
  )

  /** 多选模式下按关键词过滤的可见消息（全选只作用于当前可见项）。 */
  const selectVisibleMessages = React.useMemo(() => {
    const q = selectQuery.trim().toLowerCase()
    if (!q) return messages
    return messages.filter((m) => (stripThinkingForCopy(m.content) || '').toLowerCase().includes(q))
  }, [messages, selectQuery])

  const allMsgsSelected =
    selectVisibleMessages.length > 0 &&
    selectVisibleMessages.every((m) => selectedIds.has(m.id))

  const toggleSelectAllMessages = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allMsgsSelected) {
        for (const m of selectVisibleMessages) next.delete(m.id)
      } else {
        for (const m of selectVisibleMessages) next.add(m.id)
      }
      return next
    })
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelectedIds(new Set())
    setSelectQuery('')
  }

  /** 清理被删消息中 ask 卡片的已回答状态。 */
  const purgeAskAnswered = (deleted: UIMessage[]) => {
    setAskAnswered((prev) => {
      const next = { ...prev }
      let changed = false
      for (const m of deleted) {
        for (const seg of splitAskSegments(m.content)) {
          if (seg.kind === 'ask' && seg.ask.question in next) {
            delete next[seg.ask.question]
            changed = true
          }
        }
      }
      return changed ? next : prev
    })
  }

  const copySelectedMessages = async () => {
    const picked = selectedMessages
    if (picked.length === 0) return
    try {
      const md = messagesToMarkdown(
        picked.map((m) => ({
          id: m.id,
          role: m.role,
          content: stripThinkingForCopy(m.content),
          ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
        })),
        { includeImages: false, mdMode: 'source' },
        convMeta?.title || 'AI 对话',
      )
      await navigator.clipboard.writeText(md)
      toast.success(`已复制 ${picked.length} 条消息`)
    } catch {
      toast.error('复制失败')
    }
  }

  const deleteSelectedMessages = () => {
    const picked = selectedMessages
    if (picked.length === 0) return
    if (picked.some((m) => m.id === speakingId)) tts.stop()
    setMessages(messages.filter((m) => !selectedIds.has(m.id)))
    purgeAskAnswered(picked)
    setSelectedIds(new Set())
    const cid = convIdRef.current
    const sids = picked.map((m) => m.sid).filter((x): x is string => !!x)
    if (cid && sids.length > 0) {
      void fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: sids }),
      }).catch(() => {})
    } else if (!cid && cardId) {
      for (const sid of sids) {
        void fetch(`/api/chat-log?id=${encodeURIComponent(sid)}`, {
          method: 'DELETE',
        }).catch(() => {})
      }
    }
    toast.success(`已删除 ${picked.length} 条消息`)
  }

  /** 打开导出对话框（导出列表 = 全部消息或勾选消息）。 */
  const openExportDialog = (list: UIMessage[]) => {
    if (list.length === 0) {
      toast.info('没有可导出的消息')
      return
    }
    setExportList(
      list.map((m) => ({
        id: m.id,
        role: m.role,
        content: stripThinkingForCopy(m.content),
        ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
      })),
    )
    setExportOpen(true)
  }

  /** 分享勾选消息（有效期确认后创建；主对话唯一分享途径）。 */
  const shareSelectedMessages = async (days: number) => {
    const cid = convIdRef.current
    if (!cid) return
    const sids = selectedMessages.map((m) => m.sid).filter((x): x is string => !!x)
    if (sids.length === 0) {
      toast.error('所选消息尚未同步到服务端，请稍后再试')
      return
    }
    await shareConversationLink(cid, days, sids)
  }

  const clearConversation = () => {
    tts.stop() // 清空时停掉朗读，避免孤儿播放
    setMessages([])
    setAskAnswered({})
    // 允许督背模式在清空后重新自动打招呼
    seededRef.current = false
    const cid = convIdRef.current
    if (cid) {
      // 对话模式：清空该对话全部消息
      void fetch(`/api/conversations/${encodeURIComponent(cid)}/messages`, {
        method: 'DELETE',
      }).catch(() => {})
      if (stateKey) {
        void fetch(`/api/state?key=${encodeURIComponent(stateKey)}`, {
          method: 'DELETE',
        }).catch(() => {})
      }
    } else if (cardId) {
      void fetch(
        `/api/chat-log?cardId=${encodeURIComponent(cardId)}&mode=${mode}`,
        { method: 'DELETE' },
      ).catch(() => {})
      if (stateKey) {
        void fetch(`/api/state?key=${encodeURIComponent(stateKey)}`, {
          method: 'DELETE',
        }).catch(() => {})
      }
    }
    toast.success('对话已清空')
  }

  // askAnswered 以 question 文本为键（而非消息 id）— 刷新/重载后消息 id
  // 会变成服务端行 id，按 question 记忆才能让「已回答」状态跨会话生效。
  const handleAskSend = (question: string, text: string) => {
    setAskAnswered((prev) => ({ ...prev, [question]: text }))
    void send(text)
  }

  // ---------- 对话模式头部操作 ----------

  const openSidebar = () => {
    if (onOpenSidebar) {
      onOpenSidebar()
    } else {
      window.dispatchEvent(new CustomEvent('app:toggleChatSidebar'))
    }
  }

  const newConversation = () => {
    // 经自身监听器创建（与侧边栏派发的 'app:newConversation' 同一通道）
    window.dispatchEvent(
      new CustomEvent('app:newConversation', {
        detail: { type: convMeta?.type || 'chat' },
      }),
    )
  }

  const runConvSearch = async () => {
    const cid = convIdRef.current
    const q = convSearchQ.trim()
    if (!cid || !q) {
      setConvSearchHits([])
      return
    }
    setConvSearching(true)
    try {
      const res = await fetch(
        `/api/conversations?q=${encodeURIComponent(q)}&conversationId=${encodeURIComponent(cid)}${convSearchExcludeCode ? '&excludeCode=1' : ''}`,
      )
      if (!res.ok) return
      const data = (await res.json()) as {
        messageHits?: { messageId: string; snippet: string; role: string; createdAt: string }[]
      }
      setConvSearchHits(data.messageHits ?? [])
      setConvSearchDone(true)
    } catch {
      /* 搜索失败保留空 */
    } finally {
      setConvSearching(false)
    }
  }

  const locateMessage = (messageId: string) => {
    const el = scrollRef.current?.querySelector(
      `[data-mid="${messageId.replace(/["'\\]/g, '')}"]`,
    )
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setHighlightId(messageId)
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = setTimeout(() => setHighlightId(null), 1800)
    } else {
      toast.info('该消息不在当前对话中')
    }
  }

  const handleConvRename = async () => {
    const cid = convIdRef.current
    const title = renameValue.trim()
    if (!cid || !title) return
    setRenaming(true)
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(cid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      })
      if (!res.ok) throw new Error('重命名失败')
      const data = (await res.json()) as { conversation?: ConversationSummary }
      if (data.conversation) {
        setConvMeta(data.conversation)
        convMetaRef.current = data.conversation
      }
      toast.success('已重命名')
      setRenameOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败')
    } finally {
      setRenaming(false)
    }
  }

  /** 当前对话是否主对话（AI问问）：隐藏 分享/重命名，仅可清空消息。 */
  const isMainConv = !!convMeta?.isMain

  const chatSurface = (
    <div
      className={cn(
        'flex flex-col gap-3',
        fullscreen ? 'h-full' : 'h-[60vh]',
      )}
      style={
        !fullscreen && kbOffset > 0
          ? { height: `calc(60vh - ${kbOffset}px)` }
          : undefined
      }
    >
      {/* 对话头部：侧边栏开关 / 标题 / 搜索 / 新建 / 更多
          （侧边栏入口与新建对话在旧版 AI问问 模式也可用，便于随时进入对话管理） */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={openSidebar}
          aria-label="打开对话列表"
          title="对话列表"
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
            HIT_AREA,
          )}
        >
          <PanelLeft className="size-4" strokeWidth={1.75} />
        </button>
        <div className="min-w-0 flex-1">
          {inConvMode ? (
            <>
              <p className="flex items-center gap-1 truncate text-sm font-semibold">
                {convMeta?.isMain && (
                  <Sparkles
                    className="size-3.5 shrink-0 text-emerald-500"
                    strokeWidth={2.25}
                    aria-label="主对话"
                  />
                )}
                <span className="truncate">{convMeta?.title || '新对话'}</span>
                {convMeta?.isMain && (
                  <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-px text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                    主对话
                  </span>
                )}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {convTypeMeta(convMeta?.type ?? '').emoji}{' '}
                {convTypeMeta(convMeta?.type ?? '').label} · {messages.length} 条消息
              </p>
            </>
          ) : (
            <p className="truncate text-sm font-semibold">AI 问问</p>
          )}
        </div>
        {inConvMode && (
          <button
            type="button"
            onClick={() => {
              setConvSearchOpen((v) => !v)
              setConvSearchHits([])
              setConvSearchQ('')
            }}
            aria-pressed={convSearchOpen}
            aria-label="搜索本对话"
            title="搜索本对话"
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors',
              HIT_AREA,
              convSearchOpen
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Search className="size-4" strokeWidth={1.75} />
          </button>
        )}
        {inConvMode && (
          <button
            type="button"
            onClick={() => {
              setFavOpen(true)
              void loadChatFavs()
            }}
            aria-label="对话收藏"
            title="对话收藏"
            className={cn(
              'relative flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors',
              HIT_AREA,
              chatFavs.length > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-600'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Star className="size-4" strokeWidth={1.75} fill={chatFavs.length > 0 ? 'currentColor' : 'none'} />
            {chatFavs.length > 0 && (
              <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-amber-500 px-1 text-[10px] font-semibold leading-4 text-white">
                {chatFavs.length > 99 ? '99+' : chatFavs.length}
              </span>
            )}
          </button>
        )}
        {inConvMode && (
          <button
            type="button"
            onClick={() => {
              setSelectMode((v) => !v)
              setSelectedIds(new Set())
            }}
            aria-pressed={selectMode}
            aria-label={selectMode ? '退出多选' : '多选消息'}
            title={selectMode ? '退出多选' : '多选消息'}
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors',
              HIT_AREA,
              selectMode
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <ListChecks className="size-4" strokeWidth={1.75} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setFullscreen((v) => !v)}
          aria-pressed={fullscreen}
          aria-label={fullscreen ? '退出全屏' : '全屏对话'}
          title={fullscreen ? '退出全屏（Esc）' : '全屏对话'}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
            HIT_AREA,
          )}
        >
          {fullscreen ? (
            <Minimize2 className="size-4" strokeWidth={1.75} />
          ) : (
            <Maximize2 className="size-4" strokeWidth={1.75} />
          )}
        </button>
          <button
            type="button"
            onClick={newConversation}
            aria-label="新建对话"
            title="新建对话"
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
              HIT_AREA,
            )}
          >
            <Plus className="size-4" strokeWidth={1.75} />
          </button>
          {/* ⋮ 更多操作：导出/清空 对所有模式可用；分享/重命名 仅非主对话可用 */}
          <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="更多对话操作"
                  title="更多"
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                    HIT_AREA,
                  )}
                >
                  <MoreVertical className="size-4" strokeWidth={1.75} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="z-[80] w-44">
                {/* 从当前 AI 讲解一键创建新对话（承接讲解继续讨论） */}
                <DropdownMenuItem onClick={() => void createFromExplanation()}>
                  <MessageCircleQuestion className="size-4" />
                  从此讲解创建对话
                </DropdownMenuItem>
                {!isMainConv && (
                  <DropdownMenuItem onClick={() => setShareConvOpen(true)}>
                    <Share2 className="size-4" />
                    分享对话
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => openExportDialog(messages)}>
                  <Download className="size-4" />
                  导出对话
                </DropdownMenuItem>
                {!isMainConv && (
                  <DropdownMenuItem
                    onClick={() => {
                      setRenameValue(convMeta?.title ?? '')
                      setRenameOpen(true)
                    }}
                  >
                    <Pencil className="size-4" />
                    重命名
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setConfirmClearOpen(true)}>
                  <Trash2 className="size-4" />
                  清空消息
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
        </div>

      {/* 对话内搜索条（命中后点击滚动定位） */}
      {inConvMode && convSearchOpen && (
        <div className="flex flex-col gap-1.5">
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              void runConvSearch()
            }}
          >
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
              <Input
                value={convSearchQ}
                onChange={(e) => { setConvSearchQ(e.target.value); setConvSearchDone(false) }}
                placeholder="搜索本对话…"
                aria-label="搜索本对话"
                className="h-9 rounded-full pl-8 pr-3 text-sm"
              />
            </div>
            {/* 语音搜索：识别结果填入对话内搜索框 */}
            <VoiceInput
              size="sm"
              context="search"
              className={TOUCH_MIC}
              onText={(t) => setConvSearchQ(t)}
            />
            <Button
              type="submit"
              variant="outline"
              size="icon"
              aria-label="搜索"
              className="size-9 shrink-0"
              disabled={convSearching || !convSearchQ.trim()}
            >
              {convSearching ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Search className="size-4" />
              )}
            </Button>
          </form>
          <label className="flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground">
            <input
              type="checkbox"
              checked={convSearchExcludeCode}
              onChange={(e) => {
                setConvSearchExcludeCode(e.target.checked)
                setConvSearchDone(false)
              }}
              className="size-3.5 accent-emerald-600"
            />
            排除代码块
          </label>
          {convSearchDone && convSearchHits.length === 0 && convSearchQ.trim() && (
            <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              没有找到包含「{convSearchQ.trim()}」的消息
            </p>
          )}
          {convSearchHits.length > 0 && (
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border bg-muted/30 p-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border">
              {convSearchHits.map((h) => (
                <button
                  key={h.messageId}
                  type="button"
                  onClick={() => locateMessage(h.messageId)}
                  className="block w-full rounded-lg px-2 py-1.5 text-left text-xs leading-relaxed transition-colors hover:bg-accent"
                >
                  <span className="mr-1 text-[10px] text-muted-foreground">
                    {h.role === 'user' ? '我' : 'AI'}
                  </span>
                  {h.snippet}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 消息多选操作条：全选 / 已选 N 条 / 复制 / 删除 / 导出 / 分享 / 完成 */}
      {selectMode && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5">
          <button
            type="button"
            onClick={toggleSelectAllMessages}
            className="flex h-8 shrink-0 items-center rounded-full border border-border bg-background px-2.5 text-xs transition-colors hover:bg-accent"
          >
            {allMsgsSelected ? '取消全选' : '全选'}
          </button>
          <span className="min-w-0 flex-1 basis-16 truncate text-xs text-muted-foreground">
            已选 {selectedMessages.length} / {selectVisibleMessages.length} 条
          </span>
          <label className="relative flex h-8 min-w-0 flex-[1_1_100%] items-center sm:flex-[0_1_180px]">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
            <input
              value={selectQuery}
              onChange={(e) => setSelectQuery(e.target.value)}
              placeholder="搜索消息后勾选…"
              aria-label="搜索要导出的消息"
              className="h-8 w-full rounded-full border border-border bg-background pl-8 pr-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-full text-xs"
            disabled={selectedMessages.length === 0}
            onClick={() => void copySelectedMessages()}
          >
            <Copy className="size-3.5" />
            复制
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                disabled={selectedMessages.length === 0}
                className="h-8 rounded-full border-destructive/40 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
                删除
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="z-[80]">
              <AlertDialogHeader>
                <AlertDialogTitle>删除所选消息</AlertDialogTitle>
                <AlertDialogDescription>
                  确定删除已选的 {selectedMessages.length} 条消息吗？此操作无法恢复。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction
                  onClick={deleteSelectedMessages}
                  className="bg-red-600 text-white hover:bg-red-700"
                >
                  删除
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-full text-xs"
            disabled={selectedMessages.length === 0}
            onClick={() => openExportDialog(selectedMessages)}
          >
            <Download className="size-3.5" />
            导出
          </Button>
          {inConvMode && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-full text-xs"
              disabled={selectedMessages.length === 0}
              onClick={() => setShareSelOpen(true)}
            >
              <Share2 className="size-3.5" />
              分享
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-8 shrink-0 rounded-full text-xs"
            onClick={exitSelectMode}
          >
            完成
          </Button>
        </div>
      )}

      {/* 顶部工具条：自动朗读开关 + 音色设置（多选模式下隐藏） */}
      {!selectMode && (
        <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={toggleAutoSpeak}
          aria-pressed={autoSpeak}
          aria-label={autoSpeak ? '关闭自动朗读' : '开启自动朗读'}
          title={autoSpeak ? '关闭自动朗读' : '开启自动朗读'}
          className={cn(
            'flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors',
            HIT_AREA,
            autoSpeak
              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          {autoSpeak ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
          自动朗读
        </button>
        <Popover open={voiceOpen} onOpenChange={handleVoiceOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="音色设置"
              title="音色设置"
              className={cn(
                'flex size-8 items-center justify-center rounded-full border transition-colors',
                HIT_AREA,
                voiceOpen
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Settings2 className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="z-[80] w-72 rounded-2xl">
            <div className="flex flex-col gap-3">
              <p className="text-sm font-semibold">朗读音色</p>
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs text-muted-foreground">引擎</Label>
                <Select
                  value={tts.pref.provider}
                  onValueChange={(v) =>
                    changeTtsPref({ ...tts.pref, provider: v as VoiceProvider })
                  }
                >
                  <SelectTrigger className="h-9 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[100]">
                    <SelectItem value="zai">AI云端</SelectItem>
                    <SelectItem value="custom">自定义API</SelectItem>
                    <SelectItem value="browser">浏览器</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {tts.pref.provider === 'zai' && (
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs text-muted-foreground">音色</Label>
                  <Select
                    value={tts.pref.voice}
                    onValueChange={(v) => changeTtsPref({ ...tts.pref, voice: v })}
                  >
                    <SelectTrigger className="h-9 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-[100]">
                      {TTS_VOICES.map((v) => (
                        <SelectItem key={v.value} value={v.value}>
                          {v.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {tts.pref.provider === 'custom' && (
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs text-muted-foreground">音色</Label>
                  <Input
                    value={tts.pref.voice}
                    onChange={(e) => changeTtsPref({ ...tts.pref, voice: e.target.value })}
                    placeholder="音色名，如 alloy / nova"
                    className="h-9"
                  />
                </div>
              )}
              {tts.pref.provider === 'browser' && (
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs text-muted-foreground">系统语音</Label>
                  {browserVoices.length > 0 ? (
                    <Select
                      value={tts.pref.voiceURI ?? ''}
                      onValueChange={(v) => changeTtsPref({ ...tts.pref, voiceURI: v })}
                    >
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue placeholder="选择系统语音" />
                      </SelectTrigger>
                      <SelectContent className="z-[100]">
                        {browserVoices.map((v) => (
                          <SelectItem key={v.voiceURI} value={v.voiceURI}>
                            {v.name} ({v.lang})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="text-xs text-muted-foreground">正在加载系统语音…</div>
                  )}
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">朗读速度</Label>
                  <span className="text-xs font-medium tabular-nums">
                    {tts.pref.speed.toFixed(
                      tts.pref.speed === Math.floor(tts.pref.speed) ? 1 : 2,
                    )}
                    x
                  </span>
                </div>
                <Slider
                  value={[tts.pref.speed]}
                  min={0.5}
                  max={3}
                  step={0.05}
                  aria-label="朗读速度"
                  onValueChange={(vals) =>
                    changeTtsPref({ ...tts.pref, speed: clampSpeed(vals[0]) })
                  }
                />
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>0.5x</span>
                  <span>3x</span>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                更改在关闭弹层时保存为「{mode === 'supervise' ? 'AI 督背' : 'AI 问问'}」默认音色
              </p>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto rounded-md [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:min-h-6 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent"
      >
        <div className="flex flex-col gap-3 p-1">
          {messages.length > 0 && (
            <div className="flex justify-end -mb-1">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      'flex items-center gap-1 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                      HIT_AREA_LG,
                    )}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.75} />
                    清空对话
                  </button>
                </AlertDialogTrigger>
                <AlertDialogContent className="z-[80]">
                  <AlertDialogHeader>
                    <AlertDialogTitle>清空对话</AlertDialogTitle>
                    <AlertDialogDescription>
                      确定清空全部对话记录吗？此操作无法恢复。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={clearConversation}
                      className="bg-red-600 text-white hover:bg-red-700"
                    >
                      清空
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )}

          {messages.length === 0 && !loading && (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
              <MessageCircleQuestion className="size-8 text-muted-foreground/40" />
              {inConvMode
                ? '开始你的第一句对话吧，选中阅读内容还能随时追问。'
                : mode === 'supervise'
                  ? 'AI 督背老师将引导你逐句背诵，准备好后说「开始」。'
                  : allowImages
                    ? '对课文有疑问？尽管问 AI，也可以附上课本照片。'
                    : '对课文有疑问？尽管问 AI。'}
            </div>
          )}

          {selectMode && selectVisibleMessages.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              没有匹配「{selectQuery}」的消息
            </p>
          )}
          {(selectMode ? selectVisibleMessages : messages).map((m, idx) => {
            const mid = m.sid ?? m.id
            const think = m.role === 'assistant' ? splitThinking(m.content) : null
            const msgSelected = selectedIds.has(m.id)
            return (
              <div
                key={m.id}
                data-mid={mid}
                onClick={selectMode ? () => toggleSelected(m.id) : undefined}
                className={cn(
                  'flex w-full gap-1.5 rounded-2xl transition-shadow',
                  m.role === 'user' ? 'justify-end' : 'justify-start',
                  highlightId === mid && 'ring-2 ring-emerald-500/60 ring-offset-1',
                  selectMode && 'cursor-pointer',
                  selectMode && msgSelected && 'bg-emerald-500/5',
                )}
              >
                {selectMode && (
                  <Checkbox
                    checked={msgSelected}
                    tabIndex={-1}
                    aria-label={`选择第 ${idx + 1} 条消息`}
                    className="mt-1.5 shrink-0 self-start"
                    onCheckedChange={() => toggleSelected(m.id)}
                  />
                )}
                {m.role === 'user' ? (
                  <div
                    className={cn(
                      'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm leading-relaxed text-primary-foreground [-webkit-touch-callout:none]',
                      selectMode && 'pointer-events-none',
                    )}
                  >
                    {m.images && m.images.length > 0 && (
                      <div className="mb-1.5 flex max-w-[200px] flex-wrap gap-1.5">
                        {m.images.map((src, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setZoomImage(src)}
                            aria-label="放大图片"
                            className="relative after:absolute after:-inset-1 after:rounded-lg after:content-['']"
                          >
                            <img
                              src={src}
                              alt="附图"
                              className="h-16 w-16 max-w-full rounded-lg object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                    {m.quote ? (
                      <QuoteBlock text={m.quote} tone="user" />
                    ) : null}
                    {m.content.includes('==') || m.content.includes('%%') ? (
                      <RichContent content={m.content} className="max-w-full text-sm leading-relaxed" />
                    ) : (
                      m.content
                    )}
                  </div>
                ) : (
                  <div
                    className={cn(
                      'flex w-full flex-col items-start gap-1 [-webkit-touch-callout:none]',
                      selectMode && 'pointer-events-none',
                    )}
                  >
                    {think && think.thinking ? <ThinkingBlock text={think.thinking} /> : null}
                    {splitAskSegments(think ? think.body : m.content).map((seg, i) =>
                      seg.kind === 'ask' ? (
                        <AskCard
                          key={i}
                          ask={seg.ask}
                          answered={askAnswered[seg.ask.question]}
                          busy={loading}
                          onSend={(text) => handleAskSend(seg.ask.question, text)}
                        />
                      ) : seg.value.trim() ? (
                        <RichContent
                          key={i}
                          content={seg.value}
                          /* w-fit：气泡按内容收边，短回复不再撑满 85% 留一大片空白 */
                          className="w-fit max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2"
                        />
                      ) : null,
                    )}
                  {/* reply actions: speak / copy / delete（多选模式下隐藏） */}
                  {!selectMode && (
                  <div className="ml-1 flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => speakMessage(m)}
                      aria-label={speakingId === m.id ? '停止朗读' : '朗读该回复'}
                      title={speakingId === m.id ? '停止朗读' : '朗读该回复'}
                      className={cn(
                        'flex size-7 items-center justify-center rounded-lg transition-colors hover:bg-accent',
                        HIT_AREA,
                        speakingId === m.id
                          ? 'text-emerald-600'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {speakingId === m.id ? (
                        <Pause className="size-3.5" strokeWidth={2} />
                      ) : (
                        <Volume2 className="size-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyReply(m)}
                      aria-label="复制该回复"
                      className={cn(
                        'flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                        HIT_AREA,
                      )}
                    >
                      {copiedId === m.id ? (
                        <Check className="size-3.5 text-emerald-600" strokeWidth={2} />
                      ) : (
                        <Copy className="size-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleFavorite(m)}
                      aria-label={favSet.has(mid) ? '取消收藏' : '收藏该回复'}
                      title={favSet.has(mid) ? '取消收藏' : '收藏该回复'}
                      aria-pressed={favSet.has(mid)}
                      className={cn(
                        'flex size-7 items-center justify-center rounded-lg transition-colors hover:bg-accent',
                        HIT_AREA,
                        favSet.has(mid) ? 'text-amber-500' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Star className="size-3.5" strokeWidth={1.75} fill={favSet.has(mid) ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteReply(idx)}
                      aria-label="删除该回复（连带相邻提问）"
                      className={cn(
                        'flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-red-600',
                        HIT_AREA,
                      )}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                  )}
                </div>
              )}
              {!selectMode && m.role === 'user' ? (
                <button
                  type="button"
                  onClick={() => void toggleFavorite(m)}
                  aria-label={favSet.has(mid) ? '取消收藏' : '收藏该提问'}
                  title={favSet.has(mid) ? '取消收藏' : '收藏该提问'}
                  className={cn(
                    'mt-1 flex size-7 shrink-0 items-center justify-center self-start rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                    HIT_AREA,
                    favSet.has(mid) && 'text-amber-500',
                  )}
                >
                  <Star className="size-3.5" strokeWidth={1.75} fill={favSet.has(mid) ? 'currentColor' : 'none'} />
                </button>
              ) : null}
              </div>
            )
          })}

          {loading && (
            <div className="flex justify-start">
              <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm bg-muted px-3 py-2">
                <Dot delay="0ms" />
                <Dot delay="150ms" />
                <Dot delay="300ms" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 选中文字 / 长按消息菜单：朗读 / 复制 / 追问 / 划重点 / 多选 / 删除 */}
      <SelectionToolbar
        containerRef={scrollRef}
        disabled={selectMode}
        reading={speakingSelection}
        onSpeak={speakSelection}
        onStopSpeak={stopSpeakSelection}
        onFollowup={handleSelectionFollowup}
        resolveMessage={resolveMessageByMid}
        onMessageAction={handleMessageMenuAction}
        canSelectMessages={inConvMode}
        speakingMessageId={speakingId}
        onHighlight={applyHighlight}
      />

      {/* 引用原文（选中文字追问）：挂在输入框上方，不弹独立窗口 */}
      {quoted && (
        <div className="mx-1 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-1.5">
          <Quote className="mt-0.5 size-3.5 shrink-0 text-emerald-600" strokeWidth={2} />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium text-emerald-700">引用</div>
            <div className="line-clamp-2 whitespace-pre-wrap break-words text-[12px] leading-snug text-muted-foreground">
              {quoted}
            </div>
          </div>
          <button
            type="button"
            aria-label="取消引用"
            onClick={() => setQuoted(null)}
            className="relative -mr-1 -mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1.5 after:rounded-full after:content-[''] hover:bg-muted"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* pending image thumbnails */}
      {allowImages && pending.length > 0 && (
        <div className="flex flex-wrap gap-2 px-1">
          {pending.map((p) => (
            <div key={p.id} className="relative">
              <img
                src={p.dataUrl}
                alt="待发送图片"
                className="size-16 rounded-lg border object-cover"
              />
              <button
                type="button"
                onClick={() => removePending(p.id)}
                aria-label="移除图片"
                className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-destructive text-white shadow after:absolute after:-inset-3 after:rounded-[inherit] after:content-['']"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        {allowImages && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handleFilesChange}
            />
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="添加图片"
              className={TOUCH_SM}
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || pending.length >= MAX_IMAGES}
            >
              <ImagePlus className="size-4" />
            </Button>
          </>
        )}
        <Input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={keepInputVisible}
          placeholder={
            mode === 'supervise'
              ? '回复督背老师…（可语音输入）'
              : '输入你的问题…（可语音输入）'
          }
          disabled={loading}
        />
        {/* 语音输入：识别结果追加到输入框 */}
        <VoiceInput
          size="sm"
          variant="outline"
          context={mode === 'supervise' ? 'supervise' : 'ask'}
          disabled={loading}
          className={TOUCH_MIC}
          onText={(t) => setInput((prev) => (prev ? prev + t : t))}
        />
        <Button
          type="submit"
          size="icon"
          className={TOUCH_SM}
          disabled={loading || (!input.trim() && pending.length === 0)}
          aria-label="发送"
        >
          {loading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
        </Button>
      </form>

      {/* 图片查看器：缩放（按钮/滚轮/双击/双指）、平移、旋转、下载 */}
      <ImageViewer
        src={zoomImage}
        open={!!zoomImage}
        onOpenChange={(o) => {
          if (!o) setZoomImage(null)
        }}
      />

      {/* 对话收藏 */}
      <Dialog
        open={favOpen}
        onOpenChange={(o) => {
          setFavOpen(o)
          if (!o) exitFavSelect()
        }}
      >
        <DialogContent className="z-[80] flex max-h-[88vh] w-[94vw] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                对话收藏
                <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{chatFavs.length} 条</span>
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                全局收藏 · 可搜索 / 分类 / 排序 / 批量导出 / 就收藏问 AI
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => (favSelectMode ? exitFavSelect() : setFavSelectMode(true))}
                className={cn(
                  'flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] transition-colors',
                  favSelectMode
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
                    : 'border-border bg-background text-muted-foreground hover:bg-accent',
                )}
                aria-pressed={favSelectMode}
              >
                <ListChecks className="size-3.5" />
                {favSelectMode ? '完成' : '批量'}
              </button>
              <button
                type="button"
                onClick={() => setFavOpen(false)}
                className="rounded-full p-1.5 text-muted-foreground hover:bg-accent"
                aria-label="关闭"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {/* 搜索 / 语音 / 排序 */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
            <label className="relative flex h-9 min-w-0 flex-1 basis-40 items-center">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
              <input
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
                placeholder="搜索收藏内容、对话名、分类…"
                aria-label="搜索收藏"
                className="h-9 w-full rounded-full border border-border bg-background pl-8 pr-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
            <VoiceInput
              size="sm"
              context="search"
              className={TOUCH_MIC}
              onText={(t) => setFavQuery((prev) => (prev ? `${prev} ${t}` : t))}
            />
            <select
              value={favSort}
              onChange={(e) => setFavSort(e.target.value as typeof favSort)}
              aria-label="收藏排序"
              className="h-9 rounded-full border border-border bg-background px-2 text-xs outline-none"
            >
              <option value="newest">最新收藏</option>
              <option value="oldest">最早收藏</option>
              <option value="conversation">按对话</option>
              <option value="role">按角色</option>
            </select>
            <button
              type="button"
              onClick={() => openFavExport(visibleFavs)}
              aria-label="导出当前筛选的收藏"
              title="导出当前筛选"
              disabled={visibleFavs.length === 0}
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <Download className="size-3.5" />
            </button>
          </div>

          {/* 分类 */}
          <div className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {favCategories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setFavCategory(c)}
                className={cn(
                  'h-7 shrink-0 rounded-full border px-2.5 text-[11px] transition-colors',
                  favCategory === c
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-border bg-background text-muted-foreground hover:bg-accent',
                )}
              >
                {c}
                {c !== '全部' && (
                  <span className="ml-1 opacity-70">
                    {chatFavs.filter((f) => (f.category || '默认') === c).length}
                  </span>
                )}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setFavNewCatOpen((v) => !v)}
              className="h-7 shrink-0 rounded-full border border-dashed border-border px-2.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title={favSelected.size > 0 ? '新建分类并移入已选收藏' : '新建分类'}
            >
              + 新建
            </button>
          </div>

          {favNewCatOpen && (
            <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 pb-2">
              <input
                autoFocus
                value={favNewCat}
                onChange={(e) => setFavNewCat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addFavCategory()
                  }
                  if (e.key === 'Escape') setFavNewCatOpen(false)
                }}
                maxLength={24}
                placeholder="新分类名称（最多 24 字）"
                aria-label="新分类名称"
                className="h-8 min-w-0 flex-1 rounded-full border border-border bg-background px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="button"
                onClick={addFavCategory}
                className="h-8 shrink-0 rounded-full bg-emerald-600 px-3 text-[11px] text-white hover:bg-emerald-700"
              >
                创建
              </button>
              <button
                type="button"
                onClick={() => setFavNewCatOpen(false)}
                className="h-8 shrink-0 rounded-full border border-border px-2.5 text-[11px] text-muted-foreground"
              >
                取消
              </button>
            </div>
          )}

          {/* 批量操作条 */}
          {favSelectMode && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-y border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
              <button
                type="button"
                onClick={toggleSelectAllFavs}
                className="h-8 rounded-full border border-border bg-background px-2.5 text-[11px] hover:bg-accent"
              >
                {allVisibleFavsSelected ? '取消全选' : '全选'}
              </button>
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                已选 {favSelected.size} / {visibleFavs.length} 条
              </span>
              <select
                defaultValue=""
                aria-label="批量移动到分类"
                disabled={favSelected.size === 0}
                onChange={(e) => {
                  const c = e.target.value
                  if (c) void moveFavsToCategory([...favSelected], c)
                  e.currentTarget.value = ''
                }}
                className="h-8 rounded-full border border-border bg-background px-2 text-[11px] disabled:opacity-50"
              >
                <option value="">移到分类…</option>
                {favCategories
                  .filter((c) => c !== '全部')
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={favSelected.size === 0}
                onClick={() => openFavExport(chatFavs.filter((f) => favSelected.has(f.id)))}
                className="flex h-8 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-[11px] hover:bg-accent disabled:opacity-50"
              >
                <Download className="size-3.5" />
                导出
              </button>
              <button
                type="button"
                disabled={favSelected.size === 0}
                onClick={() => void deleteFavs([...favSelected])}
                className="flex h-8 items-center gap-1 rounded-full border border-red-500/30 px-2.5 text-[11px] text-red-600 hover:bg-red-500/10 disabled:opacity-50"
              >
                <Trash2 className="size-3.5" />
                取消收藏
              </button>
            </div>
          )}

          {/* 列表 */}
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {visibleFavs.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {chatFavs.length === 0
                  ? '还没有收藏，点消息旁的星标即可收藏'
                  : '没有匹配的收藏，换个关键词或分类试试'}
              </p>
            ) : (
              visibleFavs.slice(0, favLimit).map((f) => {
                const cat = f.category || '默认'
                const checked = favSelected.has(f.id)
                return (
                  <div
                    key={f.id}
                    className={cn(
                      'mb-1.5 flex items-start gap-2 rounded-xl border p-2 transition-colors',
                      checked ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-transparent hover:bg-accent/60',
                    )}
                  >
                    {favSelectMode && (
                      <button
                        type="button"
                        onClick={() => toggleFavSelected(f.id)}
                        aria-label={checked ? '取消选择' : '选择收藏'}
                        aria-pressed={checked}
                        className={cn(
                          'mt-1 flex size-5 shrink-0 items-center justify-center rounded-md border',
                          checked
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-border bg-background text-transparent',
                        )}
                      >
                        <Check className="size-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        if (favSelectMode) {
                          toggleFavSelected(f.id)
                          return
                        }
                        setFavOpen(false)
                        exitFavSelect()
                        if (f.conversationId && f.conversationId !== convId) {
                          pendingFavJumpRef.current = f.messageId
                          window.dispatchEvent(
                            new CustomEvent('app:openConversation', {
                              detail: { id: f.conversationId },
                            }),
                          )
                          return
                        }
                        setHighlightId(f.messageId)
                        window.setTimeout(() => setHighlightId(null), 2200)
                        document
                          .querySelector(`[data-mid="${CSS.escape(f.messageId)}"]`)
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                      }}
                    >
                      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0.5 font-medium',
                            f.role === 'user' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-sky-500/10 text-sky-700',
                          )}
                        >
                          {f.role === 'user' ? '我' : 'AI'}
                        </span>
                        <span className="max-w-[9rem] truncate">{f.conversationTitle || '对话'}</span>
                        <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-amber-700">{cat}</span>
                        <span>{new Date(f.createdAt).toLocaleDateString('zh-CN')}</span>
                      </div>
                      <RichContent
                        content={f.content}
                        maxHeight={168}
                        className="max-w-full text-[12px] leading-relaxed [&_p]:my-0.5"
                      />
                    </button>
                    {!favSelectMode && (
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <select
                          value={cat}
                          onChange={(e) => void moveFavsToCategory([f.id], e.target.value)}
                          aria-label={`修改「${f.conversationTitle || '收藏'}」分类`}
                          className="h-7 max-w-[5.5rem] rounded-full border border-border bg-background px-1 text-[10px] outline-none"
                        >
                          {favCategories
                            .filter((c) => c !== '全部' || c === cat)
                            .map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => speakFavorite(f)}
                          aria-label={speakingFavId === f.id ? '停止朗读这条收藏' : '朗读这条收藏'}
                          title={speakingFavId === f.id ? '停止朗读' : '朗读'}
                          className="rounded-full p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {speakingFavId === f.id ? (
                            <VolumeX className="size-3.5" />
                          ) : (
                            <Volume2 className="size-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void askFavorite(f)}
                          aria-label="就这条收藏问 AI"
                          title="就这条收藏问 AI"
                          className="flex h-7 items-center gap-0.5 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <MessageCircleQuestion className="size-3.5" />
                          AI问
                        </button>
                        <button
                          type="button"
                          aria-label="取消收藏"
                          title="取消收藏"
                          className="rounded-full p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-600"
                          onClick={() => void deleteFavs([f.id])}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )
              })
            )}
            {visibleFavs.length > favLimit && (
              <button
                type="button"
                onClick={() => setFavLimit((n) => n + 50)}
                className="mt-1 h-9 w-full rounded-xl border border-dashed border-border text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                加载更多（还剩 {visibleFavs.length - favLimit} 条）
              </button>
            )}
          </div>
          <div className="shrink-0 border-t border-border px-3 py-2 text-center text-[10px] text-muted-foreground">
            {favSelectMode ? '勾选后可批量导出 / 改分类 / 取消收藏' : '点击收藏跳回原消息 · 分类下拉可随时整理'}
          </div>
        </DialogContent>
      </Dialog>

      {/* 对话重命名 */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="z-[80] rounded-2xl">
          <DialogHeader>
            <DialogTitle>重命名对话</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            placeholder="输入新名称"
            aria-label="新名称"
            className="h-10 rounded-xl"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                void handleConvRename()
              }
            }}
          />
          <DialogFooter>
            <Button variant="outline" className="rounded-full" onClick={() => setRenameOpen(false)}>
              取消
            </Button>
            <Button
              className="rounded-full"
              disabled={renaming || !renameValue.trim()}
              onClick={() => void handleConvRename()}
            >
              {renaming && <Loader2 className="size-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 对话模式清空消息确认（更多菜单入口） */}
      <AlertDialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <AlertDialogContent className="z-[80]">
          <AlertDialogHeader>
            <AlertDialogTitle>清空对话</AlertDialogTitle>
            <AlertDialogDescription>
              确定清空「{convMeta?.title || '当前对话'}」的全部消息吗？此操作无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                clearConversation()
                setConfirmClearOpen(false)
              }}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 整对话分享：先选有效期（主对话隐藏入口） */}
      <ConversationShareDialog
        open={shareConvOpen}
        onOpenChange={setShareConvOpen}
        title={`分享对话「${convMeta?.title ?? ''}」`}
        mode="single"
        onConfirm={(days) => {
          const cid = convIdRef.current
          setShareConvOpen(false)
          if (cid) void shareConversationLink(cid, days)
        }}
      />

      {/* 勾选消息分享：先选有效期（主对话唯一分享途径） */}
      <ConversationShareDialog
        open={shareSelOpen}
        onOpenChange={setShareSelOpen}
        title={`分享所选 ${selectedMessages.length} 条消息`}
        description="将只分享勾选的消息（不含未勾选内容），创建只读链接并复制到剪贴板；到期后链接自动失效。"
        mode="single"
        onConfirm={(days) => {
          setShareSelOpen(false)
          void shareSelectedMessages(days)
        }}
      />

      {/* 导出对话 / 导出所选消息（格式选择 + 包含图片 + MD 形式 + 消息勾选） */}
      <ConversationExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        sections={[
          {
            title: convMeta?.title || 'AI 对话',
            type: convMeta?.type,
            messages: exportList,
          },
        ]}
        contentClassName="z-[80]"
        hideMessagePicker
      />
    </div>
  )

  // 全屏模式：portal 到 body 的 fixed inset-0 z-[70] 覆盖层（自带头部/消息区/
  // 底部输入区，Safe Area 与软键盘适配；三种挂载点（根级 Sheet / tools-sheet
  // /其它）自包含可用，Esc 或按钮退出）。
  if (fullscreen) {
    // 不走 createPortal(document.body)——那会使全屏层脱离宿主 Sheet 子树，
    // 点击侧边栏按钮时 Radix DismissableLayer 判定 outside-click → 误关 Sheet。
    // 改为返回 fixed 层（仍在 Sheet 内容子树内，视觉全屏，outside-click 不触发）。
    return (
      <div
        className="fixed inset-0 z-[70] flex flex-col bg-background px-3 pb-[env(safe-area-inset-bottom)] pt-[max(0.5rem,env(safe-area-inset-top))]"
        style={kbOffset > 0 ? { height: `calc(100dvh - ${kbOffset}px)` } : undefined}
      >
        {chatSurface}
      </div>
    )
  }
  return chatSurface
}

/** 气泡里的引用块：默认折起两行（像豆包），点一下展开全文。 */
function QuoteBlock({ text, tone }: { text: string; tone: 'user' | 'assistant' }) {
  const [open, setOpen] = React.useState(false)
  const long = text.length > 48 || text.includes('\n')
  return (
    <div
      className={cn(
        'mb-1.5 w-full max-w-[260px] rounded-lg border-l-2 px-2 py-1 text-left',
        tone === 'user'
          ? 'border-white/60 bg-white/15 text-primary-foreground/90'
          : 'border-emerald-500/70 bg-muted text-muted-foreground',
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? '收起引用' : '展开引用'}
        className="flex w-full items-start gap-1"
      >
        <Quote className="mt-0.5 size-3 shrink-0 opacity-70" strokeWidth={2} />
        <span
          className={cn(
            'min-w-0 flex-1 whitespace-pre-wrap break-words text-[12px] leading-snug',
            !open && 'line-clamp-2',
          )}
        >
          {text}
        </span>
        {long && (
          <ChevronRight
            className={cn('mt-0.5 size-3 shrink-0 opacity-60 transition-transform', open && 'rotate-90')}
            strokeWidth={2}
          />
        )}
      </button>
    </div>
  )
}

function Dot({ delay }: { delay: string }) {
  return (
    <span
      className="size-1.5 animate-bounce rounded-full bg-muted-foreground/70"
      style={{ animationDelay: delay }}
    />
  )
}
