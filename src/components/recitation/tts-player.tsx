'use client'
import { safeFetch } from '@/lib/api'

import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  AlarmClock,
  AudioLines,
  AudioWaveform,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Download,
  FastForward,
  Gauge,
  Languages,
  List,
  ListChecks,
  Loader2,
  Merge,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Rewind,
  Search,
  Share2,
  Square,
  Star,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import type { SettingsData, VoiceProvider } from '@/lib/types'
import { TTS_VOICES } from '@/lib/types'
import { pickVoice, useBrowserVoices } from '@/components/recitation/voice-detect'
import { clampSpeed, SPEED_OPTIONS, saveVoicePref } from '@/lib/voice-prefs'
import { splitSentences } from '@/lib/sentences'
import { useLocalStorage } from '@/lib/use-local-storage'
import { getState, putState } from '@/lib/server-state'
import { getPlayback, hasMiniFab, reportProgress } from '@/lib/playback'
import { cn } from '@/lib/utils'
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { PhoneTapIll } from '@/components/recitation/illustrations'
import { BROWSER_CHUNK_MAX, splitSpeechText } from '@/lib/tts-chunk'

const CUSTOM_VOICE_KEY = 'tts-custom-voice'
/** 服务端持久化 key（/api/state）— 自定义音色真源。 */
const VOICE_STATE_KEY = 'ui:tts-custom-voice'

/** 播放模式：顺序播放 → 单曲循环 → 本书循环 */
type PlayMode = 'order' | 'repeat-one' | 'loop-all'

const PLAY_MODES: {
  value: PlayMode
  label: string
  icon: typeof Repeat
}[] = [
  { value: 'order', label: '顺序播放', icon: List },
  { value: 'repeat-one', label: '单曲循环', icon: Repeat1 },
  { value: 'loop-all', label: '本书循环', icon: Repeat },
]

/** 定时预设（分钟） */
const TIMER_PRESETS = [5, 10, 15, 20, 30, 45, 60]

/** 倍速选项（当前句用 playbackRate，后续句子按该倍速重新合成） */
const PLAY_SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0]

/** 每句音频缓存上限（超过后淘汰最早一句并释放 blob URL） */
const MAX_CACHE_ENTRIES = 40

// ---------------------------------------------------------------------------
// 发音设置：用户自定义「原文 → 读法」替换规则（如 地 → de），合成前应用，
// 让多音字/专名读得更准。按卡持久化于 AppState（tts:pron:<cardId>），
// 无 cardId 时回退全局 tts:pron:global。
// ---------------------------------------------------------------------------

export interface PronRule {
  /** 原文（将被替换的文本片段） */
  from: string
  /** 读法（替换后的文本，交给 TTS 发音） */
  to: string
}

/** 全局发音规则 key（无 cardId 时的回退存储）。 */
export const GLOBAL_PRON_KEY = 'tts:pron:global'

/** 发音规则存储 key：优先卡片级，其次全局。 */
export function pronStateKey(cardId?: string | null): string {
  return cardId ? `tts:pron:${cardId}` : GLOBAL_PRON_KEY
}

/** Defensively parse the persisted rules JSON array [{ from, to }]. */
export function parsePronRules(raw: unknown): PronRule[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    const out: PronRule[] = []
    for (const r of arr) {
      if (!r || typeof r !== 'object') continue
      const from = String((r as Partial<PronRule>).from ?? '')
      const to = String((r as Partial<PronRule>).to ?? '')
      if (from) out.push({ from, to })
    }
    return out
  } catch {
    return []
  }
}

/**
 * Apply ALL pronunciation rules to text BEFORE synthesis (every provider).
 * Longest `from` first so longer phrases win; every occurrence is replaced.
 */
export function applyPronRules(text: string, rules: PronRule[]): string {
  if (!text || rules.length === 0) return text
  let out = text
  for (const r of [...rules].sort((a, b) => b.from.length - a.from.length)) {
    if (r.from && r.from !== r.to) out = out.split(r.from).join(r.to)
  }
  return out
}

// Module-level cache of the global rules — speakOnce()/useQuickTts() apply them
// without prop drilling; the 发音设置 sheet refreshes the cache after saving.
let globalPronCache: PronRule[] = []
let globalPronReady = false
async function ensureGlobalPronRules(): Promise<PronRule[]> {
  if (globalPronReady) return globalPronCache
  globalPronReady = true
  try {
    const vals = await getState([GLOBAL_PRON_KEY])
    globalPronCache = parsePronRules(vals[GLOBAL_PRON_KEY])
  } catch {
    globalPronCache = []
  }
  return globalPronCache
}
function cacheGlobalPronRules(rules: PronRule[]): void {
  globalPronCache = rules
  globalPronReady = true
}

export interface TtsPlayerProps {
  text: string
  settings: SettingsData
  /** Feature context key for per-context voice defaults (VOICE_CONTEXTS). */
  context?: string
  /** Optional externally-driven 定时 minutes (non-null >0 starts the timer). */
  timerMinutes?: number | null
  /** Called when the timer reaches 0 (playback was stopped). */
  onTimerEnd?: () => void
  /** 卡片标题：用于「正在播放：xxx」胶囊与难块收藏的默认存储 key。 */
  cardTitle?: string
  /** 难块收藏持久化 key（建议传 card.id，缺省退回 cardTitle / 全局默认）。 */
  favoritesKey?: string
  /** 卡片 id：发音规则按卡存储（tts:pron:<cardId>），缺省用全局规则。 */
  cardId?: string
  /** 关闭播放器：停止播放并清理后回调父级卸载本组件。 */
  onClose?: () => void
  /** 受控收起态：true = 收起（迷你悬浮条/全局 MiniPlayerFab 接管，音频不中断）。
   * 与外部 Sheet 的 open 联动（page 传入），修复收起后白色残块。 */
  collapsed?: boolean
  /** 收起态变化回调（内置收起/展开按钮触发，同步外部 Sheet 开合）。 */
  onCollapsedChange?: (v: boolean) => void
  /** 片段播放文本：提供时替代 text 作为朗读内容（待播放列表片段模式）。 */
  fragmentText?: string
  /** 全部分段播完（顺序模式到达末尾）时触发（自动连播用）。 */
  onFinished?: () => void
}

/**
 * 浏览器 Web Speech 的分片：交给统一切片器（段落 → 句子 → 逗号），
 * 上限压到 BROWSER_CHUNK_MAX——内核超过 160 字左右会静默吞字。
 */
function splitSpeechChunks(text: string, maxLen = BROWSER_CHUNK_MAX): string[] {
  return splitSpeechText(text, maxLen)
}

function formatMMSS(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatSpeed(v: number): string {
  return v.toFixed(v === Math.floor(v) ? 1 : 2)
}

/**
 * 拼音注音占位组件 — 接入拼音数据源（如 pinyin-pro）后，
 * 在此按 text 渲染每句上方的拼音行；当前仅保留开关与展示位。
 */
function PinyinLine({ text }: { text: string }) {
  void text
  return null
}

/** 触发浏览器下载二进制 blob（TTS 导出：wav/mp3/zip）。 */
function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 8000)
}

/** 文件名安全化（导出用）。 */
function safeExportName(t: string, fallback = '朗读'): string {
  const s = (t || fallback).replace(/[\\/:*?"<>|\n\r\t]/g, '_').trim()
  return s.slice(0, 40) || fallback
}

/**
 * 句子卡片：左上 ☆ 收藏为难块、右上「纠错」、正文可点击播放；
 * 播放中的句子 primary 浅底高亮 + 右侧圆形播放/暂停小按钮。
 * 选择模式下左上显示勾选框（勾选要导出/分享的朗读块）。
 */
function SentenceCard({
  sentence,
  index,
  active,
  playing,
  favorite,
  pinyinOn,
  selectable,
  selected,
  onToggleSelect,
  cardRef,
  onPlay,
  onToggleFavorite,
  onReport,
}: {
  sentence: string
  index: number
  active: boolean
  playing: boolean
  favorite: boolean
  pinyinOn: boolean
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: () => void
  cardRef?: (el: HTMLDivElement | null) => void
  onPlay: () => void
  onToggleFavorite: () => void
  onReport: () => void
}) {
  return (
    <div
      ref={cardRef}
      role="listitem"
      tabIndex={0}
      aria-label={`第 ${index + 1} 句，点击播放`}
      onClick={onPlay}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onPlay()
        }
      }}
      className={cn(
        'relative cursor-pointer rounded-2xl border p-3 transition-colors',
        active
          ? 'border-primary/25 bg-primary/10'
          : selected
            ? 'border-primary/40 bg-primary/5'
            : 'border-border bg-card hover:border-primary/25',
      )}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1">
          {selectable && (
            <Checkbox
              checked={!!selected}
              aria-label={`勾选第 ${index + 1} 句`}
              onClick={(e) => e.stopPropagation()}
              onCheckedChange={() => onToggleSelect?.()}
              className="mr-0.5"
            />
          )}
          <button
            type="button"
            aria-label={favorite ? '取消难块标记' : '标记为难块'}
            aria-pressed={favorite}
            onClick={(e) => {
              e.stopPropagation()
              onToggleFavorite()
            }}
            className="-ml-1 flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
          >
            <Star
              className={cn(
                'size-4.5',
                favorite && 'fill-amber-400 text-amber-500',
              )}
            />
          </button>
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onReport()
          }}
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          纠错
        </button>
      </div>
      {pinyinOn && <PinyinLine text={sentence} />}
      <p
        className={cn(
          'text-[15px] leading-relaxed',
          active && 'pr-10 font-medium text-primary',
        )}
      >
        {sentence}
      </p>
      {active && (
        <button
          type="button"
          aria-label={playing ? '暂停' : '播放该句'}
          onClick={(e) => {
            e.stopPropagation()
            onPlay()
          }}
          className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-transform active:scale-95"
        >
          {playing ? (
            <Pause className="size-4 fill-current" />
          ) : (
            <Play className="size-4 translate-x-px fill-current" />
          )}
        </button>
      )}
    </div>
  )
}

/**
 * 音乐播放器形态的 AI 朗读：
 * 顶栏（收起 / 全文·难块分段切换 / 注音）+ 句子卡片列表 + 底部三行控制区
 * （定时/倍速/音色 · 上一句/进度/下一句 · 播放模式/快退/大圆播放/快进/目录），
 * 可收起为底部迷你悬浮条，音频不中断。
 */
