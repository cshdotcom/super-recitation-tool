'use client'
import { safeFetch } from '@/lib/api'

// ModelProbe（v2.10.0+）— 设置页「识别模型列表 / 识别音色 / 测试调用」控件。
// POST /api/ai/models：
//   action='list' → { models, voices, source }（OpenAI 兼容 /models 识别，
//     TTS 音色优先探测 /audio/voices 端点，失败回退标准音色清单）
//   action='test' → { ok, detail }（真实最小调用：chat 回一句 / tts 合成「你好」）
// 用途：确保 OpenAI 兼容配置的模型列表、TTS 音色能被正常识别并真实可调用。
import * as React from 'react'
import { Check, Loader2, ScanSearch, Zap } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

interface ModelProbeProps {
  /** 识别用途：chat（AI 模型）/ tts（TTS 模型+音色）/ asr（识别模型）。 */
  kind: 'chat' | 'tts' | 'asr'
  provider: 'zai' | 'custom'
  baseURL: string
  apiKey: string
  /** 识别出的模型/音色选中后回填。 */
  onPickModel: (m: string) => void
  /** TTS kind 时回填音色。 */
  onPickVoice?: (v: string) => void
  /** 已选模型名（测试调用时使用）。 */
  model?: string
  voice?: string
  className?: string
}

export function ModelProbe({
  kind,
  provider,
  baseURL,
  apiKey,
  onPickModel,
  onPickVoice,
  model,
  voice,
  className,
}: ModelProbeProps) {
  const [loading, setLoading] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [models, setModels] = React.useState<string[]>([])
  const [voices, setVoices] = React.useState<string[]>([])
  const [source, setSource] = React.useState('')
  const [open, setOpen] = React.useState(false)

  const runList = async () => {
    if (loading) return
    setLoading(true)
    const tid = toast.loading('正在识别模型列表…')
    try {
      const res = await safeFetch('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list', kind, provider, baseURL, apiKey }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        models?: string[]
        voices?: string[]
        source?: string
        error?: string
      }
      if (!res.ok) throw new Error(data.error || '识别失败')
      setModels(data.models ?? [])
      setVoices(data.voices ?? [])
      setSource(data.source ?? '')
      if ((data.models ?? []).length === 0) {
        toast.info('端点未返回可用模型', { id: tid })
      } else {
        toast.success(`识别到 ${data.models!.length} 个${kind === 'tts' ? 'TTS' : kind === 'asr' ? '识别' : '对话'}模型`, {
          id: tid,
        })
        setOpen(true)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '识别失败', { id: tid })
    } finally {
      setLoading(false)
    }
  }

  const runTest = async () => {
    if (testing) return
    setTesting(true)
    const tid = toast.loading('正在真实调用测试…')
    try {
      const res = await safeFetch('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          kind,
          provider,
          baseURL,
          apiKey,
          model,
          voice,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        detail?: string
        error?: string
      }
      if (!res.ok || !data.ok) throw new Error(data.error || '调用失败')
      toast.success(data.detail || '调用成功', { id: tid })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '调用失败', { id: tid })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void runList()}
              disabled={loading}
              className="h-8 rounded-xl text-xs"
            >
              {loading ? (
                <Loader2 className="mr-1 size-3.5 animate-spin" />
              ) : (
                <ScanSearch className="mr-1 size-3.5" strokeWidth={1.75} />
              )}
              识别{kind === 'chat' ? '模型列表' : kind === 'tts' ? '模型与音色' : '识别模型'}
            </Button>
          </PopoverTrigger>
          {(models.length > 0 || voices.length > 0) && (
            <PopoverContent
              align="start"
              collisionPadding={8}
              className="max-h-[min(18rem,60vh)] w-64 touch-pan-y overflow-y-auto overscroll-contain rounded-2xl p-2 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border"
              style={{ WebkitOverflowScrolling: 'touch' }}
              onTouchMove={(e) => e.stopPropagation()}
              onWheel={(e) => {
                // Radix Dialog 的滚动锁会在 document 上 preventDefault，
                // portal 出来的 Popover 需要自己把滚轮位移补回去。
                if (e.defaultPrevented) e.currentTarget.scrollTop += e.deltaY
                e.stopPropagation()
              }}
            >
              {source && (
                <p className="px-2 pb-1.5 text-[10px] leading-tight text-muted-foreground">
                  {source}
                </p>
              )}
              {models.length > 0 && (
                <>
                  <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    模型（点击选用）
                  </p>
                  {models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        onPickModel(m)
                        toast.success(`已选用模型：${m}`)
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                    >
                      <span className="truncate">{m}</span>
                      {model === m && <Check className="size-3.5 shrink-0 text-primary" />}
                    </button>
                  ))}
                </>
              )}
              {onPickVoice && voices.length > 0 && (
                <>
                  <p className="mt-1.5 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    音色（{voices.length}，点击选用）
                  </p>
                  {voices.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        onPickVoice(v)
                        toast.success(`已选用音色：${v}`)
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                    >
                      <span className="truncate">{v}</span>
                      {voice === v && <Check className="size-3.5 shrink-0 text-primary" />}
                    </button>
                  ))}
                </>
              )}
            </PopoverContent>
          )}
        </Popover>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void runTest()}
          disabled={testing}
          className="h-8 rounded-xl text-xs"
        >
          {testing ? (
            <Loader2 className="mr-1 size-3.5 animate-spin" />
          ) : (
            <Zap className="mr-1 size-3.5" strokeWidth={1.75} />
          )}
          测试调用
        </Button>
      </div>
      <p className="mt-1 text-[10px] leading-tight text-muted-foreground/70">
        {provider === 'zai'
          ? '内置引擎连通性测试（真实调用一次）'
          : '从 /models 端点识别可用模型；测试会真实调用一次（消耗少量额度）'}
      </p>
    </div>
  )
}
