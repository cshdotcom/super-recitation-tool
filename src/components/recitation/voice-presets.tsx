'use client'

// 朗读预设（多套自定义配置，Anki「选项组」的轻量版）
//
// 存在的意义：一个用户常常有互相冲突的朗读需求——古文要慢、单词要快、
// 英文要换音色。只留一份「全局默认」就会反复改来改去。
// 预设整体存在服务端 KV（key: tts:presets），换设备登录也在。

import * as React from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useServerState } from '@/lib/use-server-state'
import { cn } from '@/lib/utils'

export interface VoicePreset {
  id: string
  name: string
  provider: 'zai' | 'custom' | 'browser'
  voice: string
  label: string
  voiceURI: string
  speed: number
  chunkMax: number
}

export interface VoicePresetValue {
  provider: VoicePreset['provider']
  voice: string
  label: string
  voiceURI: string
  speed: number
  chunkMax: number
}

const PRESETS_KEY = 'tts:presets'
const MAX_PRESETS = 12

function samePreset(a: VoicePresetValue, b: VoicePreset) {
  return (
    a.provider === b.provider &&
    a.voice === b.voice &&
    a.voiceURI === b.voiceURI &&
    Math.abs(a.speed - b.speed) < 0.001 &&
    a.chunkMax === b.chunkMax
  )
}

export function VoicePresets({
  current,
  onApply,
}: {
  current: VoicePresetValue
  onApply: (p: VoicePresetValue) => void
}) {
  const [presets, setPresets] = useServerState<VoicePreset[]>(PRESETS_KEY, [])
  const [name, setName] = React.useState('')
  const list = Array.isArray(presets) ? presets : []

  const save = () => {
    const label = name.trim()
    if (!label) return
    const next: VoicePreset[] = [
      ...list.filter((p) => p.name !== label).slice(0, MAX_PRESETS - 1),
      {
        id: `p_${Date.now().toString(36)}`,
        name: label,
        provider: current.provider,
        voice: current.voice,
        label: current.label,
        voiceURI: current.voiceURI,
        speed: current.speed,
        chunkMax: current.chunkMax,
      },
    ]
    setPresets(next)
    setName('')
  }

  return (
    <div className="space-y-2 rounded-xl border border-border/70 bg-background px-3 py-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground/80">我的朗读预设</span>
        <span className="text-[11px] text-muted-foreground">{list.length}/{MAX_PRESETS}</span>
      </div>

      {list.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {list.map((p) => {
            const active = samePreset(current, p)
            return (
              <div
                key={p.id}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2 py-1 text-[11px]',
                  active ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card',
                )}
              >
                <button
                  type="button"
                  onClick={() =>
                    onApply({
                      provider: p.provider,
                      voice: p.voice,
                      label: p.label,
                      voiceURI: p.voiceURI,
                      speed: p.speed,
                      chunkMax: p.chunkMax,
                    })
                  }
                  className="flex items-center gap-1"
                  title={`应用「${p.name}」`}
                >
                  {active && <Check className="size-3" />}
                  {p.name}
                  <span className="text-muted-foreground">
                    {p.speed}x·{p.chunkMax}字
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`删除预设 ${p.name}`}
                  onClick={() => setPresets(list.filter((x) => x.id !== p.id))}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      <div className="flex gap-1.5">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              save()
            }
          }}
          placeholder="给当前配置起个名，如「古文慢读」"
          className="h-9 rounded-xl text-xs"
          maxLength={20}
        />
        <Button
          type="button"
          variant="outline"
          onClick={save}
          disabled={!name.trim()}
          className="h-9 shrink-0 rounded-xl px-3 text-xs"
        >
          <Plus className="size-3.5" /> 保存
        </Button>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        预设保存引擎、音色、倍速与单次字数上限，存在云端；点名字即整套切换。
      </p>
    </div>
  )
}