export function TtsPlayer({
  text,
  settings,
  context = 'tts',
  timerMinutes = null,
  onTimerEnd,
  cardTitle,
  favoritesKey,
  cardId,
  onClose,
  collapsed: collapsedProp,
  onCollapsedChange,
  fragmentText,
  onFinished,
}: TtsPlayerProps) {
  // Voice defaults for this context, captured once on mount.
  const [seeded] = React.useState(() => settings.voicePrefs?.[context]?.tts)

  // ---- 引擎：provider / voice / speed ----
  // 默认优先 per-context seed；否则回退到全局 settings.ttsProvider。
  // 若全局为 browser（系统静音语音），改为优先 z-ai AI 音色（童童），
  // 避免新用户开箱即遇到无声 / 系统陌生语音。
  const [provider, setProvider] = React.useState<VoiceProvider>(
    () => seeded?.provider ?? (settings.ttsProvider === 'custom' ? 'custom' : 'zai'),
  )
  const [speed, setSpeed] = React.useState<number>(() =>
    clampSpeed(seeded?.speed ?? settings.ttsSpeed ?? 1),
  )
  const audioRef = React.useRef<HTMLAudioElement>(null)
  const audioUrlRef = React.useRef<string | null>(null)
  const [audioUrl, setAudioUrl] = React.useState<string | null>(null)
  const [audioPlaying, setAudioPlaying] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  /** 请求代际：跳句/停止后丢弃过期的合成结果 */
  const genRef = React.useRef(0)

  const [voice, setVoice] = React.useState<string>(() => {
    // 1) per-context seed 优先
    if (seeded?.provider === 'zai' && seeded.voice && TTS_VOICES.some((v) => v.value === seeded.voice)) {
      return seeded.voice
    }
    // 2) 全局 settings.ttsVoice（用户在「设置 → 默认全局配置」里指定；
    //    支持手动输入的内置列表之外的音色 id）
    if (settings.ttsProvider !== 'browser' && settings.ttsVoice) {
      return settings.ttsVoice
    }
    // 3) 默认童童 AI 音色
    return 'tongtong'
  })
  const [customVoice, setCustomVoice] = React.useState('')

  // ---- browser ----
  const [voiceURI, setVoiceURI] = React.useState<string>(
    () => (seeded?.provider === 'browser' ? seeded.voiceURI ?? '' : ''),
  )
  const { voices } = useBrowserVoices(provider === 'browser')
  const [speaking, setSpeaking] = React.useState(false)
  const speechGenRef = React.useRef(0)

  // Ref mirrors —— 供合成/跳句回调读取最新值（避免闭包陈旧 & 依赖抖动）。
  const providerRef = React.useRef(provider)
  const speedRef = React.useRef(speed)
  const voiceRef = React.useRef(voice)
  const customVoiceRef = React.useRef(customVoice)
  const voiceURIRef = React.useRef(voiceURI)
  const voicesRef = React.useRef(voices)

  // ---- 句子与播放 ----
  /** 实际朗读文本：片段播放（fragmentText）优先，否则整篇 text */
  const sourceText = fragmentText ?? text
  const sentences = React.useMemo(() => splitSentences(sourceText), [sourceText])
  const len = sentences.length
  const [sentenceIdx, setSentenceIdx] = React.useState(0)
  const sentenceIdxRef = React.useRef(0)
  /** 当前 <audio> 里加载的是第几句（-1 = 已播完/未加载，播放键需重新开始） */
  const loadedIdxRef = React.useRef(-1)
  /** 本会话是否已真正开始过播放（避免挂载瞬间的空闲上报扑灭云端 playing 态） */
  const hasPlayedRef = React.useRef(false)
  const [playMode, setPlayMode] = React.useState<PlayMode>('order')
  const playModeRef = React.useRef<PlayMode>('order')
  const itemRefs = React.useRef<Array<HTMLDivElement | null>>([])

  // ---- 每句音频缓存（key: provider|voice|speed|idx） ----
  const cacheRef = React.useRef<Map<string, string>>(new Map())

  // ---- 选择导出 / 分享 / 搜索（v2.10.0+） ----
  const [selMode, setSelMode] = React.useState(false)
  const [selSet, setSelSet] = React.useState<Set<number>>(new Set())
  const [ttsQuery, setTtsQuery] = React.useState('')
  const [ttsBusy, setTtsBusy] = React.useState(false)
  const filteredIdxs = React.useMemo(() => {
    const q = ttsQuery.trim()
    const all = sentences.map((_, i) => i)
    if (!q) return all
    return all.filter((i) => sentences[i].includes(q))
  }, [sentences, ttsQuery])

  const toggleSel = React.useCallback((i: number) => {
    setSelSet((prev) => {
      const n = new Set(prev)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })
  }, [])
  const selectAllVisible = React.useCallback(() => {
    setSelSet(new Set(filteredIdxs))
  }, [filteredIdxs])
  const clearSel = React.useCallback(() => setSelSet(new Set()), [])
  const exitSel = React.useCallback(() => {
    setSelMode(false)
    setSelSet(new Set())
    setTtsQuery('')
  }, [])

  /** 当前引擎参数（导出/分享用，读最新值）。 */
  const currentEngine = React.useCallback(() => {
    const p = providerRef.current
    return {
      provider: p,
      voice:
        p === 'custom'
          ? customVoiceRef.current.trim() || 'alloy'
          : voiceRef.current,
      speed: speedRef.current,
    }
  }, [])

  /** 导出/分享时是否合并成一条音频（用户选择，本地记住）。 */
  const [mergeAudio, setMergeAudio] = React.useState(false)
  React.useEffect(() => {
    try {
      setMergeAudio(window.localStorage.getItem('tts:merge-audio') === '1')
    } catch {
      /* 隐私模式忽略 */
    }
  }, [])
  const toggleMergeAudio = React.useCallback(() => {
    setMergeAudio((v) => {
      const next = !v
      try {
        window.localStorage.setItem('tts:merge-audio', next ? '1' : '0')
      } catch {
        /* 忽略 */
      }
      toast.info(next ? '导出/分享将合并为一个音频' : '导出/分享将按区块分开')
      return next
    })
  }, [])

  /** 导出的块序号：勾选了就导勾选的，否则全部（可勾选多个或所有）。 */
  const exportIdxs = React.useCallback((): number[] => {
    if (selMode && selSet.size > 0) return [...selSet].sort((a, b) => a - b)
    return sentences.map((_, i) => i)
  }, [selMode, selSet, sentences])

  /** 导出选中/全部朗读 → 单块直接下载音频，多块 ZIP 按区块分区。 */
  const exportSelected = React.useCallback(async () => {
    if (ttsBusy) return
    if (providerRef.current === 'browser') {
      toast.error('浏览器语音无法导出音频文件，请切换 z-ai 或第三方引擎')
      return
    }
    const idxs = exportIdxs()
    if (idxs.length === 0) {
      toast.warning('请先勾选要导出的朗读块')
      return
    }
    setTtsBusy(true)
    const tid = toast.loading(`正在导出 ${idxs.length} 块朗读…`)
    try {
      const eng = currentEngine()
      const res = await safeFetch('/api/tts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          books: [
            {
              cardId: cardId ?? '',
              cardTitle: cardTitle ?? '',
              blocks: idxs.map((i) => ({ index: i, text: sentences[i] })),
            },
          ],
          voice: eng.voice,
          speed: eng.speed,
          provider: eng.provider,
          merge: mergeAudio,
        }),
      })
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(e.error || '导出失败')
      }
      const blob = await res.blob()
      const ext = blob.type.includes('zip')
        ? 'zip'
        : blob.type.includes('mpeg')
          ? 'mp3'
          : 'wav'
      downloadBlob(
        `${safeExportName(cardTitle || '朗读')}-朗读.${ext}`,
        blob,
      )
      toast.success(
        idxs.length === 1
          ? '已导出该块朗读'
          : mergeAudio
            ? `已合并导出为 1 个音频（${idxs.length} 块）`
            : `已导出 ${idxs.length} 块朗读（ZIP 按区块分区）`,
        { id: tid },
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败', { id: tid })
    } finally {
      setTtsBusy(false)
    }
  }, [ttsBusy, exportIdxs, currentEngine, cardId, cardTitle, sentences, mergeAudio])

  /** 分享选中/全部朗读 → 生成 /s/<token> 公开链接（分享列表可管理）。 */
  const shareSelected = React.useCallback(async () => {
    if (ttsBusy) return
    if (providerRef.current === 'browser') {
      toast.error('浏览器语音无法分享，请切换 z-ai 或第三方引擎')
      return
    }
    const idxs = exportIdxs()
    if (idxs.length === 0) {
      toast.warning('请先勾选要分享的朗读块')
      return
    }
    setTtsBusy(true)
    const tid = toast.loading(`正在准备分享 ${idxs.length} 块朗读…`)
    try {
      const eng = currentEngine()
      const res = await safeFetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          kind: 'tts',
          cardId: cardId ?? '',
          cardTitle: cardTitle || '朗读',
          items: idxs.map((i) => ({
            text: sentences[i],
            title: `${i + 1}. ${sentences[i].slice(0, 26)}`,
          })),
          voice: eng.voice,
          speed: eng.speed,
          days: 0,
          merge: mergeAudio,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        share?: { token?: string }
        error?: string
      }
      if (!res.ok || !data.share?.token) throw new Error(data.error || '创建分享失败')
      const link = `${window.location.origin}/s/${data.share.token}`
      try {
        await navigator.clipboard.writeText(link)
        toast.success(
          `朗读分享链接已复制（${mergeAudio ? '已合并为一条音频' : `${idxs.length} 块`}，永久有效，可在分享管理中取消）`,
          { id: tid },
        )
      } catch {
        toast.info(`分享链接：${link}`, { id: tid })
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '分享失败', { id: tid })
    } finally {
      setTtsBusy(false)
    }
  }, [ttsBusy, exportIdxs, currentEngine, cardId, cardTitle, sentences])

  // ---- 难块收藏（按句子文本持久化，文本改动不丢收藏） ----
  const favStorageKey = `bb-tts-hardblocks:${favoritesKey ?? cardTitle ?? 'default'}`
  const [favTexts, setFavTexts] = useLocalStorage<string[]>(favStorageKey, [])
  const favSet = React.useMemo(() => new Set(favTexts), [favTexts])
  const hardSentences = React.useMemo(
    () =>
      sentences
        .map((s, i) => ({ sentence: s, index: i }))
        .filter(({ sentence }) => favSet.has(sentence)),
    [sentences, favSet],
  )

  // ---- 注音开关（占位：拼音数据源接入后生效） ----
  const [pinyinOn, setPinyinOn] = useLocalStorage('bb-tts-pinyin', false)

  // ---- 发音规则（多音字/专名读法替换）：合成前应用，规则变化即重合成 ----
  const pronKey = cardId ? `tts:pron:${cardId}` : GLOBAL_PRON_KEY
  const [pronRules, setPronRules] = React.useState<PronRule[]>([])
  const [pronVersion, setPronVersion] = React.useState(0)
  const pronRef = React.useRef<PronRule[]>([])
  pronRef.current = pronRules
  React.useEffect(() => {
    let alive = true
    void getState([pronKey]).then((vals) => {
      if (!alive) return
      const rules = parsePronRules(vals[pronKey])
      setPronRules(rules)
      setPronVersion((v) => v + 1)
    })
    return () => {
      alive = false
    }
  }, [pronKey])

  // ---- 发音设置 sheet ----
  const [pronOpen, setPronOpen] = React.useState(false)
  const [pronPrefill, setPronPrefill] = React.useState<PronRule | null>(null)
  const openPronSheet = React.useCallback((prefill: PronRule | null) => {
    setPronPrefill(prefill)
    setPronOpen(true)
  }, [])
  const commitPronRules = React.useCallback(
    (rules: PronRule[]) => {
      setPronRules(rules)
      pronRef.current = rules
      setPronVersion((v) => v + 1)
      void putState(pronKey, JSON.stringify(rules))
      if (!cardId) cacheGlobalPronRules(rules)
      toast.success('发音规则已保存，重新播放生效')
    },
    [pronKey, cardId],
  )

  // ---- 定时停止 timer ----
  const [timerTotal, setTimerTotal] = React.useState<number | null>(null)
  const [timerLeft, setTimerLeft] = React.useState<number | null>(null)
  const [customTimer, setCustomTimer] = React.useState('')
  const timerIvRef = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const timerLeftRef = React.useRef(0)
  const onTimerEndRef = React.useRef(onTimerEnd)
  React.useEffect(() => {
    onTimerEndRef.current = onTimerEnd
  }, [onTimerEnd])
  const onFinishedRef = React.useRef(onFinished)
  React.useEffect(() => {
    onFinishedRef.current = onFinished
  }, [onFinished])

  // ---- UI 状态 ----
  const [tab, setTab] = React.useState<'full' | 'hard'>('full')
  // 收起态：外部受控（page 传 collapsed 联动 Sheet 开合）优先，否则内部自管理。
  // 修复「收起后白色残块」：内置收起按钮必须通过 onCollapsedChange 同步外部
  // Sheet 的 open 状态，否则 Sheet 仍展开而内容只剩迷你条 → 空白面板。
  const [collapsedInternal, setCollapsedInternal] = React.useState(false)
  const collapsed = collapsedProp ?? collapsedInternal
  const setCollapsedState = (v: boolean) => {
    setCollapsedInternal(v)
    onCollapsedChange?.(v)
  }
  const [tocOpen, setTocOpen] = React.useState(false)
  const [mounted, setMounted] = React.useState(false)
  const [dragIdx, setDragIdx] = React.useState<number | null>(null)

  React.useEffect(() => {
    setMounted(true)
  }, [])

  // Restore persisted custom voice (SSR-safe); context pref wins.
  // 服务端为真源：先读本地镜像立即回显，再拉服务端覆盖；本地旧值自动迁移。
  React.useEffect(() => {
    let alive = true
    const stored = localStorage.getItem(CUSTOM_VOICE_KEY) || ''
    const next = seeded?.provider === 'custom' && seeded.voice ? seeded.voice : stored
    customVoiceRef.current = next
    setCustomVoice(next)
    void getState([VOICE_STATE_KEY]).then((vals) => {
      if (!alive) return
      const sv = vals[VOICE_STATE_KEY]
      if (typeof sv === 'string' && sv) {
        if (!(seeded?.provider === 'custom' && seeded.voice)) {
          customVoiceRef.current = sv
          setCustomVoice(sv)
        }
      } else if (stored) {
        void putState(VOICE_STATE_KEY, stored)
      }
    })
    return () => {
      alive = false
    }
  }, [seeded])

  React.useEffect(() => {
    voicesRef.current = voices
  }, [voices])

  // Reset pointer & per-text audio cache when the effective text changes.
  React.useEffect(() => {
    // 作废在途合成请求，避免旧文本的音频回填到新文本会话
    genRef.current += 1
    speechGenRef.current += 1
    window.speechSynthesis?.cancel()
    audioRef.current?.pause()
    setAudioPlaying(false)
    setSpeaking(false)
    setLoading(false)
    sentenceIdxRef.current = 0
    setSentenceIdx(0)
    loadedIdxRef.current = -1
    itemRefs.current = []
    for (const url of cacheRef.current.values()) URL.revokeObjectURL(url)
    cacheRef.current.clear()
  }, [sourceText])

  const clearTimerIv = React.useCallback(() => {
    if (timerIvRef.current) {
      clearInterval(timerIvRef.current)
      timerIvRef.current = null
    }
  }, [])

  // Stop every playback channel (audio element + browser speech).
  const stopAllPlayback = React.useCallback(() => {
    speechGenRef.current += 1
    window.speechSynthesis?.cancel()
    audioRef.current?.pause()
    setAudioPlaying(false)
    setSpeaking(false)
  }, [])

  const startTimer = React.useCallback(
    (minutes: number) => {
      clearTimerIv()
      const total = Math.max(1, Math.round(minutes * 60))
      timerLeftRef.current = total
      setTimerTotal(total)
      setTimerLeft(total)
      toast.success(`定时 ${minutes} 分钟后自动暂停`)
      timerIvRef.current = setInterval(() => {
        timerLeftRef.current -= 1
        setTimerLeft(timerLeftRef.current)
        if (timerLeftRef.current <= 0) {
          clearTimerIv()
          stopAllPlayback()
          setTimerTotal(null)
          setTimerLeft(null)
          toast.info('定时时间到，已自动暂停播放')
          onTimerEndRef.current?.()
        }
      }, 1000)
    },
    [clearTimerIv, stopAllPlayback],
  )

  const cancelTimer = React.useCallback(() => {
    clearTimerIv()
    setTimerTotal(null)
    setTimerLeft(null)
  }, [clearTimerIv])

  // External timer control (optional prop).
  const lastPropTimerRef = React.useRef<number | null | undefined>(undefined)
  React.useEffect(() => {
    if (timerMinutes === lastPropTimerRef.current) return
    lastPropTimerRef.current = timerMinutes
    if (typeof timerMinutes === 'number' && timerMinutes > 0) startTimer(timerMinutes)
  }, [timerMinutes, startTimer])

  // cardId 的最新值引用（卸载清理闭包里读取，避免陈旧）
  const cardIdRef = React.useRef(cardId)
  React.useEffect(() => {
    cardIdRef.current = cardId
  }, [cardId])

  // Cleanup timers / speech / audio blob URLs on unmount.
  React.useEffect(() => {
    return () => {
      clearTimerIv()
      genRef.current += 1
      speechGenRef.current += 1
      window.speechSynthesis?.cancel()
      for (const url of cacheRef.current.values()) URL.revokeObjectURL(url)
      cacheRef.current.clear()
      // 卸载时若本播放器就是全局会话且仍在播放 → 标记为暂停
      //（fab 显示暂停态，而不是「假播放中」；fab 的 X 停止路径会先 playbackStop，不经过这里）
      const st = getPlayback()
      const cid = cardIdRef.current
      if (st && cid && st.cardId === cid && st.playing) {
        reportProgress({ cardId: cid, playing: false })
      }
    }
  }, [clearTimerIv])

  // Keep audio playbackRate in sync with the speed chips (当前句即时生效).
  React.useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed
    }
  }, [speed, audioUrl])

  // Default to the first zh voice once the list arrives (pref voiceURI wins).
  React.useEffect(() => {
    if (provider !== 'browser') return
    if (voices.length === 0) return
    if (voiceURI && voices.some((v) => v.voiceURI === voiceURI)) return
    // 全局设置里手动指定 / 识别出的系统语音优先（voiceURI 或语音名都认）
    const globalVoice =
      pickVoice(voices, settings.ttsVoiceURI) ?? pickVoice(voices, settings.ttsVoiceLabel)
    if (globalVoice) {
      voiceURIRef.current = globalVoice.voiceURI
      setVoiceURI(globalVoice.voiceURI)
      return
    }
    const zh = voices.find((v) => v.lang.toLowerCase().startsWith('zh'))
    const next = (zh ?? voices[0]).voiceURI
    voiceURIRef.current = next
    setVoiceURI(next)
  }, [voices, provider, voiceURI])

  // Switch engine → stop current playback to avoid mixing two engines.
  React.useEffect(() => {
    speechGenRef.current += 1
    genRef.current += 1
    window.speechSynthesis?.cancel()
    audioRef.current?.pause()
    setSpeaking(false)
    setAudioPlaying(false)
  }, [provider])

  // Auto-play whenever a freshly synthesized sentence lands on the <audio>.
  React.useEffect(() => {
    const a = audioRef.current
    if (!a || !audioUrl) return
    a.playbackRate = speedRef.current
    a.play().catch(() => {
      /* autoplay blocked; user uses controls */
    })
  }, [audioUrl])

  const isPlaying = provider === 'browser' ? speaking : audioPlaying && !loading

  // 播放中随句子推进自动滚动到可视区。
  React.useEffect(() => {
    if (tab !== 'full') return
    if (!isPlaying && !loading) return
    itemRefs.current[sentenceIdx]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [sentenceIdx, isPlaying, loading, tab])

  const moveTo = (idx: number) => {
    sentenceIdxRef.current = idx
    setSentenceIdx(idx)
  }

  /** 顺序模式播完整本：onFinished 回调 + 'app:ttsEnded' 广播（MiniPlayerFab 自动连播）。 */
  const notifyFinished = () => {
    onFinishedRef.current?.()
    try {
      window.dispatchEvent(
        new CustomEvent('app:ttsEnded', {
          detail: { cardId: cardId ?? '', segIndex: sentenceIdxRef.current },
        }),
      )
    } catch {
      /* ignore */
    }
  }

  const cachePut = (key: string, url: string) => {
    const m = cacheRef.current
    if (m.has(key)) return
    m.set(key, url)
    while (m.size > MAX_CACHE_ENTRIES) {
      const oldest = m.keys().next().value
      if (oldest === undefined) break
      const oldUrl = m.get(oldest)
      m.delete(oldest)
      if (oldUrl && oldUrl !== audioUrlRef.current) URL.revokeObjectURL(oldUrl)
    }
  }

  /** 加载一句音频到 <audio>（同 URL 直接重播；新 URL 由 effect 自动播放）。 */
  const startAudio = (url: string) => {
    const a = audioRef.current
    setAudioUrl(url)
    if (!a) return
    if (audioUrlRef.current === url) {
      a.currentTime = 0
      a.playbackRate = speedRef.current
      a.play().catch(() => {
        /* ignore */
      })
    }
    audioUrlRef.current = url
  }

  // ---- browser synthesis：只朗读指定的一句（Web Speech API） ----
  const speakSentenceBrowser = (idx: number) => {
    const synth = window.speechSynthesis
    if (!synth) {
      toast.error('当前浏览器不支持语音合成，请使用 Chrome / Edge')
      return
    }
    const s = applyPronRules(sentences[idx] ?? '', pronRef.current)
    if (!s || !s.trim()) {
      toast.error('没有可朗读的内容')
      return
    }
    synth.cancel()
    const gen = ++speechGenRef.current
    const selected =
      voicesRef.current.find((v) => v.voiceURI === voiceURIRef.current) ?? null
    const chunks = splitSpeechChunks(s)
    chunks.forEach((chunk, ci) => {
      const u = new SpeechSynthesisUtterance(chunk)
      if (selected) {
        u.voice = selected
        u.lang = selected.lang
      } else {
        u.lang = 'zh-CN'
      }
      u.rate = speedRef.current
      u.pitch = 1
      if (ci === chunks.length - 1) {
        u.onend = () => {
          if (speechGenRef.current !== gen) return
          setSpeaking(false)
          // 按播放模式推进
          if (playModeRef.current === 'repeat-one') {
            speakSentenceBrowser(idx)
            return
          }
          if (idx >= len - 1) {
            if (playModeRef.current === 'loop-all') {
              moveTo(0)
              speakSentenceBrowser(0)
            } else {
              // 顺序模式播完整本 → 通知自动连播
              notifyFinished()
            }
            return
          }
          moveTo(idx + 1)
          speakSentenceBrowser(idx + 1)
        }
        u.onerror = () => {
          if (speechGenRef.current === gen) setSpeaking(false)
        }
      }
      synth.speak(u)
    })
    setSpeaking(true)
  }

  const stopBrowser = () => {
    speechGenRef.current += 1 // invalidate old onend handlers
    window.speechSynthesis?.cancel()
    setSpeaking(false)
  }

  // ---- 核心：从第 idx 句开始播放（缓存命中直接播，否则 /api/tts 合成） ----
  const playSentenceAt = (idx: number) => {
    const s = sentences[idx]
    if (!s || !s.trim()) {
      toast.error('没有可朗读的内容')
      return
    }
    moveTo(idx)
    hasPlayedRef.current = true
    if (providerRef.current === 'browser') {
      speakSentenceBrowser(idx)
      return
    }
    const gen = ++genRef.current
    audioRef.current?.pause()
    setAudioPlaying(false)
    const cacheKey = `${providerRef.current}|${providerRef.current === 'custom' ? customVoiceRef.current.trim() : voiceRef.current}|${speedRef.current.toFixed(2)}|p${pronVersion}|${idx}`
    const cached = cacheRef.current.get(cacheKey)
    if (cached) {
      loadedIdxRef.current = idx
      setLoading(false)
      startAudio(cached)
      return
    }
    setLoading(true)
    void (async () => {
      try {
        const res = await safeFetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: applyPronRules(s, pronRef.current),
            voice:
              providerRef.current === 'custom'
                ? customVoiceRef.current.trim() || undefined
                : voiceRef.current,
            speed: speedRef.current,
            provider: providerRef.current,
            // 服务端 TtsCache 归属：同书同内容命中缓存复用（省 token）
            cardId: cardId || undefined,
            cardTitle: cardTitle || undefined,
          }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(err.error || '生成语音失败')
        }
        const blob = await res.blob()
        if (genRef.current !== gen) return // 已被更新的播放请求取代
        const url = URL.createObjectURL(blob)
        cachePut(cacheKey, url)
        setLoading(false)
        loadedIdxRef.current = idx
        startAudio(url)
      } catch (err) {
        if (genRef.current === gen) {
          setLoading(false)
          toast.error(
            '语音生成失败：' + (err instanceof Error ? err.message : '未知错误'),
          )
        }
      }
    })()
  }

  // 一句播完 → 按播放模式推进（顺序/单曲循环/本书循环）。
  const handleEnded = () => {
    setAudioPlaying(false)
    if (playModeRef.current === 'repeat-one') {
      const a = audioRef.current
      if (a) {
        a.currentTime = 0
        a.playbackRate = speedRef.current
        a.play().catch(() => {
          /* ignore */
        })
      }
      return
    }
    const cur = sentenceIdxRef.current
    if (cur >= len - 1) {
      if (playModeRef.current === 'loop-all') {
        playSentenceAt(0)
      } else {
        loadedIdxRef.current = -1
        // 顺序模式播完整本 → 通知自动连播
        notifyFinished()
      }
      return
    }
    playSentenceAt(cur + 1)
  }

  // ---- 主按钮：播放 / 暂停 ----
  const handleMainToggle = () => {
    if (provider === 'browser') {
      if (speaking) stopBrowser()
      else playSentenceAt(sentenceIdx)
      return
    }
    if (isPlaying) {
      audioRef.current?.pause()
      return
    }
    if (audioUrl && loadedIdxRef.current === sentenceIdx) {
      // 暂停在当前句：续播
      audioRef.current?.play().catch(() => {
        /* ignore */
      })
      return
    }
    playSentenceAt(sentenceIdx)
  }

  // 卡片/小按钮点击：播放该句；若正在播这一句则暂停。
  const handleCardPlay = (i: number) => {
    if (i === sentenceIdx && isPlaying) {
      if (provider === 'browser') stopBrowser()
      else audioRef.current?.pause()
      return
    }
    playSentenceAt(i)
  }

  const handlePrevNext = (delta: number) => {
    const next = Math.min(len - 1, Math.max(0, sentenceIdx + delta))
    if (next === sentenceIdx) return
    if (isPlaying || loading) playSentenceAt(next)
    else moveTo(next)
  }

  // 快退/快进：总是立即播放（边界处重播当前句）。
  const handleRewind = () => playSentenceAt(Math.max(0, sentenceIdx - 1))
  const handleFastForward = () => playSentenceAt(Math.min(len - 1, sentenceIdx + 1))

  const handleSliderCommit = (v: number) => {
    const idx = Math.min(len - 1, Math.max(0, v))
    if (isPlaying || loading || speaking) playSentenceAt(idx)
    else moveTo(idx)
  }

  const cyclePlayMode = () => {
    const cur = PLAY_MODES.findIndex((m) => m.value === playModeRef.current)
    const next = PLAY_MODES[(cur + 1) % PLAY_MODES.length]
    playModeRef.current = next.value
    setPlayMode(next.value)
  }

  const handleSpeedChange = (s: number) => {
    speedRef.current = s
    setSpeed(s)
    // 当前句用 playbackRate 立即生效；后续句子按新倍速重新合成（缓存键含 speed）。
    if (audioRef.current) audioRef.current.playbackRate = s
  }

  const handleVoiceChange = (v: string) => {
    voiceRef.current = v
    setVoice(v)
    // 播放中换音色：用新音色重合成当前句并继续播放。
    if (providerRef.current === 'zai' && (audioPlaying || loading)) {
      playSentenceAt(sentenceIdxRef.current)
    }
  }

  const handleCustomVoiceChange = (v: string) => {
    customVoiceRef.current = v
    setCustomVoice(v)
    // 服务端真源 + 本地镜像（离线兑底）
    try {
      localStorage.setItem(CUSTOM_VOICE_KEY, v)
    } catch {}
    void putState(VOICE_STATE_KEY, v)
  }

  const handleVoiceURIChange = (v: string) => {
    voiceURIRef.current = v
    setVoiceURI(v)
  }

  const handleProviderChange = (v: VoiceProvider) => {
    providerRef.current = v
    setProvider(v)
    stopAllPlayback()
  }

  const handlePinyinToggle = (v: boolean) => {
    setPinyinOn(v)
    toast.info(v ? '已开启注音显示' : '已关闭注音显示')
  }

  const toggleFavorite = (s: string) => {
    setFavTexts((prev) =>
      prev.includes(s) ? prev.filter((t) => t !== s) : [...prev, s],
    )
  }

  // 纠错：打开发音设置，预填该句原文，让用户直接改读法。
  const handleReport = (sentence: string) => {
    openPronSheet({ from: sentence, to: '' })
  }

  const handleClose = () => {
    stopAllPlayback()
    cancelTimer()
    onClose?.()
  }

  // ---- 全局事件（MiniPlayerFab 迷你条控制） ----
  const onCloseRef = React.useRef(onClose)
  React.useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])
  const mainToggleRef = React.useRef(handleMainToggle)
  React.useEffect(() => {
    mainToggleRef.current = handleMainToggle
  })
  React.useEffect(() => {
    // fab 的 X：完全停止播放并关闭播放器（fab 侧已先 playbackStop 清全局会话）
    const onStop = () => {
      stopAllPlayback()
      cancelTimer()
      onCloseRef.current?.()
    }
    // fab 的 播放/暂停：仅当本播放器就是全局会话（或无全局会话）时响应
    const onToggle = () => {
      const st = getPlayback()
      if (st && cardId && st.cardId !== cardId) return
      mainToggleRef.current()
    }
    window.addEventListener('app:ttsStop', onStop)
    window.addEventListener('app:ttsToggle', onToggle)
    return () => {
      window.removeEventListener('app:ttsStop', onStop)
      window.removeEventListener('app:ttsToggle', onToggle)
    }
  }, [cardId, stopAllPlayback, cancelTimer])

  // ---- 全局播放状态中心：恢复/接管 + 进度上报 ----
  // 挂载或换内容时：若全局会话就是本书（fab 打开 / 自动连播换书 / 云端恢复），
  // 跳到上次 segIndex；会话 playing 时 400ms 后自动续播。
  React.useEffect(() => {
    const st = getPlayback()
    if (!st || !cardId || st.cardId !== cardId) return
    const target = Math.min(Math.max(st.segIndex, 0), Math.max(len - 1, 0))
    if (target > 0) moveTo(target)
    if (st.playing) {
      const t = setTimeout(() => {
        hasPlayedRef.current = true
        playSentenceAt(target)
      }, 400)
      return () => clearTimeout(t)
    }
  }, [cardId, sourceText])

  // 切段/播放/暂停/换速/换音色 → 上报全局 store（云端推送由 playback.ts 节流处理）
  React.useEffect(() => {
    if (!cardId) return
    // 挂载后尚未开始播放时不覆盖会话（避免把 fab 刚开启的 playing 态扑灭）
    if (!hasPlayedRef.current && !isPlaying && !loading) return
    reportProgress({
      cardId,
      cardTitle,
      content: sourceText,
      segIndex: sentenceIdx,
      segTotal: len,
      playing: isPlaying || loading,
      speed,
      voice: provider === 'browser' ? voiceURI : provider === 'custom' ? customVoice : voice,
    })
  }, [
    cardId,
    cardTitle,
    sourceText,
    sentenceIdx,
    len,
    isPlaying,
    loading,
    speed,
    voice,
    voiceURI,
    customVoice,
    provider,
  ])

  const voiceShortLabel =
    provider === 'zai'
      ? TTS_VOICES.find((v) => v.value === voice)?.label.split('·')[0]?.trim() ?? '童童'
      : provider === 'custom'
        ? customVoice.trim() || '自定义音色'
        : voices.find((v) => v.voiceURI === voiceURI)?.name ?? '系统语音'

  const speedLabel = formatSpeed(speed)
  const playing = isPlaying || loading
  const currentSentence = sentences[sentenceIdx] ?? '准备播放…'
  const nowPlayingLabel = `正在播放：${cardTitle ?? '全文'} · 第 ${Math.min(sentenceIdx + 1, Math.max(len, 1))}/${Math.max(len, 1)} 句`
  const ModeIcon = PLAY_MODES.find((m) => m.value === playMode)?.icon ?? List

  // ---- 迷你悬浮条（收起态；portal 到 body，播放不中断） ----
  // 全局 MiniPlayerFab 已挂载时由 fab 接管（避免双悬浮条），此处不再渲染。
  const miniBar =
    collapsed && mounted && !hasMiniFab() ? (
      createPortal(
        <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[70]">
          <style>{`@keyframes tts-marquee { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }`}</style>
          <div className="flex items-center gap-2 rounded-full border border-border bg-background/95 py-2 pl-2 pr-2 shadow-xl backdrop-blur">
            <button
              type="button"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={handleMainToggle}
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-full text-primary-foreground transition-transform active:scale-95',
                isPlaying ? 'bg-emerald-600' : 'bg-primary',
              )}
            >
              {loading ? (
                <Loader2 className="size-4.5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="size-5 fill-current" />
              ) : (
                <Play className="size-5 translate-x-px fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label="展开播放器"
              onClick={() => setCollapsedState(false)}
              className="min-w-0 flex-1 overflow-hidden text-left"
            >
              {currentSentence.length > 18 && isPlaying ? (
                <p className="w-max whitespace-nowrap text-xs font-medium [animation:tts-marquee_16s_linear_infinite]">
                  {currentSentence}
                  {'　　'}
                  {currentSentence}
                </p>
              ) : (
                <p className="truncate text-xs font-medium">{currentSentence}</p>
              )}
              <p className="truncate text-[10px] text-muted-foreground">
                {cardTitle ?? '全文朗读'} · 第 {sentenceIdx + 1}/{len} 句
              </p>
            </button>
            {/* 定时器倒计时胶囊（收起态也能看到剩余时间，点击取消定时） */}
            {timerLeft != null && (
              <button
                type="button"
                aria-label={`定时剩余 ${formatMMSS(timerLeft)}，点击取消`}
                onClick={cancelTimer}
                className="flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-1 text-[11px] font-semibold tabular-nums text-amber-600 transition-colors hover:bg-amber-500/25"
              >
                <AlarmClock className="size-3" />
                {formatMMSS(timerLeft)}
              </button>
            )}
            <button
              type="button"
              aria-label="展开播放器"
              onClick={() => setCollapsedState(false)}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
            >
              <ChevronUp className="size-5" />
            </button>
            {onClose && (
              <button
                type="button"
                aria-label="关闭播放器"
                onClick={handleClose}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        </div>,
        document.body,
      )
    ) : null

  return (
    <>
      {/* 播放引擎挂载点：<audio> 全程保持挂载，收起/展开不打断播放 */}
      <audio
        ref={audioRef}
        src={audioUrl ?? undefined}
        onPlay={() => setAudioPlaying(true)}
        onPause={() => setAudioPlaying(false)}
        onEnded={handleEnded}
        className="hidden"
        aria-hidden
        tabIndex={-1}
      />
      {miniBar}

      {!collapsed && (
        <div className="flex flex-col">
          {/* ---------- 顶栏：收起 / 全文·难块 / 注音 ---------- */}
          <div className="sticky top-0 z-20 flex items-center justify-between gap-1.5 bg-background py-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-9 shrink-0 rounded-full"
              aria-label="收起播放器"
              onClick={() => setCollapsedState(true)}
            >
              <ChevronDown className="size-5" strokeWidth={1.75} />
            </Button>

            <div
              className="flex items-center rounded-full bg-muted p-1"
              role="tablist"
              aria-label="播放内容切换"
            >
              {(
                [
                  { key: 'full' as const, label: '全文' },
                  { key: 'hard' as const, label: '难块' },
                ]
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    'flex items-center gap-1 rounded-full px-3.5 py-1.5 text-sm transition-all',
                    tab === t.key
                      ? 'bg-background font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.key === 'full' && playing && (
                    <AudioLines className="size-3.5 text-primary" />
                  )}
                  {t.label}
                </button>
              ))}
            </div>

            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  className={cn(
                    'h-9 shrink-0 rounded-full px-3 text-sm font-medium',
                    pinyinOn && 'text-primary',
                  )}
                  aria-label="拼音注音设置"
                >
                  注音
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                side="bottom"
                className="w-60 rounded-2xl p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="tts-pinyin-switch" className="text-sm font-medium">
                      拼音注音
                    </Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      在每句上方显示拼音行
                    </p>
                  </div>
                  <Switch
                    id="tts-pinyin-switch"
                    checked={pinyinOn}
                    onCheckedChange={handlePinyinToggle}
                  />
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {/* ---------- 选择 / 导出 / 分享（v2.10.0+） ---------- */}
          <div className="flex items-center gap-1 pb-1 pt-0.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={selMode ? '退出选择' : '选择朗读块'}
              aria-pressed={selMode}
              onClick={() => (selMode ? exitSel() : setSelMode(true))}
              className={cn('size-8 shrink-0 rounded-full', selMode && 'text-primary')}
            >
              <ListChecks className="size-4" strokeWidth={1.75} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="导出朗读（勾选的块或全部）"
              onClick={() => void exportSelected()}
              disabled={ttsBusy || len === 0}
              className="size-8 shrink-0 rounded-full"
            >
              <Download className="size-4" strokeWidth={1.75} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="分享朗读（勾选的块或全部）"
              onClick={() => void shareSelected()}
              disabled={ttsBusy || len === 0}
              className="size-8 shrink-0 rounded-full"
            >
              <Share2 className="size-4" strokeWidth={1.75} />
            </Button>
            <button
              type="button"
              aria-pressed={mergeAudio}
              title="导出/分享时把多个区块合并成一条音频"
              onClick={toggleMergeAudio}
              className={cn(
                'ml-1 flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors',
                mergeAudio
                  ? 'border-emerald-600/50 bg-emerald-500/10 text-emerald-700'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              <Merge className="size-3" strokeWidth={1.75} />
              合并
            </button>
            <span className="ml-auto text-[11px] leading-tight text-muted-foreground/80">
              {selMode
                ? `已勾选 ${selSet.size} 块 · 未勾选时导出/分享全部`
                : '导出/分享全部 · 点左侧图标勾选'}
            </span>
          </div>

          {/* 选择模式工具栏：搜索 + 全选/清空 */}
          {selMode && (
            <div className="mb-2 flex items-center gap-2 rounded-2xl border border-border bg-muted/40 p-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={ttsQuery}
                  onChange={(e) => setTtsQuery(e.target.value)}
                  placeholder="搜索朗读内容，勾选匹配的块…"
                  className="h-9 rounded-xl pl-9 text-sm"
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={selectAllVisible}
                className="h-9 rounded-xl px-3"
              >
                <CheckCheck className="mr-1 size-3.5" strokeWidth={1.75} />
                全选{ttsQuery.trim() ? `(${filteredIdxs.length})` : ''}
              </Button>
              <Button variant="ghost" size="sm" onClick={clearSel} className="h-9 rounded-xl px-3">
                清空
              </Button>
            </div>
          )}

          {/* ---------- 内容区 ---------- */}
          {len === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              暂无可朗读的内容
            </div>
          ) : tab === 'full' ? (
            <div className="flex flex-col gap-2 pb-2" role="list" aria-label="全文句子">
              {pinyinOn && (
                <p className="px-1 text-xs text-emerald-600">
                  注音显示已开启，拼音行将在数据源接入后展示
                </p>
              )}
              {(selMode ? filteredIdxs : sentences.map((_, i) => i)).map((i) => {
                const s = sentences[i]
                const active = i === sentenceIdx && playing
                return (
                  <SentenceCard
                    key={i}
                    sentence={s}
                    index={i}
                    active={active}
                    playing={active && isPlaying}
                    favorite={favSet.has(s)}
                    pinyinOn={pinyinOn}
                    selectable={selMode}
                    selected={selMode && selSet.has(i)}
                    onToggleSelect={() => toggleSel(i)}
                    cardRef={(el) => {
                      itemRefs.current[i] = el
                    }}
                    onPlay={() => handleCardPlay(i)}
                    onToggleFavorite={() => toggleFavorite(s)}
                    onReport={() => handleReport(s)}
                  />
                )
              })}
              {selMode && ttsQuery.trim() && filteredIdxs.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  没有匹配「{ttsQuery}」的朗读块
                </p>
              )}
            </div>
          ) : hardSentences.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-5 py-12 text-center">
              <PhoneTapIll className="size-32" />
              <p className="max-w-64 text-sm leading-relaxed text-muted-foreground">
                在全文中点击"☆"标记难点，收藏后会出现在这里
              </p>
              <Button
                variant="outline"
                className="h-10 rounded-full px-7"
                onClick={() => setTab('full')}
              >
                去全文标记
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2 pb-2" role="list" aria-label="难块句子">
              <p className="px-1 text-xs text-muted-foreground">
                共 {hardSentences.length} 句难块 · 点击播放
              </p>
              {hardSentences.map(({ sentence, index }) => {
                const active = index === sentenceIdx && playing
                return (
                  <SentenceCard
                    key={index}
                    sentence={sentence}
                    index={index}
                    active={active}
                    playing={active && isPlaying}
                    favorite
                    pinyinOn={pinyinOn}
                    onPlay={() => handleCardPlay(index)}
                    onToggleFavorite={() => toggleFavorite(sentence)}
                    onReport={() => handleReport(sentence)}
                  />
                )
              })}
            </div>
          )}

          {/* ---------- 播放器控制区（固定底部） ---------- */}
          <div className="sticky bottom-0 z-20 bg-background">
            {/* 正在播放胶囊 */}
            {playing && (
              <div className="flex justify-center pb-2">
                <div className="flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-4 py-1.5 shadow-sm">
                  <AudioLines className="size-3.5 shrink-0 animate-pulse text-primary" />
                  <span className="truncate text-xs">{nowPlayingLabel}</span>
                </div>
              </div>
            )}

            {/* 第一行：定时 / 倍速 / 音色 */}
            <div className="grid grid-cols-3">
              {/* 定时 */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <AlarmClock
                      className={cn('size-5', timerLeft != null && 'text-amber-500')}
                      strokeWidth={1.75}
                    />
                    <span
                      className={cn(
                        'text-xs tabular-nums',
                        timerLeft != null && 'font-medium text-amber-600',
                      )}
                    >
                      {timerLeft != null ? formatMMSS(timerLeft) : '定时'}
                    </span>
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" className="w-64 rounded-2xl p-4">
                  <p className="text-sm font-semibold">定时停止</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    倒计时结束后自动暂停播放
                  </p>
                  <div className="mt-3 grid grid-cols-4 gap-1.5">
                    {TIMER_PRESETS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => startTimer(m)}
                        className={cn(
                          'rounded-full border py-1.5 text-xs transition-colors',
                          timerTotal === m * 60
                            ? 'border-emerald-600 bg-emerald-600/10 font-medium text-emerald-600'
                            : 'border-border text-muted-foreground hover:border-emerald-600/40 hover:text-emerald-600',
                        )}
                      >
                        {m}分
                      </button>
                    ))}
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      max={600}
                      value={customTimer}
                      onChange={(e) => setCustomTimer(e.target.value)}
                      placeholder="自定义分钟"
                      aria-label="自定义定时时长（分钟）"
                      className="h-8 flex-1 text-xs"
                    />
                    <Button
                      size="sm"
                      className="h-8 rounded-full px-3 text-xs"
                      onClick={() => {
                        const v = Number.parseFloat(customTimer)
                        if (!Number.isFinite(v) || v <= 0) {
                          toast.error('请输入有效的分钟数')
                          return
                        }
                        startTimer(v)
                        setCustomTimer('')
                      }}
                    >
                      确定
                    </Button>
                  </div>
                  {timerTotal != null && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-1.5 w-full text-xs text-muted-foreground"
                      onClick={cancelTimer}
                    >
                      取消定时
                    </Button>
                  )}
                </PopoverContent>
              </Popover>

              {/* 倍速 */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Gauge className="size-5" strokeWidth={1.75} />
                    <span className="text-xs tabular-nums">{speedLabel}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="center" className="w-64 rounded-2xl p-4">
                  <p className="text-sm font-semibold">倍速</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    当前句立即生效，后续句子按新倍速合成
                  </p>
                  <div className="mt-3 grid grid-cols-4 gap-1.5">
                    {PLAY_SPEEDS.map((s) => {
                      const active = Math.abs(speed - s) < 0.001
                      return (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSpeedChange(s)}
                          className={cn(
                            'rounded-full border py-1.5 text-xs transition-colors',
                            active
                              ? 'border-emerald-600 bg-emerald-600 font-medium text-white'
                              : 'border-border text-muted-foreground hover:border-emerald-600/40 hover:text-emerald-600',
                          )}
                        >
                          {formatSpeed(s)}x
                        </button>
                      )
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              {/* 音色 */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <AudioWaveform className="size-5" strokeWidth={1.75} />
                    <span className="max-w-20 truncate text-xs">音色</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="end" className="w-72 rounded-2xl p-4">
                  <p className="text-sm font-semibold">音色</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    当前：{voiceShortLabel}
                  </p>
                  <div className="mt-3 flex flex-col gap-1.5">
                    <Label className="text-xs text-muted-foreground">朗读引擎</Label>
                    <Select
                      value={provider}
                      onValueChange={(v) => handleProviderChange(v as VoiceProvider)}
                    >
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="zai">AI云端（z-ai）</SelectItem>
                        <SelectItem value="custom">第三方 API</SelectItem>
                        <SelectItem value="browser">浏览器语音</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {provider === 'zai' && (
                    <div className="mt-3 grid grid-cols-2 gap-1.5">
                      {TTS_VOICES.map((v) => {
                        const active = voice === v.value
                        return (
                          <button
                            key={v.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleVoiceChange(v.value)}
                            className={cn(
                              'truncate rounded-full border px-2.5 py-1.5 text-xs transition-colors',
                              active
                                ? 'border-emerald-600 bg-emerald-600/10 font-medium text-emerald-600'
                                : 'border-border text-muted-foreground hover:border-emerald-600/40 hover:text-emerald-600',
                            )}
                          >
                            {v.label}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {provider === 'custom' && (
                    <div className="mt-3">
                      <Input
                        value={customVoice}
                        onChange={(e) => handleCustomVoiceChange(e.target.value)}
                        placeholder="音色名，如 alloy / nova / 清心"
                        className="h-9"
                      />
                    </div>
                  )}

                  {provider === 'browser' && (
                    <div className="mt-3">
                      {voices.length > 0 ? (
                        <Select value={voiceURI} onValueChange={handleVoiceURIChange}>
                          <SelectTrigger className="h-9 w-full">
                            <SelectValue placeholder="选择系统语音" />
                          </SelectTrigger>
                          <SelectContent>
                            {voices.map((v) => (
                              <SelectItem key={v.voiceURI} value={v.voiceURI}>
                                {v.name} ({v.lang})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <div className="text-xs text-muted-foreground">
                          正在加载系统语音列表…
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => openPronSheet(null)}
                    className="mt-3 flex w-full items-center justify-between rounded-xl border border-border px-3 py-2 text-left text-sm transition-colors hover:bg-accent"
                  >
                    <span className="flex items-center gap-2">
                      <Languages className="size-4 text-muted-foreground" />
                      发音设置
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {pronRules.length > 0 ? `${pronRules.length} 条规则` : '多音字读法'}
                    </span>
                  </button>
                </PopoverContent>
              </Popover>
            </div>

            {/* 第二行：上一句 / 句子进度 / 下一句 */}
            <div className="flex items-center gap-2 py-2.5">
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 rounded-full px-3.5 text-xs font-medium"
                aria-label="上一句"
                onClick={() => handlePrevNext(-1)}
              >
                上一句
              </Button>
              <Slider
                value={[Math.min(dragIdx ?? sentenceIdx, Math.max(len - 1, 0))]}
                min={0}
                max={Math.max(len - 1, 0)}
                step={1}
                disabled={len <= 1}
                aria-label="句子进度"
                onValueChange={([v]) => setDragIdx(v)}
                onValueCommit={([v]) => {
                  setDragIdx(null)
                  handleSliderCommit(v)
                }}
              />
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 rounded-full px-3.5 text-xs font-medium"
                aria-label="下一句"
                onClick={() => handlePrevNext(1)}
              >
                下一句
              </Button>
            </div>

            {/* 第三行：播放模式 / 快退 / 大圆播放 / 快进 / 目录 */}
            <div className="flex items-center justify-between pb-2.5">
              <button
                type="button"
                aria-label={`播放模式：${PLAY_MODES.find((m) => m.value === playMode)?.label}`}
                onClick={cyclePlayMode}
                className="flex w-14 flex-col items-center gap-0.5 rounded-xl py-1 text-muted-foreground transition-colors hover:text-foreground"
              >
                <ModeIcon
                  className={cn('size-5', playMode !== 'order' && 'text-primary')}
                  strokeWidth={1.75}
                />
                <span className="text-[10px] leading-none">
                  {PLAY_MODES.find((m) => m.value === playMode)?.label}
                </span>
              </button>

              <button
                type="button"
                aria-label="快退一句"
                onClick={handleRewind}
                disabled={len === 0}
                className="flex size-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted disabled:opacity-40"
              >
                <Rewind className="size-6 fill-current" strokeWidth={1} />
              </button>

              <button
                type="button"
                aria-label={isPlaying ? '暂停' : '播放'}
                onClick={handleMainToggle}
                disabled={loading || len === 0}
                className="flex size-20 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95 disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="size-8 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="size-9 fill-current" />
                ) : (
                  <Play className="size-9 translate-x-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                aria-label="快进一句"
                onClick={handleFastForward}
                disabled={len === 0}
                className="flex size-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted disabled:opacity-40"
              >
                <FastForward className="size-6 fill-current" strokeWidth={1} />
              </button>

              <button
                type="button"
                aria-label="句子目录"
                onClick={() => setTocOpen(true)}
                disabled={len === 0}
                className="flex w-14 flex-col items-center gap-0.5 rounded-xl py-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              >
                <List className="size-5" strokeWidth={1.75} />
                <span className="text-[10px] leading-none">目录</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 句子目录 ---------- */}
      <Sheet open={tocOpen} onOpenChange={setTocOpen}>
        <SheetContent
          side="bottom"
          className="mx-auto flex h-[60vh] max-w-2xl flex-col rounded-t-3xl px-0 pb-4"
        >
          <SheetHeader className="px-5 pt-1">
            <SheetTitle className="text-base font-bold">句子目录</SheetTitle>
            <p className="text-xs text-muted-foreground">
              共 {len} 句 · 点击跳到该句播放
            </p>
          </SheetHeader>
          <div className="mt-2 flex-1 overflow-y-auto px-3 pb-2">
            {sentences.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setTocOpen(false)
                  playSentenceAt(i)
                }}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm leading-relaxed transition-colors',
                  i === sentenceIdx
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-foreground/90 hover:bg-muted',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 shrink-0 text-xs tabular-nums',
                    i === sentenceIdx ? 'text-primary' : 'text-muted-foreground',
                  )}
                >
                  {i + 1}
                </span>
                <span className="line-clamp-2">{s}</span>
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      {/* 发音设置：多音字/专名读法替换规则 */}
      <PronSheet
        open={pronOpen}
        rules={pronRules}
        prefill={pronPrefill}
        onOpenChange={(v) => {
          setPronOpen(v)
          if (!v) setPronPrefill(null)
        }}
        onCommit={commitPronRules}
      />
    </>
  )
}

/**
 * 发音设置 Sheet：维护「原文 → 读法」替换规则列表。
 * 保存后立即生效（合成前替换，所有引擎），并按卡/全局持久化。
 */
function PronSheet({
  open,
  rules,
  prefill,
  onOpenChange,
  onCommit,
}: {
  open: boolean
  rules: PronRule[]
  prefill: PronRule | null
  onOpenChange: (v: boolean) => void
  onCommit: (rules: PronRule[]) => void
}) {
  const [draft, setDraft] = React.useState<PronRule[]>([])

  React.useEffect(() => {
    if (!open) return
    const next = [...rules.map((r) => ({ ...r }))]
    if (prefill && !next.some((r) => r.from === prefill.from)) next.push({ ...prefill })
    setDraft(next)
  }, [open, rules, prefill])

  const save = () => {
    const cleaned = draft
      .map((r) => ({ from: r.from.trim(), to: r.to.trim() }))
      .filter((r) => r.from)
    const seen = new Set<string>()
    const deduped = cleaned.filter((r) => {
      if (seen.has(r.from)) return false
      seen.add(r.from)
      return true
    })
    onCommit(deduped)
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="flex max-h-[82vh] flex-col rounded-t-3xl p-0">
        <SheetHeader className="shrink-0 border-b border-border px-5 pb-3 pt-4">
          <SheetTitle className="flex items-center gap-2 text-base">
            <Languages className="size-4.5" strokeWidth={1.75} />
            发音设置
          </SheetTitle>
          <p className="text-xs leading-relaxed text-muted-foreground">
            让某些字词按指定读法朗读，如多音字「地 → de」、专名替换。对所有朗读引擎生效。
          </p>
        </SheetHeader>
        <div className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
          {draft.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              还没有发音规则，点击下方按钮添加
            </p>
          )}
          {draft.map((r, i) => (
            <div
              key={i}
              className="flex items-center gap-2 rounded-2xl border border-border bg-card p-2"
            >
              <Input
                value={r.from}
                onChange={(e) =>
                  setDraft((prev) =>
                    prev.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)),
                  )
                }
                placeholder="原文，如：地"
                aria-label="原文"
                className="h-9 flex-1 text-sm"
              />
              <span className="shrink-0 text-xs text-muted-foreground">读作</span>
              <Input
                value={r.to}
                onChange={(e) =>
                  setDraft((prev) =>
                    prev.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)),
                  )
                }
                placeholder="读法，如：de"
                aria-label="读法"
                className="h-9 flex-1 text-sm"
              />
              <button
                type="button"
                aria-label={`删除第 ${i + 1} 条规则`}
                onClick={() => setDraft((prev) => prev.filter((_, j) => j !== i))}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setDraft((prev) => [...prev, { from: '', to: '' }])}
            className="flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            <Plus className="size-4" /> 添加规则
          </button>
        </div>
        <div className="shrink-0 border-t border-border px-5 py-3">
          <Button className="h-11 w-full rounded-full" onClick={save}>
            保存规则
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// Shared quick-TTS hook + compact voice/speed picker for tool panels
// (耳返背书 / 摹写 / 轮盘抽背), so every surface that reads aloud supports
// per-context voice + speed with a 设为默认 shortcut.
// ---------------------------------------------------------------------------

export interface QuickTtsPref {
  provider: VoiceProvider
  voice: string
  /** 手动音色的显示名（内置列表之外的 id 用） */
  label?: string
  speed: number
  voiceURI?: string
}

function seedQuickPref(context: string, settings: SettingsData | null): QuickTtsPref {
  const p = settings?.voicePrefs?.[context]?.tts
  // 引擎：per-context seed > 全局 ttsProvider；browser（系统静音）回退到 z-ai
  const provider =
    p?.provider ??
    (settings?.ttsProvider === 'custom'
      ? 'custom'
      : settings?.ttsProvider === 'browser'
        ? 'zai'
        : settings?.ttsProvider ?? 'zai')
  const globalVoice =
    settings && settings.ttsProvider !== 'browser' && settings.ttsVoice
      ? settings.ttsVoice
      : ''
  const voice =
    provider === 'zai'
      ? p?.voice && (TTS_VOICES.some((v) => v.value === p.voice) || p.label)
        ? p.voice
        : globalVoice || 'tongtong'
      : provider === 'custom'
        ? p?.voice || globalVoice || ''
        : ''
  return {
    provider,
    voice,
    label: p?.label ?? (provider === 'custom' ? settings?.ttsVoiceLabel ?? '' : ''),
    speed: clampSpeed(p?.speed ?? settings?.ttsSpeed ?? 1),
    voiceURI:
      provider === 'browser' ? p?.voiceURI ?? settings?.ttsVoiceURI ?? '' : undefined,
  }
}

interface QuickSpeakState {
  pref: QuickTtsPref
  /** Update the pref (marks it dirty so async settings don't overwrite it). */
  setPref: (p: QuickTtsPref) => void
  /** Speak the given text with the current pref (all providers). */
  speak: (text: string) => void
  /** Stop any ongoing playback. */
  stop: () => void
  speaking: boolean
}

/**
 * Lightweight TTS playback hook for tool panels: resolves provider/voice/speed
 * from settings.voicePrefs[context]?.tts (falling back to the global TTS
 * provider) and plays via /api/tts or the Web Speech API.
 */
export function useQuickTts(context: string, settings: SettingsData | null): QuickSpeakState {
  const [pref, setPrefState] = React.useState<QuickTtsPref>(() =>
    seedQuickPref(context, settings),
  )
  const dirtyRef = React.useRef(false)
  const [speaking, setSpeaking] = React.useState(false)
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const urlRef = React.useRef<string | null>(null)
  const genRef = React.useRef(0)

  const setPref = React.useCallback((p: QuickTtsPref) => {
    dirtyRef.current = true
    setPrefState(p)
  }, [])

  // Re-seed once settings arrive (async) unless the user already changed controls.
  React.useEffect(() => {
    if (!settings || dirtyRef.current) return
    setPrefState(seedQuickPref(context, settings))
  }, [settings, context])

  const { voices: browserVoices } = useBrowserVoices(pref.provider === 'browser')

  // 发音规则：懒加载全局规则，speak 前应用。
  React.useEffect(() => {
    void ensureGlobalPronRules()
  }, [])

  const stop = React.useCallback(() => {
    genRef.current += 1
    window.speechSynthesis?.cancel()
    if (audioRef.current) audioRef.current.pause()
    setSpeaking(false)
  }, [])

  const speak = React.useCallback(
    (raw: string) => {
      const t0 = raw.trim()
      if (!t0) {
        toast.error('没有可朗读的内容')
        return
      }
      const t = globalPronReady ? applyPronRules(t0, globalPronCache) : t0
      if (pref.provider === 'browser') {
        const synth = window.speechSynthesis
        if (!synth) {
          toast.error('当前浏览器不支持语音合成，请使用 Chrome / Edge')
          return
        }
        synth.cancel()
        const gen = ++genRef.current
        const selected =
          browserVoices.find((v) => v.voiceURI === pref.voiceURI) ?? null
        const chunks = splitSpeechChunks(t)
        chunks.forEach((chunk, i) => {
          const u = new SpeechSynthesisUtterance(chunk)
          if (selected) {
            u.voice = selected
            u.lang = selected.lang
          } else {
            u.lang = 'zh-CN'
          }
          u.rate = pref.speed
          if (i === chunks.length - 1) {
            u.onend = () => {
              if (genRef.current === gen) setSpeaking(false)
            }
            u.onerror = () => {
              if (genRef.current === gen) setSpeaking(false)
            }
          }
          synth.speak(u)
        })
        setSpeaking(true)
        return
      }
      // server providers (zai / custom)
      genRef.current += 1
      const gen = genRef.current
      if (audioRef.current) audioRef.current.pause()
      setSpeaking(true)
      void (async () => {
        const tid = toast.loading('正在生成语音…')
        try {
          const res = await safeFetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: t,
              voice:
                pref.provider === 'custom'
                  ? pref.voice.trim() || undefined
                  : pref.voice,
              speed: pref.speed,
              provider: pref.provider,
            }),
          })
          if (!res.ok) {
            const err = await res.json().catch(() => ({}))
            throw new Error(err.error || '生成语音失败')
          }
          const blob = await res.blob()
          if (genRef.current !== gen) {
            // stopped / superseded while generating — drop the result
            toast.dismiss(tid)
            return
          }
          if (urlRef.current) URL.revokeObjectURL(urlRef.current)
          const url = URL.createObjectURL(blob)
          urlRef.current = url
          const audio = new Audio(url)
          audio.playbackRate = pref.speed
          audio.onended = () => setSpeaking(false)
          audioRef.current = audio
          toast.success('开始朗读', { id: tid })
          try {
            await audio.play()
          } catch {
            /* autoplay blocked */
          }
        } catch (err) {
          if (genRef.current === gen) {
            toast.error(
              '朗读失败：' + (err instanceof Error ? err.message : '未知错误'),
              { id: tid },
            )
          } else {
            toast.dismiss(tid)
          }
          setSpeaking(false)
        }
      })()
    },
    [pref, browserVoices],
  )

  // Cleanup on unmount.
  React.useEffect(() => {
    return () => {
      genRef.current += 1
      window.speechSynthesis?.cancel()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  return { pref, setPref, speak, stop, speaking }
}

interface VoiceSpeedBarProps {
  /** Feature context used when saving the default (VOICE_CONTEXTS key). */
  context: string
  /** Current controlled pref. */
  pref: QuickTtsPref
  onChange: (p: QuickTtsPref) => void
  /** Render the picker content inline (no popover trigger). */
  inline?: boolean
  /** Called after the pref was successfully saved as the context default. */
  onSaved?: (p: QuickTtsPref) => void
  /** Label for the save-default button (defaults to 设为默认). */
  saveLabel?: string
  className?: string
}

/** Compact 音色+倍速 pill (popover picker) for panels that read aloud. */
export function VoiceSpeedBar({
  context,
  pref,
  onChange,
  inline = false,
  onSaved,
  saveLabel = '设为默认',
  className,
}: VoiceSpeedBarProps) {
  const [open, setOpen] = React.useState(false)
  const { voices } = useBrowserVoices(pref.provider === 'browser' || open)
  const [saving, setSaving] = React.useState(false)

  const voiceShortLabel =
    pref.provider === 'zai'
      ? (TTS_VOICES.find((v) => v.value === pref.voice)?.label.split('·')[0]?.trim() ??
        pref.label?.trim() ??
        pref.voice.trim() ??
        'AI音色')
      : pref.provider === 'custom'
        ? pref.label?.trim() || pref.voice.trim() || '自定义音色'
        : voices.find((v) => v.voiceURI === pref.voiceURI)?.name ??
          pref.label?.trim() ??
          '系统语音'

  const handleSaveDefault = async () => {
    setSaving(true)
    const ok = await saveVoicePref(context, {
      tts: {
        provider: pref.provider,
        voice: pref.provider === 'browser' ? '' : pref.voice.trim(),
        ...(pref.provider === 'browser' ? {} : { label: pref.label?.trim() || undefined }),
        speed: pref.speed,
        ...(pref.provider === 'browser' ? { voiceURI: pref.voiceURI } : {}),
      },
    })
    setSaving(false)
    if (ok) {
      onSaved?.(pref)
      if (!inline) setOpen(false)
    }
  }

  const content = (
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground">引擎</Label>
        <Select
          value={pref.provider}
          onValueChange={(v) => onChange({ ...pref, provider: v as VoiceProvider })}
        >
          <SelectTrigger className="h-9 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="zai">AI云端（z-ai）</SelectItem>
            <SelectItem value="custom">第三方 API</SelectItem>
            <SelectItem value="browser">浏览器语音</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {pref.provider === 'zai' && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">音色</Label>
          <Select value={pref.voice} onValueChange={(v) => onChange({ ...pref, voice: v })}>
            <SelectTrigger className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TTS_VOICES.map((v) => (
                <SelectItem key={v.value} value={v.value}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {pref.provider === 'custom' && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">音色 ID</Label>
          <Input
            value={pref.voice}
            onChange={(e) => onChange({ ...pref, voice: e.target.value })}
            placeholder="音色名，如 alloy / nova"
            className="h-9"
          />
          <Input
            value={pref.label ?? ''}
            onChange={(e) => onChange({ ...pref, label: e.target.value })}
            placeholder="显示名称（可选），如 小晓"
            className="h-8"
          />
        </div>
      )}

      {pref.provider === 'browser' && (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">系统语音</Label>
          {voices.length > 0 ? (
            <Select
              value={pref.voiceURI ?? ''}
              onValueChange={(v) => onChange({ ...pref, voiceURI: v })}
            >
              <SelectTrigger className="h-9 w-full">
                <SelectValue placeholder="选择系统语音" />
              </SelectTrigger>
              <SelectContent>
                {voices.map((v) => (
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
        <Label className="text-xs text-muted-foreground">倍速</Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="倍速选择">
          {SPEED_OPTIONS.map((s) => {
            const active = Math.abs(pref.speed - s) < 0.001
            return (
              <button
                key={s}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ ...pref, speed: s })}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs transition-colors',
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {s}x
              </button>
            )
          })}
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        onClick={() => void handleSaveDefault()}
        disabled={saving}
        className="h-8 w-full rounded-full text-xs"
      >
        {saving && <Loader2 className="size-3.5 animate-spin" />}
        {saveLabel}
      </Button>
    </div>
  )

  if (inline) return content

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-7 shrink-0 rounded-full px-2.5 text-xs text-muted-foreground"
          aria-label="音色与倍速设置"
        >
          <Volume2 className="size-3.5" />
          <span className="max-w-[8rem] truncate">{voiceShortLabel}</span>
          <span className="tabular-nums">{pref.speed}x</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 rounded-2xl p-4" side="top" align="end">
        {content}
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------------------
// speakOnce: one-shot TTS with the DEFAULT configured provider for a context.
// Used by the reader's selection popup (朗读) and other one-off speak spots so
// they follow the user's voice prefs instead of always using the browser API.
// ---------------------------------------------------------------------------
let speakOnceAudio: HTMLAudioElement | null = null
let speakOnceUrl: string | null = null
let speakOnceGen = 0

export function stopSpeakOnce(): void {
  speakOnceGen += 1
  try {
    window.speechSynthesis?.cancel()
  } catch {
    /* ignore */
  }
  if (speakOnceAudio) {
    speakOnceAudio.pause()
    speakOnceAudio = null
  }
  if (speakOnceUrl) {
    URL.revokeObjectURL(speakOnceUrl)
    speakOnceUrl = null
  }
}

export function speakOnce(
  text: string,
  opts: {
    context: string
    settings: SettingsData | null
    onEnd?: () => void
  },
): void {
  const raw = (text || '').trim()
  if (!raw) {
    toast.error('没有可朗读的内容')
    return
  }
  stopSpeakOnce()
  const gen = ++speakOnceGen
  const pref = seedQuickPref(opts.context, opts.settings)
  void ensureGlobalPronRules().then((rules) => {
    if (gen !== speakOnceGen) return
    const t = applyPronRules(raw, rules)
    if (pref.provider === 'browser') {
      const synth = window.speechSynthesis
      if (!synth) {
        toast.error('当前浏览器不支持语音合成，请使用 Chrome / Edge')
        return
      }
      synth.cancel()
      const chunks = splitSpeechChunks(t)
      chunks.forEach((chunk, i) => {
        const u = new SpeechSynthesisUtterance(chunk)
        u.lang = 'zh-CN'
        u.rate = pref.speed
        if (i === chunks.length - 1) {
          u.onend = () => {
            if (gen === speakOnceGen) opts.onEnd?.()
          }
        }
        synth.speak(u)
      })
      return
    }
    void (async () => {
      try {
        const res = await safeFetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: t,
            voice: pref.provider === 'custom' ? pref.voice.trim() || undefined : pref.voice,
            speed: pref.speed,
            provider: pref.provider,
          }),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(err.error || '生成语音失败')
        }
        if (gen !== speakOnceGen) return
        const blob = await res.blob()
        speakOnceUrl = URL.createObjectURL(blob)
        const audio = new Audio(speakOnceUrl)
        audio.playbackRate = pref.speed
        audio.onended = () => {
          if (gen === speakOnceGen) opts.onEnd?.()
        }
        speakOnceAudio = audio
        void audio.play()
      } catch (err) {
        if (gen === speakOnceGen) {
          toast.error('朗读失败：' + (err instanceof Error ? err.message : '未知错误'))
        }
      }
    })()
  })
}

// ---------------------------------------------------------------------------
// SelectionReadPlayer — 选区朗读临时播放器。
// reader-view 选择菜单「朗读」通过 window 事件 'sb-read-selection' 分发
// { text }，这里逐句朗读选中文本，并以 'sb-read-selection-progress' 回报
// { index, total, text, done, cancelled }；主播放器未打开/已收起时也能响应。
// 播放中右下角显示悬浮停止按钮，取消即消失。
// ---------------------------------------------------------------------------

interface SbReadProgressPayload {
  index: number
  total: number
  text: string
  done: boolean
  cancelled?: boolean
}

function emitReadProgress(p: SbReadProgressPayload): void {
  try {
    window.dispatchEvent(
      new CustomEvent<SbReadProgressPayload>('sb-read-selection-progress', { detail: p }),
    )
  } catch {
    /* ignore */
  }
}

export function SelectionReadPlayer({
  settings,
  context = 'reader',
}: {
  settings: SettingsData
  context?: string
}) {
  const [mounted, setMounted] = React.useState(false)
  const [active, setActive] = React.useState(false)
  const [progress, setProgress] = React.useState<{ index: number; total: number } | null>(null)
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const urlRef = React.useRef<string | null>(null)
  const genRef = React.useRef(0)
  const { voices } = useBrowserVoices(active)
  const voicesRef = React.useRef(voices)
  React.useEffect(() => {
    voicesRef.current = voices
  }, [voices])

  React.useEffect(() => {
    setMounted(true)
    return () => {
      genRef.current += 1
      try {
        window.speechSynthesis?.cancel()
      } catch {
        /* ignore */
      }
      if (audioRef.current) audioRef.current.pause()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  const stop = React.useCallback((cancelled: boolean) => {
    genRef.current += 1
    try {
      window.speechSynthesis?.cancel()
    } catch {
      /* ignore */
    }
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
    }
    setActive(false)
    setProgress(null)
    emitReadProgress({ index: 0, total: 0, text: '', done: true, cancelled })
  }, [])

  /** 朗读一句（按用户默认引擎）；自然播完 resolve(true)，被打断/失败 resolve(false)。 */
  const speakOne = React.useCallback(
    (raw: string, gen: number): Promise<boolean> => {
      const pref = seedQuickPref(context, settings)
      return new Promise<boolean>((resolve) => {
        if (pref.provider === 'browser') {
          const synth = window.speechSynthesis
          if (!synth) {
            toast.error('当前浏览器不支持语音合成，请使用 Chrome / Edge')
            resolve(false)
            return
          }
          synth.cancel()
          const chunks = splitSpeechChunks(raw)
          if (chunks.length === 0) {
            resolve(true)
            return
          }
          let done = 0
          chunks.forEach((chunk, ci) => {
            const u = new SpeechSynthesisUtterance(chunk)
            const selected =
              voicesRef.current.find((v) => v.voiceURI === pref.voiceURI) ?? null
            if (selected) {
              u.voice = selected
              u.lang = selected.lang
            } else {
              u.lang = 'zh-CN'
            }
            u.rate = pref.speed
            if (ci === chunks.length - 1) {
              const finish = () => {
                if (genRef.current !== gen) {
                  resolve(false)
                  return
                }
                done += 1
                if (done >= chunks.length) resolve(true)
              }
              u.onend = finish
              u.onerror = finish
            }
            synth.speak(u)
          })
          return
        }
        void (async () => {
          try {
            const res = await safeFetch('/api/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: raw,
                voice:
                  pref.provider === 'custom' ? pref.voice.trim() || undefined : pref.voice,
                speed: pref.speed,
                provider: pref.provider,
              }),
            })
            if (!res.ok) throw new Error('生成语音失败')
            if (genRef.current !== gen) {
              resolve(false)
              return
            }
            const blob = await res.blob()
            if (genRef.current !== gen) {
              resolve(false)
              return
            }
            if (urlRef.current) URL.revokeObjectURL(urlRef.current)
            const url = URL.createObjectURL(blob)
            urlRef.current = url
            const audio = new Audio(url)
            audio.playbackRate = pref.speed
            audio.onended = () => resolve(genRef.current === gen)
            audio.onerror = () => resolve(false)
            audioRef.current = audio
            try {
              await audio.play()
            } catch {
              /* autoplay blocked — 停止本次朗读 */
              resolve(false)
            }
          } catch {
            toast.error('选区朗读失败，已停止')
            resolve(false)
          }
        })()
      })
    },
    [context, settings],
  )

  React.useEffect(() => {
    const onRead = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail
      const text = (detail?.text ?? '').trim()
      if (!text) return
      void (async () => {
        // 取消上一次
        genRef.current += 1
        const gen = genRef.current
        try {
          window.speechSynthesis?.cancel()
        } catch {
          /* ignore */
        }
        if (audioRef.current) audioRef.current.pause()
        const sentences = splitSentences(text)
        if (sentences.length === 0) return
        const rules = await ensureGlobalPronRules()
        if (genRef.current !== gen) return
        setActive(true)
        for (let i = 0; i < sentences.length; i++) {
          if (genRef.current !== gen) return
          setProgress({ index: i, total: sentences.length })
          emitReadProgress({
            index: i,
            total: sentences.length,
            text: sentences[i],
            done: false,
          })
          const s = applyPronRules(sentences[i], rules)
          const ok = await speakOne(s, gen)
          if (!ok) return
        }
        if (genRef.current !== gen) return
        setActive(false)
        setProgress(null)
        emitReadProgress({ index: sentences.length, total: sentences.length, text: '', done: true })
      })()
    }
    window.addEventListener('sb-read-selection', onRead)
    return () => window.removeEventListener('sb-read-selection', onRead)
  }, [speakOne])

  if (!mounted || !active) return null

  return createPortal(
    <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-[65] flex items-center gap-2 rounded-full border border-border bg-background/95 py-1.5 pl-3.5 pr-1.5 shadow-xl backdrop-blur">
      <span className="text-xs tabular-nums text-muted-foreground">
        选区朗读{progress ? ` ${progress.index + 1}/${progress.total}` : ''}
      </span>
      <button
        type="button"
        aria-label="停止选区朗读"
        onClick={() => stop(true)}
        className="flex size-9 items-center justify-center rounded-full bg-destructive/10 text-destructive transition-transform active:scale-95"
      >
        <Square className="size-3.5 fill-current" />
      </button>
    </div>,
    document.body,
  )
}
