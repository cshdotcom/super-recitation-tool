'use client'
import { safeFetch } from '@/lib/api'

import * as React from 'react'
import JSZip from 'jszip'
import {
  AudioLines,
  Brain,
  CalendarClock,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Gauge,
  Globe,
  KeyRound,
  Loader2,
  Mic,
  Palette,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react'
import { toast } from 'sonner'

import { pickVoice, useBrowserVoices } from '@/components/recitation/voice-detect'
import { VoicePresets } from '@/components/recitation/voice-presets'

import type {
  CardData,
  SettingsData,
  ToolToggles,
  VoicePref,
  VoiceProvider,
} from '@/lib/types'
import { TTS_VOICES, VOICE_CONTEXTS } from '@/lib/types'
import { cn } from '@/lib/utils'
import { clampSpeed, saveVoicePref, SPEED_OPTIONS } from '@/lib/voice-prefs'
import { BottomSheet } from '@/components/recitation/bottom-sheet'
import { ThemePicker } from '@/components/recitation/more-sheet'
import { VoiceSpeedBar, type QuickTtsPref } from '@/components/recitation/tts-player'
import { AlgorithmConfigDialog } from '@/components/recitation/algorithm-config-dialog'
import { TtsCacheManager } from '@/components/recitation/tts-cache-manager'
import { ModelProbe } from '@/components/recitation/model-probe'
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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

interface SettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: SettingsData | null
  cards: CardData[]
  onChangeSettings: (patch: Partial<SettingsData>) => void
  onOpenPlans?: () => void
  onClearAll: () => Promise<void> | void
}

const QUICK_TOGGLES: { key: keyof ToolToggles; label: string; desc: string }[] = [
  { key: 'aiChunk', label: 'AI快速分块', desc: 'AI 将正文智能分段记忆' },
  { key: 'aiCloze', label: 'AI快速挖空', desc: 'AI 智能分析关键点挖空' },
  { key: 'doodle', label: '涂鸦', desc: '在正文上自由绘制笔迹' },
  { key: 'brush', label: '挖空刷', desc: '快速滑选词语挖空' },
  { key: 'manualCloze', label: '手动挖空', desc: '双击文本快捷挖空' },
  { key: 'ruleCloze', label: '规则挖空', desc: '按照一定规则批量挖空' },
  { key: 'reviewMode', label: '复习模式', desc: '背完后用「熟悉/模糊/忘记」评估掌握程度' },
]

const TOOL_TOGGLES: { key: keyof ToolToggles; label: string; desc: string }[] = [
  { key: 'tts', label: '朗读文本', desc: 'TTS 朗读全文' },
  { key: 'quiz', label: 'AI出题', desc: '生成填空 / 选择 / 简答题' },
  { key: 'supervise', label: 'AI督背', desc: 'AI 老师引导背诵' },
  { key: 'asr', label: '录音背书', desc: '录音识别并打分' },
  { key: 'mindmap', label: '思维导图', desc: 'AI 梳理知识结构' },
  { key: 'ask', label: 'AI问问', desc: '自由提问课文内容' },
  { key: 'earback', label: '耳返背书', desc: '逐句朗读 + 跟读对比' },
  { key: 'copywrite', label: '摹写', desc: '默写并逐字检查' },
  { key: 'wheel', label: '轮盘抽背', desc: '随机抽句背诵' },
]

// ---------- 各功能默认音色 ----------

const VOICE_CTX_LABELS: Record<string, string> = {
  reader: 'AI朗读',
  tts: '朗读文本',
  asr: '背诵识别',
  supervise: 'AI督背',
  quiz: '出题',
  ask: 'AI问问',
  earback: '磨耳朵',
  copywrite: '默写',
}

function seedTtsDraft(pref?: VoicePref): QuickTtsPref {
  const p = pref?.tts
  const provider = p?.provider ?? 'zai'
  return {
    provider,
    voice:
      provider === 'zai'
        ? p?.voice && TTS_VOICES.some((v) => v.value === p.voice)
          ? p.voice
          : 'tongtong'
        : p?.voice ?? '',
    speed: clampSpeed(p?.speed ?? 1),
    voiceURI: p?.voiceURI ?? '',
  }
}

function seedAsrDraft(pref?: VoicePref): { provider: VoiceProvider; lang: string } {
  return {
    provider: pref?.asr?.provider ?? 'zai',
    lang: pref?.asr?.lang ?? 'zh-CN',
  }
}

function prefSummary(pref?: VoicePref): string {
  if (!pref?.tts && !pref?.asr) return '未设置 · 跟随全局'
  if (pref.asr) {
    const p = pref.asr
    const engine =
      p.provider === 'browser' ? '浏览器' : p.provider === 'custom' ? '第三方' : 'AI云端'
    const lang =
      p.lang === 'en-US'
        ? ' · English'
        : p.lang === 'auto'
          ? ' · 中英混合'
          : p.lang && p.lang !== 'zh-CN'
            ? ` · ${p.lang}`
            : ''
    return `${engine}${lang}`
  }
  const p = pref.tts
  if (!p) return '未设置 · 跟随全局'
  const voice =
    p.provider === 'zai'
      ? TTS_VOICES.find((v) => v.value === p.voice)?.label.split('·')[0]?.trim() ??
        p.voice
      : p.provider === 'custom'
        ? p.voice || '第三方音色'
        : '浏览器语音'
  return `${voice} · ${p.speed}x`
}

/** One expandable row in 「各功能默认音色」. */
function VoiceDefaultRow({
  ctx,
  label,
  saved,
  onSaved,
}: {
  ctx: string
  label: string
  saved?: VoicePref
  onSaved: (ctx: string, pref: VoicePref) => void
}) {
  const isAsr = ctx === 'asr'
  const [open, setOpen] = React.useState(false)
  const [ttsDraft, setTtsDraft] = React.useState<QuickTtsPref>(() => seedTtsDraft(saved))
  const [asrDraft, setAsrDraft] = React.useState(() => seedAsrDraft(saved))
  const [asrSaving, setAsrSaving] = React.useState(false)

  // Re-seed drafts from the saved pref each time the row expands.
  React.useEffect(() => {
    if (!open) return
    setTtsDraft(seedTtsDraft(saved))
    setAsrDraft(seedAsrDraft(saved))
  }, [open, saved])

  const handleAsrSave = async () => {
    setAsrSaving(true)
    const ok = await saveVoicePref(ctx, {
      asr: {
        provider: asrDraft.provider,
        ...(asrDraft.provider === 'browser' ? { lang: asrDraft.lang } : {}),
      },
    })
    setAsrSaving(false)
    if (ok) {
      onSaved(ctx, {
        asr: {
          provider: asrDraft.provider,
          ...(asrDraft.provider === 'browser' ? { lang: asrDraft.lang } : {}),
        },
      })
    }
  }

  const handleTtsSaved = (p: QuickTtsPref) => {
    onSaved(ctx, {
      tts: {
        provider: p.provider,
        voice: p.provider === 'browser' ? '' : p.voice.trim(),
        speed: p.speed,
        ...(p.provider === 'browser' ? { voiceURI: p.voiceURI } : {}),
      },
    })
  }

  return (
    <div className="border-b border-border/60 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/50"
      >
        <div className="min-w-0">
          <p className="text-sm font-bold">{label}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {prefSummary(saved)}
          </p>
        </div>
        <ChevronRight
          className={cn(
            'size-4 shrink-0 text-muted-foreground/60 transition-transform',
            open && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
      </button>
      {open && (
        <div className="px-4 pb-4">
          {isAsr ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Label className="shrink-0 text-xs text-muted-foreground">引擎</Label>
                <Select
                  value={asrDraft.provider}
                  onValueChange={(v) =>
                    setAsrDraft((d) => ({ ...d, provider: v as VoiceProvider }))
                  }
                >
                  <SelectTrigger className="h-8 flex-1 rounded-lg text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="zai">AI云端（z-ai）</SelectItem>
                    <SelectItem value="browser">浏览器内置</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {asrDraft.provider === 'browser' && (
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-xs text-muted-foreground">语言</Label>
                  <Select
                    value={asrDraft.lang}
                    onValueChange={(v) => setAsrDraft((d) => ({ ...d, lang: v }))}
                  >
                    <SelectTrigger className="h-8 flex-1 rounded-lg text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="zh-CN">中文普通话</SelectItem>
                      <SelectItem value="en-US">English (US)</SelectItem>
                      <SelectItem value="auto">中英混合（自动）</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={asrSaving}
                onClick={() => void handleAsrSave()}
                className="h-8 w-full rounded-full text-xs"
              >
                {asrSaving && <Loader2 className="size-3.5 animate-spin" />}
                保存为默认
              </Button>
            </div>
          ) : (
            <VoiceSpeedBar
              inline
              context={ctx}
              pref={ttsDraft}
              onChange={setTtsDraft}
              onSaved={handleTtsSaved}
              saveLabel="保存为默认"
            />
          )}
        </div>
      )}
    </div>
  )
}

// Reusable radio row for the voice provider pickers.
function VoiceProviderOptions({
  prefix,
  value,
  onChange,
  includeBrowser,
}: {
  prefix: string
  value: VoiceProvider
  onChange: (v: VoiceProvider) => void
  includeBrowser: boolean
}) {
  const options: { value: VoiceProvider; label: string }[] = [
    { value: 'zai', label: 'z-ai SDK（内置默认）' },
    { value: 'custom', label: '第三方 OpenAI 兼容 API' },
    ...(includeBrowser
      ? ([{ value: 'browser', label: '浏览器 Web Speech（免费，用系统语音）' }] as const)
      : []),
  ]
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(v as VoiceProvider)}
      className="gap-2.5"
    >
      {options.map((opt) => (
        <div key={opt.value} className="flex items-center gap-2.5">
          <RadioGroupItem value={opt.value} id={`${prefix}-${opt.value}`} />
          <Label
            htmlFor={`${prefix}-${opt.value}`}
            className="cursor-pointer text-sm font-medium"
          >
            {opt.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  )
}

function ToggleRow({
  label,
  desc,
  checked,
  onCheckedChange,
}: {
  label: string
  desc: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 transition-colors',
        checked && 'border-emerald-600/30',
      )}
    >
      <div className="min-w-0">
        <p className="text-sm font-bold">{label}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{desc}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={`开关：${label}`}
        className="data-[state=checked]:bg-emerald-600"
      />
    </div>
  )
}

// ---------- AI 对话配置（服务端持久化，多端同步） ----------

interface AIChatConfigState {
  aiSystemPrompt: string
  aiRules: string
  aiSelfThinking: boolean
  /** null = 跟随服务端默认。 */
  aiTemperature: number | null
  /** null = 跟随服务端默认。 */
  aiMaxTokens: number | null
}

/** 「AI 对话配置」卡片：系统提示词 / 自定义规则 / 自我思考 / 温度 / 最大回复长度。 */
function AIChatConfigCard({ open }: { open: boolean }) {
  const [draft, setDraft] = React.useState<AIChatConfigState>({
    aiSystemPrompt: '',
    aiRules: '',
    aiSelfThinking: false,
    aiTemperature: null,
    aiMaxTokens: null,
  })
  const [loaded, setLoaded] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  // 打开设置时拉取服务端配置（lenient 读取：字段未就绪时按默认处理）
  React.useEffect(() => {
    if (!open || loaded) return
    let alive = true
    void (async () => {
      try {
        const res = await safeFetch('/api/settings')
        if (!res.ok) return
        const data = (await res.json()) as Record<string, unknown>
        if (!alive) return
        setDraft({
          aiSystemPrompt: typeof data.aiSystemPrompt === 'string' ? data.aiSystemPrompt : '',
          aiRules: typeof data.aiRules === 'string' ? data.aiRules : '',
          aiSelfThinking: data.aiSelfThinking === true,
          aiTemperature:
            typeof data.aiTemperature === 'number' && Number.isFinite(data.aiTemperature)
              ? data.aiTemperature
              : null,
          aiMaxTokens:
            typeof data.aiMaxTokens === 'number' && Number.isFinite(data.aiMaxTokens)
              ? data.aiMaxTokens
              : null,
        })
      } catch {
        /* 读取失败保持默认 */
      } finally {
        if (alive) setLoaded(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, loaded])

  const handleSave = async () => {
    setSaving(true)
    try {
      const res = await safeFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiSystemPrompt: draft.aiSystemPrompt,
          aiRules: draft.aiRules,
          aiSelfThinking: draft.aiSelfThinking,
          aiTemperature: draft.aiTemperature,
          aiMaxTokens: draft.aiMaxTokens,
        }),
      })
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(e.error || '保存失败')
      }
      toast.success('AI 对话配置已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-4">
      <div className="flex items-center gap-2 text-sm font-bold">
        <Sparkles className="size-4 text-muted-foreground" strokeWidth={1.75} />
        AI 对话配置
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground/70">云端同步，所有设备生效</p>

      <div className="mt-3 space-y-3">
        {/* 系统提示词 */}
        <div className="space-y-1.5">
          <Label htmlFor="ai-system-prompt" className="text-xs text-muted-foreground">
            系统提示词
          </Label>
          <Textarea
            id="ai-system-prompt"
            value={draft.aiSystemPrompt}
            onChange={(e) => setDraft((d) => ({ ...d, aiSystemPrompt: e.target.value }))}
            placeholder="定义 AI 的角色与风格，置于内置提示词之前（如：你是一位温柔的语文老师…）"
            className="min-h-20 rounded-xl text-sm"
          />
        </div>

        {/* 自定义规则 */}
        <div className="space-y-1.5">
          <Label htmlFor="ai-rules" className="text-xs text-muted-foreground">
            自定义规则
          </Label>
          <Textarea
            id="ai-rules"
            value={draft.aiRules}
            onChange={(e) => setDraft((d) => ({ ...d, aiRules: e.target.value }))}
            placeholder="追加到系统提示词末尾的规则（如：回答控制在100字内；多用比喻讲解）"
            className="min-h-20 rounded-xl text-sm"
          />
        </div>

        {/* 自我思考 */}
        <ToggleRow
          label="自我思考"
          desc="AI 回复前先在「💭 思考过程」中简要思考（追问弹层可按次覆盖）"
          checked={draft.aiSelfThinking}
          onCheckedChange={(v) => setDraft((d) => ({ ...d, aiSelfThinking: v }))}
        />

        {/* 温度 */}
        <div className="space-y-1.5 rounded-xl border border-border/70 bg-muted/30 px-3 py-3">
          <div className="flex items-center justify-between">
            <Label className="text-xs text-muted-foreground">温度（随机性）</Label>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium tabular-nums">
                {draft.aiTemperature === null ? '默认' : draft.aiTemperature.toFixed(1)}
              </span>
              {draft.aiTemperature !== null && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 rounded-full px-2 text-[11px]"
                  onClick={() => setDraft((d) => ({ ...d, aiTemperature: null }))}
                >
                  恢复默认
                </Button>
              )}
            </div>
          </div>
          <Slider
            value={[draft.aiTemperature ?? 0.7]}
            min={0}
            max={2}
            step={0.1}
            aria-label="温度"
            onValueChange={(vals) =>
              setDraft((d) => ({
                ...d,
                aiTemperature: Math.round(Math.min(2, Math.max(0, vals[0] ?? 0)) * 10) / 10,
              }))
            }
          />
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>0 严谨</span>
            <span>2 活跃</span>
          </div>
        </div>

        {/* 最大回复长度 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="ai-max-tokens" className="text-xs text-muted-foreground">
              最大回复长度（tokens）
            </Label>
            {draft.aiMaxTokens !== null && (
              <Button
                variant="outline"
                size="sm"
                className="h-6 rounded-full px-2 text-[11px]"
                onClick={() => setDraft((d) => ({ ...d, aiMaxTokens: null }))}
              >
                恢复默认
              </Button>
            )}
          </div>
          <Input
            id="ai-max-tokens"
            type="number"
            inputMode="numeric"
            min={64}
            max={32768}
            value={draft.aiMaxTokens ?? ''}
            placeholder="默认（不限制）"
            onChange={(e) => {
              const v = e.target.value.trim()
              if (v === '') {
                setDraft((d) => ({ ...d, aiMaxTokens: null }))
                return
              }
              const n = Math.round(Number(v))
              setDraft((d) => ({
                ...d,
                aiMaxTokens: Number.isFinite(n) ? Math.min(32768, Math.max(64, n)) : null,
              }))
            }}
            className="h-10 rounded-xl"
          />
        </div>

        <Button
          onClick={() => void handleSave()}
          disabled={saving}
          className="h-10 w-full rounded-full bg-primary font-semibold"
        >
          {saving && <Loader2 className="size-4 animate-spin" />}
          保存 AI 对话配置
        </Button>
      </div>
    </div>
  )
}

export function SettingsSheet({
  open,
  onOpenChange,
  settings,
  cards,
  onChangeSettings,
  onClearAll,
  onOpenPlans,
}: SettingsSheetProps) {
  // 复习算法配置面板（全局默认）
  const [algOpen, setAlgOpen] = React.useState(false)
  // AI model draft (saved via 保存 button)
  const [aiDraft, setAiDraft] = React.useState({
    aiProvider: 'zai' as 'zai' | 'custom',
    aiBaseURL: '',
    aiApiKey: '',
    aiModel: '',
  })
  // TTS / ASR voice drafts (saved via 保存语音设置 button)
  const [voiceDraft, setVoiceDraft] = React.useState({
    ttsProvider: 'zai' as VoiceProvider,
    ttsBaseURL: '',
    ttsApiKey: '',
    ttsModel: '',
    // 默认全局配置：z-ai 音色名（tongtong/chuichui/…）或 custom 音色 id；空 = 童童。
    ttsVoice: '',
    // 手动输入音色时的显示名（内置列表里没有的音色用）
    ttsVoiceLabel: '',
    // 系统语音（browser 引擎）的 voiceURI；空 = 自动挑第一个中文语音
    ttsVoiceURI: '',
    // 默认全局倍速 0.5-3
    ttsSpeed: 1,
    // 单次合成请求最大字数（长文自动切片上限）
    ttsChunkMax: 900,
    asrProvider: 'zai' as VoiceProvider,
    asrBaseURL: '',
    asrApiKey: '',
    asrModel: '',
  })
  const [saving, setSaving] = React.useState(false)
  const [savingVoice, setSavingVoice] = React.useState(false)
  /** 手动输入音色 id/名称（内置列表里没有的音色） */
  const [voiceManual, setVoiceManual] = React.useState(false)
  const browserVoices = useBrowserVoices(voiceDraft.ttsProvider === 'browser')
  const [exporting, setExporting] = React.useState(false)
  const [importing, setImporting] = React.useState(false)
  const importInputRef = React.useRef<HTMLInputElement>(null)
  // Locally-saved per-context voice defaults (refreshes the summaries right
  // away; the server PATCH happens inside saveVoicePref).
  const [savedVoicePrefs, setSavedVoicePrefs] = React.useState<Record<string, VoicePref>>({})

  React.useEffect(() => {
    if (open && settings) {
      setAiDraft({
        aiProvider: settings.aiProvider,
        aiBaseURL: settings.aiBaseURL,
        aiApiKey: settings.aiApiKey,
        aiModel: settings.aiModel,
      })
      setVoiceDraft({
        ttsProvider: settings.ttsProvider,
        ttsBaseURL: settings.ttsBaseURL,
        ttsApiKey: settings.ttsApiKey,
        ttsModel: settings.ttsModel,
        ttsVoice: settings.ttsVoice ?? '',
        ttsVoiceLabel: settings.ttsVoiceLabel ?? '',
        ttsVoiceURI: settings.ttsVoiceURI ?? '',
        ttsSpeed: clampSpeed(settings.ttsSpeed ?? 1),
        ttsChunkMax: settings.ttsChunkMax ?? 900,
        asrProvider: settings.asrProvider,
        asrBaseURL: settings.asrBaseURL,
        asrApiKey: settings.asrApiKey,
        asrModel: settings.asrModel,
      })
      setVoiceManual(
        !!settings.ttsVoice && !TTS_VOICES.some((v) => v.value === settings.ttsVoice),
      )
    }
  }, [open, settings])

  const totalChars = cards.reduce((sum, c) => sum + c.content.length, 0)

  const toggleTool = (key: keyof ToolToggles, v: boolean) => {
    if (!settings) return
    onChangeSettings({ tools: { ...settings.tools, [key]: v } })
  }

  const handleSaveAi = async () => {
    setSaving(true)
    try {
      onChangeSettings({ ...aiDraft })
      toast.success('AI 模型设置已保存')
    } finally {
      setSaving(false)
    }
  }

  /** 试听当前（已保存的）引擎配置：系统语音本地播，云端引擎走 /api/tts。 */
  const handlePreviewVoice = async () => {
    const sample = '你好，这是当前朗读音色的试听。'
    try {
      if (voiceDraft.ttsProvider === 'browser') {
        const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
        if (!synth) {
          toast.error('当前浏览器不支持系统语音')
          return
        }
        const u = new SpeechSynthesisUtterance(sample)
        const v = pickVoice(browserVoices.voices, voiceDraft.ttsVoiceURI)
        if (v) {
          u.voice = v
          u.lang = v.lang
        }
        u.rate = voiceDraft.ttsSpeed
        synth.cancel()
        synth.speak(u)
        if (!v && browserVoices.status !== 'ready') {
          toast.info('没匹配到指定语音，已用系统默认语音试听')
        }
        return
      }
      const res = await safeFetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: sample,
          voice: voiceDraft.ttsVoice.trim() || undefined,
          speed: voiceDraft.ttsSpeed,
          provider: voiceDraft.ttsProvider,
        }),
      })
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(e.error ?? `HTTP ${res.status}`)
      }
      const blob = await res.blob()
      const audio = new Audio(URL.createObjectURL(blob))
      await audio.play()
    } catch (err) {
      toast.error('试听失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  const handleSaveVoice = async () => {
    setSavingVoice(true)
    try {
      onChangeSettings({ ...voiceDraft })
      toast.success('语音与识别设置已保存')
    } finally {
      setSavingVoice(false)
    }
  }

  // 导出全部数据为 zip 压缩包（cards / projects / settings / quiz / chat /
  // review / focus / plans / shares / recite-log）。所有数据通过现有 GET
  // 接口客户端拉取后打包，不新建后端路由。
  const handleExportAll = React.useCallback(async () => {
    if (exporting) return
    setExporting(true)
    const tid = toast.loading('正在收集数据…')
    try {
      const safeJson = async (res: Response) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return (await res.json()) as unknown
      }

      // 并行拉取所有「无依赖」数据源
      const [cardsRes, projectsRes, settingsRes, quizFavRes, quizWrongRes, plansRes, sharesRes, reciteRes, focusRes, focusLogRes, reviewStatsRes] =
        await Promise.all([
          fetch('/api/cards').then(safeJson).catch(() => null),
          fetch('/api/projects').then(safeJson).catch(() => null),
          fetch('/api/settings').then(safeJson).catch(() => null),
          fetch('/api/quiz-items?favorite=1').then(safeJson).catch(() => null),
          fetch('/api/quiz-items?wrong=1').then(safeJson).catch(() => null),
          fetch('/api/plans').then(safeJson).catch(() => null),
          fetch('/api/shares').then(safeJson).catch(() => null),
          fetch('/api/recite-log?all=1&limit=100').then(safeJson).catch(() => null),
          fetch(`/api/focus?tzOffset=${new Date().getTimezoneOffset()}`).then(safeJson).catch(() => null),
          fetch(`/api/focus/log?tzOffset=${new Date().getTimezoneOffset()}`).then(safeJson).catch(() => null),
          fetch(`/api/review?tzOffset=${new Date().getTimezoneOffset()}`).then(safeJson).catch(() => null),
        ])

      toast.loading('正在拉取对话记录…', { id: tid })

      // chat-log 必须按 cardId + mode 拉取（GET 不支持 all），上限 200 张卡避免请求过多。
      const cardsArr =
        (cardsRes as { cards?: { id: string }[] } | null)?.cards ?? []
      const chatLogBatches = await Promise.all(
        cardsArr.slice(0, 200).map(async (c) => {
          const out: Record<string, unknown> = { cardId: c.id }
          for (const mode of ['ask', 'supervise'] as const) {
            try {
              const r = await safeFetch(
                `/api/chat-log?cardId=${encodeURIComponent(c.id)}&mode=${mode}`,
              )
              if (r.ok) out[mode] = await r.json()
            } catch {}
          }
          return out
        }),
      )

      toast.loading('正在打包 zip…', { id: tid })

      const zip = new JSZip()
      zip.file('manifest.json', JSON.stringify({
        app: '背书吧',
        version: 1,
        exportedAt: new Date().toISOString(),
        files: [
          'cards.json', 'projects.json', 'settings.json', 'quiz-items.json',
          'chat-log.json', 'review-stats.json', 'focus.json', 'focus-logs.json',
          'plans.json', 'shares.json', 'recite-logs.json',
        ],
      }, null, 2))
      zip.file('cards.json', JSON.stringify(cardsRes, null, 2))
      zip.file('projects.json', JSON.stringify(projectsRes, null, 2))
      zip.file('settings.json', JSON.stringify(settingsRes, null, 2))
      zip.file('quiz-items.json', JSON.stringify({
        favorites: (quizFavRes as { items?: unknown[] } | null)?.items ?? [],
        wrong: (quizWrongRes as { items?: unknown[] } | null)?.items ?? [],
      }, null, 2))
      zip.file('chat-log.json', JSON.stringify({ logs: chatLogBatches }, null, 2))
      zip.file('review-stats.json', JSON.stringify(reviewStatsRes, null, 2))
      zip.file('focus.json', JSON.stringify(focusRes, null, 2))
      zip.file('focus-logs.json', JSON.stringify(focusLogRes, null, 2))
      zip.file('plans.json', JSON.stringify(plansRes, null, 2))
      zip.file('shares.json', JSON.stringify(sharesRes, null, 2))
      zip.file('recite-logs.json', JSON.stringify(reciteRes, null, 2))

      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const ts = new Date()
      const stamp =
        `${ts.getFullYear()}${String(ts.getMonth() + 1).padStart(2, '0')}` +
        `${String(ts.getDate()).padStart(2, '0')}-${String(ts.getHours()).padStart(2, '0')}` +
        `${String(ts.getMinutes()).padStart(2, '0')}`
      a.download = `背书吧-数据备份-${stamp}.zip`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('已导出全部数据', { id: tid })
    } catch (err) {
      toast.error(
        '导出失败：' + (err instanceof Error ? err.message : '未知错误'),
        { id: tid },
      )
    } finally {
      setExporting(false)
    }
  }, [exporting])

  // 导入 zip：解析每个 JSON 后通过现有 POST/PATCH 接口写回。
  // - cards/projects/plans/focus/recite-log/chat-log/review/quiz-items 走 POST（新建）
  // - settings 走 PATCH（upsert singleton）
  // - 内置 plan / share 无法直接导入，跳过并在结果里提示。
  const handleImportZip = React.useCallback(
    async (file: File) => {
      if (importing) return
      setImporting(true)
      const tid = toast.loading('正在解析压缩包…')
      try {
        const zip = await JSZip.loadAsync(file)
        const readJson = async (name: string): Promise<unknown | null> => {
          const entry = zip.file(name)
          if (!entry) return null
          try {
            return JSON.parse(await entry.async('string'))
          } catch {
            return null
          }
        }

        const postJson = async (url: string, body: unknown) => {
          const r = await safeFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!r.ok) {
            const e = await r.json().catch(() => ({}))
            throw new Error((e as { error?: string }).error || `HTTP ${r.status}`)
          }
          return r
        }

        const stats = {
          cards: 0, projects: 0, settings: 0, quizFav: 0, chat: 0,
          review: 0, focus: 0, focusLog: 0, plans: 0, recite: 0,
          errors: 0,
        }

        // 1) settings — upsert singleton
        const settingsData = (await readJson('settings.json')) as
          | Record<string, unknown>
          | null
        if (settingsData && typeof settingsData === 'object') {
          toast.loading('正在导入设置…', { id: tid })
          try {
            await safeFetch('/api/settings', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(settingsData),
            })
            stats.settings = 1
          } catch {
            stats.errors += 1
          }
        }

        // 2) projects — POST 每个新建
        const projectsPayload = (await readJson('projects.json')) as
          | { projects?: { name?: string }[] }
          | null
        const projects = projectsPayload?.projects ?? []
        if (projects.length > 0) {
          toast.loading(`正在导入项目 (0/${projects.length})…`, { id: tid })
          let i = 0
          for (const p of projects) {
            try {
              await postJson('/api/projects', { name: p.name ?? '未命名' })
              stats.projects += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 3 === 0) {
              toast.loading(`正在导入项目 (${i}/${projects.length})…`, { id: tid })
            }
          }
        }

        // 3) plans — 跳过内置，自定义全部 POST
        const plansPayload = (await readJson('plans.json')) as
          | { plans?: { name?: string; days?: number[]; builtIn?: boolean }[] }
          | null
        const plans = plansPayload?.plans ?? []
        const customPlans = plans.filter((p) => !p.builtIn)
        if (customPlans.length > 0) {
          toast.loading(`正在导入复习计划 (0/${customPlans.length})…`, { id: tid })
          let i = 0
          for (const p of customPlans) {
            try {
              await postJson('/api/plans', {
                name: p.name ?? '导入计划',
                days: Array.isArray(p.days) ? p.days : [0],
              })
              stats.plans += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 2 === 0) {
              toast.loading(`正在导入复习计划 (${i}/${customPlans.length})…`, { id: tid })
            }
          }
        }

        // 4) focus contents — POST 每个新建
        const focusPayload = (await readJson('focus.json')) as
          | { contents?: { name?: string; minutes?: number; bg?: string }[] }
          | null
        const focusContents = focusPayload?.contents ?? []
        if (focusContents.length > 0) {
          toast.loading(`正在导入专注内容 (0/${focusContents.length})…`, { id: tid })
          let i = 0
          for (const c of focusContents) {
            try {
              await postJson('/api/focus', {
                name: c.name ?? '专注内容',
                minutes: typeof c.minutes === 'number' ? c.minutes : 25,
                bg: typeof c.bg === 'string' ? c.bg : '',
              })
              stats.focus += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 2 === 0) {
              toast.loading(`正在导入专注内容 (${i}/${focusContents.length})…`, { id: tid })
            }
          }
        }

        // 5) cards — POST 每张新建（保留 content/keywords/blocks）
        const cardsPayload = (await readJson('cards.json')) as
          | { cards?: Record<string, unknown>[] }
          | null
        const cardList = cardsPayload?.cards ?? []
        if (cardList.length > 0) {
          toast.loading(`正在导入卡片 (0/${cardList.length})…`, { id: tid })
          let i = 0
          for (const c of cardList) {
            try {
              await postJson('/api/cards', c)
              stats.cards += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 2 === 0 || i === cardList.length) {
              toast.loading(`正在导入卡片 (${i}/${cardList.length})…`, { id: tid })
            }
          }
        }

        // 6) quiz-items — 仅恢复收藏（POST favorite=true upsert）
        const quizPayload = (await readJson('quiz-items.json')) as
          | { favorites?: Record<string, unknown>[] }
          | null
        const favItems = quizPayload?.favorites ?? []
        if (favItems.length > 0) {
          toast.loading(`正在导入收藏题目 (0/${favItems.length})…`, { id: tid })
          let i = 0
          for (const q of favItems) {
            try {
              await postJson('/api/quiz-items', { ...q, favorite: true })
              stats.quizFav += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 5 === 0) {
              toast.loading(`正在导入收藏题目 (${i}/${favItems.length})…`, { id: tid })
            }
          }
        }

        // 7) chat-log — 每条消息 POST（cardId 用旧值，不重建关联）
        const chatPayload = (await readJson('chat-log.json')) as
          | { logs?: { cardId?: string; ask?: { messages?: unknown[] }; supervise?: { messages?: unknown[] } }[] }
          | null
        const chatLogs = chatPayload?.logs ?? []
        const totalMsgs = chatLogs.reduce(
          (s, b) => s + (b.ask?.messages?.length ?? 0) + (b.supervise?.messages?.length ?? 0),
          0,
        )
        if (totalMsgs > 0) {
          let i = 0
          for (const b of chatLogs) {
            const cardId = b.cardId ?? ''
            for (const mode of ['ask', 'supervise'] as const) {
              const msgs = b[mode]?.messages
              if (!Array.isArray(msgs)) continue
              for (const m of msgs) {
                const msg = m as { role?: string; content?: string; images?: string[] }
                try {
                  await postJson('/api/chat-log', {
                    cardId,
                    mode,
                    role: msg.role === 'assistant' ? 'assistant' : 'user',
                    content: msg.content ?? '',
                    images: Array.isArray(msg.images) ? msg.images : [],
                  })
                  stats.chat += 1
                } catch {
                  stats.errors += 1
                }
                i += 1
                if (i % 10 === 0) {
                  toast.loading(`正在导入对话 (${i}/${totalMsgs})…`, { id: tid })
                }
              }
            }
          }
        }

        // 8) recite-logs — 每条 POST（cardId 用旧值）
        const recitePayload = (await readJson('recite-logs.json')) as
          | { logs?: Record<string, unknown>[] }
          | null
        const reciteLogs = recitePayload?.logs ?? []
        if (reciteLogs.length > 0) {
          toast.loading(`正在导入背诵记录 (0/${reciteLogs.length})…`, { id: tid })
          let i = 0
          for (const l of reciteLogs) {
            try {
              await postJson('/api/recite-log', l)
              stats.recite += 1
            } catch {
              stats.errors += 1
            }
            i += 1
            if (i % 10 === 0) {
              toast.loading(`正在导入背诵记录 (${i}/${reciteLogs.length})…`, { id: tid })
            }
          }
        }

        // 9) focus-logs — 仅今日可导出，跳过
        // 10) shares / review logs — 现有接口无 create / 直接导入能力，跳过

        toast.success(
          `导入完成：卡片 ${stats.cards} · 项目 ${stats.projects} · 计划 ${stats.plans} · ` +
          `专注 ${stats.focus} · 收藏 ${stats.quizFav} · 对话 ${stats.chat} · ` +
          `背诵 ${stats.recite} · 设置 ${stats.settings}` +
          (stats.errors > 0 ? ` · 失败 ${stats.errors} 项` : ''),
          { id: tid },
        )
      } catch (err) {
        toast.error(
          '导入失败：' + (err instanceof Error ? err.message : '未知错误'),
          { id: tid },
        )
      } finally {
        setImporting(false)
      }
    },
    [importing],
  )

  const onImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // 允许重复选择同一文件
    if (f) void handleImportZip(f)
  }

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="设置" className="h-[85vh]">
      {!settings ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> 正在加载设置…
        </div>
      ) : (
        <div className="mt-4 flex-1 space-y-5 overflow-y-auto pb-6">
          {/* ---------- 界面主题 ---------- */}
          <section>
            <p className="mb-2 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
              <Palette className="size-3.5" strokeWidth={1.75} /> 界面主题
            </p>
            <div className="rounded-2xl border border-border bg-card px-4 py-4">
              <ThemePicker
                value={settings.theme}
                onChange={(t) => onChangeSettings({ theme: t })}
              />
              <p className="mt-2.5 px-1 text-[11px] text-muted-foreground/70">已自动保存</p>
            </div>
          </section>

          {/* ---------- 快捷编辑栏 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">快捷编辑栏</p>
            <div className="space-y-2.5">
              {QUICK_TOGGLES.map((t) => (
                <ToggleRow
                  key={t.key}
                  label={t.label}
                  desc={t.desc}
                  checked={settings.tools[t.key]}
                  onCheckedChange={(v) => toggleTool(t.key, v)}
                />
              ))}
            </div>
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">已自动保存</p>
          </section>

          {/* ---------- 背书工具 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">背书工具</p>
            <div className="space-y-2.5">
              {TOOL_TOGGLES.map((t) => (
                <ToggleRow
                  key={t.key}
                  label={t.label}
                  desc={t.desc}
                  checked={settings.tools[t.key]}
                  onCheckedChange={(v) => toggleTool(t.key, v)}
                />
              ))}
            </div>
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">已自动保存</p>
          </section>

          {/* ---------- 复习设置 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">复习设置</p>
            <div className="rounded-2xl border border-border bg-card px-4 py-3">
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  onOpenPlans?.()
                }}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="flex items-center gap-2.5 text-sm font-medium">
                  <CalendarClock className="size-4 text-muted-foreground" strokeWidth={1.75} />
                  复习计划管理
                </span>
                <ChevronRight className="size-4 text-muted-foreground" strokeWidth={1.75} />
              </button>
              <p className="mt-1 pl-[26px] text-[11px] leading-relaxed text-muted-foreground/70">
                选择记忆方案（艾宾浩斯）、编辑自定义复习周期、调整智能预测
              </p>
            </div>

            <div className="mt-2 rounded-2xl border border-border bg-card px-4 py-3">
              <button
                type="button"
                onClick={() => setAlgOpen(true)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="flex items-center gap-2.5 text-sm font-medium">
                  <Brain className="size-4 text-muted-foreground" strokeWidth={1.75} />
                  复习算法配置
                </span>
                <ChevronRight className="size-4 text-muted-foreground" strokeWidth={1.75} />
              </button>
              <p className="mt-1 pl-[26px] text-[11px] leading-relaxed text-muted-foreground/70">
                FSRS 级间隔重复算法 · 全局默认算法与参数 · 多算法并行 · 自定义公式可视化
              </p>
            </div>
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">点按配置全局复习算法</p>
          </section>

          <AlgorithmConfigDialog open={algOpen} onOpenChange={setAlgOpen} scope="global" />

          {/* ---------- 出题设置 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">出题设置</p>
            <ToggleRow
              label="AI出题后自动存入试卷夹"
              desc="生成题目后自动保存到试卷夹；关闭后生成完弹窗手动存入"
              checked={settings.quizAutoPaper}
              onCheckedChange={(v) => onChangeSettings({ quizAutoPaper: v })}
            />
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">已自动保存</p>
          </section>

          {/* ---------- 导入偏好 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">导入偏好</p>
            <ToggleRow
              label="导入时 AI 自动挖空"
              desc="新建/导入卡片保存后，自动用 AI 挖空关键片段"
              checked={settings.aiAutoCloze}
              onCheckedChange={(v) => onChangeSettings({ aiAutoCloze: v })}
            />
            <ToggleRow
              label="导入时 AI 重点标注"
              desc="自动加荧光/下划线/红强调/加粗标记核心论点"
              checked={settings.aiAutoHighlight}
              onCheckedChange={(v) => onChangeSettings({ aiAutoHighlight: v })}
            />
            <ToggleRow
              label="导入时 AI 智能图表"
              desc="自动用思维导图/对比表格/公式梳理结构与归纳"
              checked={settings.aiAutoMedia}
              onCheckedChange={(v) => onChangeSettings({ aiAutoMedia: v })}
            />
            <ToggleRow
              label="导入时 AI 智能排版"
              desc="导入内容很乱时让 AI 自动整理段落与标题"
              checked={settings.aiAutoFormat}
              onCheckedChange={(v) => onChangeSettings({ aiAutoFormat: v })}
            />
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">已自动保存</p>
          </section>

          {/* ---------- 存储与数据 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">存储与数据</p>
            <div className="rounded-2xl border border-border bg-card px-4 py-4">
              <div className="flex items-center gap-2 text-sm">
                <Database className="size-4 text-muted-foreground" strokeWidth={1.75} />
                <span className="font-medium">
                  SQLite 本地数据库 · 已存 {cards.length} 张卡片 · 共 {totalChars} 字
                </span>
              </div>
              <div className="mt-3 flex flex-col gap-2">
                <Button
                  variant="outline"
                  className="h-10 rounded-full"
                  disabled={exporting || importing}
                  onClick={() => void handleExportAll()}
                >
                  {exporting ? (
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Download className="size-4" strokeWidth={1.75} />
                  )}
                  导出数据压缩包（ZIP）
                </Button>
                <Button
                  variant="outline"
                  className="h-10 rounded-full"
                  disabled={exporting || importing}
                  onClick={() => importInputRef.current?.click()}
                >
                  {importing ? (
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Upload className="size-4" strokeWidth={1.75} />
                  )}
                  导入数据压缩包（ZIP）
                </Button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                  className="hidden"
                  onChange={onImportFileChange}
                />
                <p className="px-1 text-[11px] leading-relaxed text-muted-foreground/70">
                  导出包含全部卡片、项目、设置、计划、收藏、对话、专注、背诵记录等数据；
                  导入时遇到同 ID 项目会新建副本。
                </p>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="outline"
                      className="h-10 rounded-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-4" strokeWidth={1.75} />
                      清空全部数据
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent className="rounded-2xl">
                    <AlertDialogHeader>
                      <AlertDialogTitle>清空全部背书卡？</AlertDialogTitle>
                      <AlertDialogDescription>
                        将删除数据库中的全部 {cards.length} 张背书卡，此操作不可撤销。
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>取消</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-white hover:bg-destructive/90"
                        onClick={() => void onClearAll()}
                      >
                        确认清空
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          </section>

          {/* ---------- 语音与识别 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">语音与识别</p>
            <div className="space-y-3">
              {/* TTS 朗读 */}
              <div className="rounded-2xl border border-border bg-card px-4 py-4">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Volume2 className="size-4 text-muted-foreground" strokeWidth={1.75} />
                  TTS 朗读
                </div>
                <div className="mt-3">
                  <VoiceProviderOptions
                    prefix="tts-provider"
                    value={voiceDraft.ttsProvider}
                    onChange={(v) => setVoiceDraft((d) => ({ ...d, ttsProvider: v }))}
                    includeBrowser
                  />
                </div>

                {voiceDraft.ttsProvider === 'browser' && (
                  <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                    使用系统内置语音，无需配置
                  </p>
                )}

{/* 默认全局配置 —— 引擎/音色/倍速（per-context 未设置时回退到此） */}
                <div className="mt-4 space-y-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground/80">
                    <Star className="size-3 text-amber-500" strokeWidth={1.75} />
                    默认全局配置
                    <span className="font-normal text-muted-foreground/80">
                      ·未单独设置的功能跟随此音色/倍速
                    </span>
                  </div>

                  {/* z-ai：内置音色列表 ⇄ 手动输入音色 id */}
                  {voiceDraft.ttsProvider === 'zai' && !voiceManual && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label
                          htmlFor="tts-default-voice"
                          className="flex items-center gap-1 text-xs text-muted-foreground"
                        >
                          <AudioLines className="size-3" /> 默认朗读音色
                        </Label>
                        <button
                          type="button"
                          onClick={() => setVoiceManual(true)}
                          className="text-[11px] text-primary hover:underline"
                        >
                          手动输入
                        </button>
                      </div>
                      <Select
                        value={
                          TTS_VOICES.some((v) => v.value === voiceDraft.ttsVoice)
                            ? voiceDraft.ttsVoice
                            : 'tongtong'
                        }
                        onValueChange={(v) =>
                          setVoiceDraft((d) => ({ ...d, ttsVoice: v, ttsVoiceLabel: '' }))
                        }
                      >
                        <SelectTrigger id="tts-default-voice" className="h-10 rounded-xl">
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

                  {/* custom 引擎 / z-ai 手动模式：音色 id + 显示名 */}
                  {(voiceDraft.ttsProvider === 'custom' ||
                    (voiceDraft.ttsProvider === 'zai' && voiceManual)) && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label
                          htmlFor="tts-default-voice-custom"
                          className="flex items-center gap-1 text-xs text-muted-foreground"
                        >
                          <AudioLines className="size-3" /> 音色 ID
                        </Label>
                        {voiceDraft.ttsProvider === 'zai' && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoiceManual(false)
                              setVoiceDraft((d) => ({
                                ...d,
                                ttsVoice: TTS_VOICES.some((v) => v.value === d.ttsVoice)
                                  ? d.ttsVoice
                                  : 'tongtong',
                                ttsVoiceLabel: '',
                              }))
                            }}
                            className="text-[11px] text-primary hover:underline"
                          >
                            从列表选择
                          </button>
                        )}
                      </div>
                      <Input
                        id="tts-default-voice-custom"
                        value={voiceDraft.ttsVoice}
                        onChange={(e) =>
                          setVoiceDraft((d) => ({ ...d, ttsVoice: e.target.value }))
                        }
                        placeholder="音色 id，如 alloy@fr-FR / zh-CN-XiaoxiaoNeural / longxiaochun"
                        className="h-10 rounded-xl"
                      />
                      <Input
                        value={voiceDraft.ttsVoiceLabel}
                        onChange={(e) =>
                          setVoiceDraft((d) => ({ ...d, ttsVoiceLabel: e.target.value }))
                        }
                        placeholder="显示名称（可选），如 小晓 / 龙小纯"
                        className="h-9 rounded-xl"
                      />
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        填服务商音色标识；TTS 桥可用 alloy@fr-FR 锁定语言，完整微软音色名可直接用。
                      </p>
                    </div>
                  )}

                  {/* browser：自动识别系统语音，识别不到可手填 voiceURI */}
                  {voiceDraft.ttsProvider === 'browser' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="flex items-center gap-1 text-xs text-muted-foreground">
                          <AudioLines className="size-3" /> 系统语音
                        </Label>
                        <button
                          type="button"
                          onClick={browserVoices.reload}
                          className="flex items-center gap-1 text-[11px] text-primary hover:underline"
                        >
                          <RefreshCw className="size-3" /> 重新识别
                        </button>
                      </div>

                      {browserVoices.status === 'ready' ? (
                        <Select
                          value={
                            pickVoice(browserVoices.voices, voiceDraft.ttsVoiceURI)?.voiceURI ??
                            browserVoices.voices[0]?.voiceURI ??
                            ''
                          }
                          onValueChange={(v) => {
                            const picked = browserVoices.voices.find((x) => x.voiceURI === v)
                            setVoiceDraft((d) => ({
                              ...d,
                              ttsVoiceURI: v,
                              ttsVoiceLabel: picked?.name ?? '',
                            }))
                          }}
                        >
                          <SelectTrigger className="h-10 rounded-xl">
                            <SelectValue placeholder="选择系统语音" />
                          </SelectTrigger>
                          <SelectContent>
                            {browserVoices.voices.map((v) => (
                              <SelectItem key={v.voiceURI} value={v.voiceURI}>
                                {v.name} ({v.lang})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <div className="rounded-xl bg-background px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                          {browserVoices.status === 'loading' &&
                            '正在识别系统语音…首次进入可能要碰一下页面才会加载。'}
                          {browserVoices.status === 'unsupported' &&
                            '当前浏览器不支持系统语音，可在下面手动填写 voiceURI，或换用 AI 云端音色。'}
                          {browserVoices.status === 'empty' &&
                            '没识别到系统语音（常见于精简版 WebView），可在下面手动填写。'}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <Input
                          value={voiceDraft.ttsVoiceURI}
                          onChange={(e) =>
                            setVoiceDraft((d) => ({ ...d, ttsVoiceURI: e.target.value }))
                          }
                          placeholder="手动输入 voiceURI 或语音名称（如 Xiaoxiao）"
                          className="h-9 rounded-xl"
                        />
                        <Input
                          value={voiceDraft.ttsVoiceLabel}
                          onChange={(e) =>
                            setVoiceDraft((d) => ({ ...d, ttsVoiceLabel: e.target.value }))
                          }
                          placeholder="显示名称（可选）"
                          className="h-9 rounded-xl"
                        />
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          按 voiceURI 精确匹配，匹配不到再按名称模糊找；都找不到就交给系统默认语音。
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Gauge className="size-3" /> 默认朗读倍速
                    </Label>
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label="默认朗读倍速"
                    >
                      {SPEED_OPTIONS.map((s) => {
                        const active = Math.abs(voiceDraft.ttsSpeed - s) < 0.001
                        return (
                          <button
                            key={s}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setVoiceDraft((d) => ({ ...d, ttsSpeed: s }))}
                            className={cn(
                              'h-8 rounded-full px-2.5 text-xs font-medium tabular-nums transition-colors',
                              active
                                ? 'bg-primary text-primary-foreground'
                                : 'border border-border bg-background text-muted-foreground hover:bg-accent',
                            )}
                          >
                            {s}x
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* 长文切片：单次合成请求的最大字数 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Scissors className="size-3" /> 单次合成最大字数
                      </Label>
                      <span className="text-xs font-medium tabular-nums text-foreground/80">
                        {voiceDraft.ttsChunkMax} 字
                      </span>
                    </div>
                    <Slider
                      value={[voiceDraft.ttsChunkMax]}
                      min={200}
                      max={2000}
                      step={100}
                      onValueChange={([v]) =>
                        setVoiceDraft((d) => ({ ...d, ttsChunkMax: v ?? 900 }))
                      }
                      aria-label="单次合成最大字数"
                    />
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      长文按「段落 → 句子 → 逗号」顺序切片，不会把一句话劈成两半。
                      调小更稳（个别服务商限制严），调大请求更少、停顿更自然；系统语音固定在
                      160 字以内（内核会吞字）。
                    </p>
                  </div>

                  <VoicePresets
                    current={{
                      provider: voiceDraft.ttsProvider,
                      voice: voiceDraft.ttsVoice,
                      label: voiceDraft.ttsVoiceLabel,
                      voiceURI: voiceDraft.ttsVoiceURI,
                      speed: voiceDraft.ttsSpeed,
                      chunkMax: voiceDraft.ttsChunkMax,
                    }}
                    onApply={(p) => {
                      setVoiceDraft((d) => ({
                        ...d,
                        ttsProvider: p.provider,
                        ttsVoice: p.voice,
                        ttsVoiceLabel: p.label,
                        ttsVoiceURI: p.voiceURI,
                        ttsSpeed: p.speed,
                        ttsChunkMax: p.chunkMax,
                      }))
                      setVoiceManual(
                        !!p.voice && !TTS_VOICES.some((v) => v.value === p.voice),
                      )
                    }}
                  />

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handlePreviewVoice()}
                    className="h-9 w-full rounded-full text-xs"
                  >
                    <Play className="size-3.5" /> 试听当前音色
                  </Button>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    试听用已保存的引擎配置；改了 URL/Key 先点下面的「保存语音设置」。
                  </p>
                </div>

                {voiceDraft.ttsProvider === 'custom' && (
                  <div className="mt-4 space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="tts-baseurl" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Globe className="size-3" /> API Base URL
                      </Label>
                      <Input
                        id="tts-baseurl"
                        value={voiceDraft.ttsBaseURL}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, ttsBaseURL: e.target.value }))}
                        placeholder="https://api.example.com/v1"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="tts-apikey" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <KeyRound className="size-3" /> API Key
                      </Label>
                      <Input
                        id="tts-apikey"
                        type="password"
                        value={voiceDraft.ttsApiKey}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, ttsApiKey: e.target.value }))}
                        placeholder="sk-…"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="tts-model" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Cpu className="size-3" /> 模型名称
                      </Label>
                      <Input
                        id="tts-model"
                        value={voiceDraft.ttsModel}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, ttsModel: e.target.value }))}
                        placeholder="tts-1 / cosyvoice 等"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    {/* 识别 TTS 模型与音色 + 合成测试（v2.10.0+） */}
                    <ModelProbe
                      kind="tts"
                      provider={voiceDraft.ttsProvider}
                      baseURL={voiceDraft.ttsBaseURL}
                      apiKey={voiceDraft.ttsApiKey}
                      model={voiceDraft.ttsModel}
                      voice={voiceDraft.ttsVoice || undefined}
                      onPickModel={(m) => setVoiceDraft((d) => ({ ...d, ttsModel: m }))}
                      onPickVoice={(v) => setVoiceDraft((d) => ({ ...d, ttsVoice: v }))}
                    />
                  </div>
                )}
              </div>

              {/* ASR 识别 */}
              <div className="rounded-2xl border border-border bg-card px-4 py-4">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Mic className="size-4 text-muted-foreground" strokeWidth={1.75} />
                  ASR 识别
                </div>
                <div className="mt-3">
                  <VoiceProviderOptions
                    prefix="asr-provider"
                    value={voiceDraft.asrProvider}
                    onChange={(v) => setVoiceDraft((d) => ({ ...d, asrProvider: v }))}
                    includeBrowser
                  />
                </div>

                {voiceDraft.asrProvider === 'browser' && (
                  <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                    使用 Chrome/Edge 内置语音识别，需联网
                  </p>
                )}

                {voiceDraft.asrProvider === 'custom' && (
                  <div className="mt-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">快速填入：</span>
                      <button
                        type="button"
                        onClick={() =>
                          setVoiceDraft((d) => ({
                            ...d,
                            asrBaseURL: 'https://api.siliconflow.cn/v1/audio/transcriptions',
                            asrModel: 'FunAudioLLM/SenseVoiceSmall',
                          }))
                        }
                        className="rounded-full border border-border px-2.5 py-1 text-xs transition-colors hover:bg-accent"
                      >
                        硅基流动
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setVoiceDraft((d) => ({
                            ...d,
                            asrBaseURL: 'https://api.openai.com/v1/audio/transcriptions',
                            asrModel: 'whisper-1',
                          }))
                        }
                        className="rounded-full border border-border px-2.5 py-1 text-xs transition-colors hover:bg-accent"
                      >
                        OpenAI
                      </button>
                    </div>
                    <p className="rounded-xl bg-muted/60 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                      支持任意 OpenAI 兼容的 /audio/transcriptions 端点。硅基流动的模型名必须为
                      <span className="font-medium text-foreground"> FunAudioLLM/SenseVoiceSmall</span>；
                      留空会自动使用官方默认模型，误填 whisper-1 也会自动纠正。
                    </p>
                    <div className="space-y-1.5">
                      <Label htmlFor="asr-baseurl" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Globe className="size-3" /> API Base URL
                      </Label>
                      <Input
                        id="asr-baseurl"
                        value={voiceDraft.asrBaseURL}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, asrBaseURL: e.target.value }))}
                        placeholder="https://api.example.com/v1"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="asr-apikey" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <KeyRound className="size-3" /> API Key
                      </Label>
                      <Input
                        id="asr-apikey"
                        type="password"
                        value={voiceDraft.asrApiKey}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, asrApiKey: e.target.value }))}
                        placeholder="sk-…"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="asr-model" className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Cpu className="size-3" /> 模型名称
                      </Label>
                      <Input
                        id="asr-model"
                        value={voiceDraft.asrModel}
                        onChange={(e) => setVoiceDraft((d) => ({ ...d, asrModel: e.target.value }))}
                        placeholder="FunAudioLLM/SenseVoiceSmall / whisper-1"
                        className="h-10 rounded-xl"
                      />
                    </div>
                    {/* 识别 ASR 模型列表 + 连通性测试（v2.10.0+） */}
                    <ModelProbe
                      kind="asr"
                      provider={voiceDraft.asrProvider}
                      baseURL={voiceDraft.asrBaseURL}
                      apiKey={voiceDraft.asrApiKey}
                      model={voiceDraft.asrModel}
                      onPickModel={(m) => setVoiceDraft((d) => ({ ...d, asrModel: m }))}
                    />
                  </div>
                )}
              </div>

              <Button
                onClick={() => void handleSaveVoice()}
                disabled={savingVoice}
                className="h-10 w-full rounded-full bg-primary font-semibold"
              >
                {savingVoice && <Loader2 className="size-4 animate-spin" />}
                保存语音设置
              </Button>
            </div>
          </section>

          {/* ---------- TTS 朗读缓存（v2.10.0+）：清除全部/按书/按段 + 导出缓存 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">TTS 朗读缓存</p>
            <TtsCacheManager />
          </section>

          {/* ---------- 各功能默认音色 ---------- */}
          <section>
            <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">各功能默认音色</p>
            <p className="mb-2 px-1 text-[11px] text-muted-foreground/70">
              为每个功能单独设置音色/引擎/倍速，未设置时跟随全局
            </p>
            <div className="rounded-2xl border border-border bg-card">
              {VOICE_CONTEXTS.map((ctx) => (
                <VoiceDefaultRow
                  key={ctx}
                  ctx={ctx}
                  label={VOICE_CTX_LABELS[ctx] ?? ctx}
                  saved={savedVoicePrefs[ctx] ?? settings.voicePrefs?.[ctx]}
                  onSaved={(c, pref) =>
                    setSavedVoicePrefs((prev) => ({ ...prev, [c]: pref }))
                  }
                />
              ))}
            </div>
          </section>

          {/* ---------- AI 模型 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">AI 模型</p>
            <div className="rounded-2xl border border-border bg-card px-4 py-4">
              <RadioGroup
                value={aiDraft.aiProvider}
                onValueChange={(v) => setAiDraft((d) => ({ ...d, aiProvider: v as 'zai' | 'custom' }))}
                className="gap-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <RadioGroupItem value="zai" id="provider-zai" />
                  <Label htmlFor="provider-zai" className="cursor-pointer text-sm font-medium">
                    z-ai SDK（内置默认）
                  </Label>
                </div>
                <div className="flex items-center gap-2.5">
                  <RadioGroupItem value="custom" id="provider-custom" />
                  <Label htmlFor="provider-custom" className="cursor-pointer text-sm font-medium">
                    第三方 OpenAI 兼容 API
                  </Label>
                </div>
              </RadioGroup>

              {aiDraft.aiProvider === 'custom' && (
                <div className="mt-4 space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-baseurl" className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Globe className="size-3" /> API Base URL
                    </Label>
                    <Input
                      id="ai-baseurl"
                      value={aiDraft.aiBaseURL}
                      onChange={(e) => setAiDraft((d) => ({ ...d, aiBaseURL: e.target.value }))}
                      placeholder="https://api.example.com/v1"
                      className="h-10 rounded-xl"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-apikey" className="flex items-center gap-1 text-xs text-muted-foreground">
                      <KeyRound className="size-3" /> API Key
                    </Label>
                    <Input
                      id="ai-apikey"
                      type="password"
                      value={aiDraft.aiApiKey}
                      onChange={(e) => setAiDraft((d) => ({ ...d, aiApiKey: e.target.value }))}
                      placeholder="sk-…"
                      className="h-10 rounded-xl"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-model" className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Cpu className="size-3" /> 模型名称
                    </Label>
                    <Input
                      id="ai-model"
                      value={aiDraft.aiModel}
                      onChange={(e) => setAiDraft((d) => ({ ...d, aiModel: e.target.value }))}
                      placeholder="gpt-4o-mini / deepseek-chat 等"
                      className="h-10 rounded-xl"
                    />
                  </div>
                  {/* 识别模型列表 + 测试调用（v2.10.0+） */}
                  <ModelProbe
                    kind="chat"
                    provider={aiDraft.aiProvider}
                    baseURL={aiDraft.aiBaseURL}
                    apiKey={aiDraft.aiApiKey}
                    model={aiDraft.aiModel}
                    onPickModel={(m) => setAiDraft((d) => ({ ...d, aiModel: m }))}
                    className="pt-0.5"
                  />
                </div>
              )}

              {aiDraft.aiProvider === 'zai' && (
                <div className="mt-3">
                  {/* 内置引擎：连通性测试（真实调用一次） */}
                  <ModelProbe
                    kind="chat"
                    provider="zai"
                    baseURL=""
                    apiKey=""
                    onPickModel={() => {}}
                    className="pt-0"
                  />
                </div>
              )}

              <Button
                onClick={() => void handleSaveAi()}
                disabled={saving}
                className="mt-4 h-10 w-full rounded-full bg-primary font-semibold"
              >
                {saving && <Loader2 className="size-4 animate-spin" />}
                保存 AI 模型设置
              </Button>
            </div>
          </section>

          {/* ---------- AI 对话配置 ---------- */}
          <section>
            <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">AI 对话配置</p>
            <AIChatConfigCard open={open} />
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/70">
              应用于 AI 问问 / 督背 / 追问等全部对话，保存后立即生效
            </p>
          </section>
        </div>
      )}
    </BottomSheet>
  )
}
