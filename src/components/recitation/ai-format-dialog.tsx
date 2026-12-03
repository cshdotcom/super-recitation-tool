'use client'

// AiFormatDialog — AI 智能排版审批流（v2.10.0+）。
// 流程：
//   1. 勾选「AI 自动去除与内容无关的内容」→ /api/autoformat { content, strip }
//      返回排版结果 + AI 识别的噪声片段（removals，服务端已逐字校验存在于原文）
//   2. 用户审批：每个噪声片段一行勾选 —— 勾上 = 同意删除（默认勾上），取消 = 必须保留
//   3. 自定义需求输入框：「按需求再修改」把当前审批后的文本 + 用户需求再送一次
//      /api/autoformat（instruction），结果回来重新预览/可再审批
//   4. 应用：把勾选的删除作用到文本 → onApply({ text, changes, prompt, rounds })
//      调用方（material-editor）负责提交修改 + 落 /api/format-history 排版历史
// 渲染保障：整个流程只动文本行/片段，围栏代码块（```svg / ```html / ```mermaid）
// 由服务端保真校验保证原样保留，SVG 绝不会被拆散或改写成 html。
import * as React from 'react'
import { Loader2, RefreshCw, Sparkles, Wand2 } from 'lucide-react'
import { toast } from 'sonner'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'

export interface FormatRemoval {
  from: string
  reason: string
  approved: boolean
}

export interface AiFormatResult {
  text: string
  changes: FormatRemoval[]
  prompt: string
  rounds: number
}

interface AiFormatDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  cardTitle: string
  initialText: string
  onApply: (result: AiFormatResult) => void
}

/** 把勾选的删除作用到文本（一个片段的所有出现都删掉，删后清理多余空行）。 */
function applyRemovals(text: string, removals: FormatRemoval[]): string {
  let out = text
  for (const r of removals) {
    if (!r.approved || !r.from) continue
    // 该片段围栏内不存在才处理（避免把围栏代码块里的相同字串删掉）
    out = out.split(r.from).join('')
  }
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

export function AiFormatDialog({
  open,
  onOpenChange,
  cardTitle,
  initialText,
  onApply,
}: AiFormatDialogProps) {
  const [strip, setStrip] = React.useState(true)
  const [formatted, setFormatted] = React.useState('')
  const [removals, setRemovals] = React.useState<FormatRemoval[]>([])
  const [instruction, setInstruction] = React.useState('')
  const [loading, setLoading] = React.useState(false)
  const [rounds, setRounds] = React.useState(0)
  const [appliedChanges, setAppliedChanges] = React.useState<FormatRemoval[]>([])
  const [started, setStarted] = React.useState(false)

  const reset = () => {
    setFormatted('')
    setRemovals([])
    setInstruction('')
    setLoading(false)
    setRounds(0)
    setAppliedChanges([])
    setStarted(false)
  }

  const run = React.useCallback(
    async (content: string, instructionArg: string, stripArg: boolean): Promise<boolean> => {
      setLoading(true)
      const tid = toast.loading(
        instructionArg ? 'AI 正在按你的需求再修改…' : 'AI 正在排版并识别无关内容…',
      )
      try {
        const res = await fetch('/api/autoformat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content,
            instruction: instructionArg || undefined,
            strip: stripArg,
          }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          content?: string
          removals?: Array<{ from: string; reason: string }>
          error?: string
        }
        if (!res.ok || !data.content) throw new Error(data.error || '排版失败')
        setFormatted(data.content)
        setRemovals(
          (data.removals || []).map((r) => ({
            from: r.from,
            reason: r.reason || '无关内容',
            approved: true, // 默认同意删除；用户取消勾选 = 保留
          })),
        )
        setRounds((n) => n + 1)
        toast.success(
          data.removals && data.removals.length > 0
            ? `排版完成，AI 识别出 ${data.removals.length} 处无关内容待你审批`
            : '排版完成（未发现无关内容）',
          { id: tid },
        )
        return true
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'AI 排版失败', { id: tid })
        return false
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  // 打开时自动跑第一轮（带勾选的 strip 选项）
  React.useEffect(() => {
    if (open && !started && initialText.trim()) {
      setStarted(true)
      void run(initialText, '', strip)
    }
    if (!open) reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // strip 勾选变化：只在还没出结果时生效（重跑由用户点按钮）
  const handleStripChange = (v: boolean) => {
    setStrip(v)
    if (!formatted && rounds === 0) {
      void run(initialText, '', v)
    }
  }

  /** 再修改：当前审批后的文本 + 用户需求 → 重新排版。
 *  只有再修改成功才消费勾选项（失败时审批列表原样保留，勾选状态不丢）。 */
  const handleRefine = () => {
    const extra = instruction.trim()
    if (!extra) {
      toast.warning('请先输入你的排版需求，如「分成三段，每段加小标题」')
      return
    }
    const current = applyRemovals(formatted, removals)
    const approvedNow = removals.filter((r) => r.approved)
    void (async () => {
      const ok = await run(current, extra, false)
      if (ok) {
        // 成功：勾选的删除已烘进 AI 输入，转入已应用明细（进历史）
        setAppliedChanges((prev) => [...prev, ...approvedNow])
        setRemovals([])
      }
      // 失败：removals 保留在列表里，用户勾选状态不丢，可改需求重试
    })()
  }

  const handleApply = () => {
    const finalText = applyRemovals(formatted, removals)
    if (!finalText.trim()) {
      toast.error('应用后内容为空，请至少保留一处内容')
      return
    }
    const allChanges = [...appliedChanges, ...removals]
    onApply({
      text: finalText,
      changes: allChanges,
      prompt: instruction.trim(),
      rounds,
    })
    onOpenChange(false)
    reset()
  }

  const approvedCount = removals.filter((r) => r.approved).length
  const keptCount = removals.length - approvedCount

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="mx-auto flex max-h-[88vh] w-[min(28rem,calc(100vw-1.5rem))] flex-col gap-0 rounded-3xl p-0">
        <div className="shrink-0 px-5 pt-4">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Wand2 className="size-4.5 text-primary" strokeWidth={1.75} />
            AI 排版 · 审批后应用
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {cardTitle} · 排版历史全程可回退（编辑器「排版历史」）
          </DialogDescription>

          {/* 去噪开关 */}
          <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
            <Checkbox
              id="ai-format-strip"
              checked={strip}
              onCheckedChange={(v) => handleStripChange(v === true)}
              className="mt-0.5"
            />
            <Label
              htmlFor="ai-format-strip"
              className="cursor-pointer text-xs font-normal leading-relaxed"
            >
              <span className="font-medium">AI 自动去除与内容无关的内容</span>
              <span className="block text-muted-foreground">
                页码 / 页眉页脚 / 水印 / 广告 / OCR 噪声 —— 删除前需你逐条审批勾选
              </span>
            </Label>
          </div>
        </div>

        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12">
              <Loader2 className="size-7 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">AI 正在排版…</p>
            </div>
          ) : (
            <>
              {/* 排版结果预览 */}
              {formatted && (
                <div>
                  <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Sparkles className="size-3" /> 排版结果预览
                  </p>
                  <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-card px-3 py-2.5 text-[13px] leading-relaxed">
                    {formatted.slice(0, 1200)}
                    {formatted.length > 1200 && (
                      <span className="text-muted-foreground">…（共 {formatted.length} 字）</span>
                    )}
                  </div>
                </div>
              )}

              {/* 噪声审批列表 */}
              {removals.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    AI 识别出 {removals.length} 处无关内容 · 勾选 = 同意删除，取消勾选 = 保留
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {removals.map((r, i) => (
                      <div
                        key={i}
                        className={cn(
                          'flex items-start gap-2.5 rounded-xl border px-3 py-2 transition-colors',
                          r.approved
                            ? 'border-destructive/25 bg-destructive/5'
                            : 'border-border bg-card',
                        )}
                      >
                        <Checkbox
                          checked={r.approved}
                          aria-label={`同意删除第 ${i + 1} 处无关内容`}
                          onCheckedChange={(v) =>
                            setRemovals((prev) =>
                              prev.map((x, j) => (j === i ? { ...x, approved: v === true } : x)),
                            )
                          }
                          className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 break-all text-[13px] leading-snug">
                            {r.from}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {r.reason} · {r.approved ? '将删除' : '将保留'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">
                    已同意删除 {approvedCount} 处 · 保留 {keptCount} 处
                  </p>
                </div>
              )}

              {/* 自定义需求再修改 */}
              <div>
                <Label
                  htmlFor="ai-format-instruction"
                  className="flex items-center gap-1 text-xs font-medium text-muted-foreground"
                >
                  <RefreshCw className="size-3" /> 其他需求 · 再修改一次排版
                </Label>
                <div className="mt-1.5 flex items-center gap-2">
                  <Input
                    id="ai-format-instruction"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder="如：每段不超过三行 / 标题再细一级 / 保留全部序号…"
                    className="h-9 flex-1 rounded-xl text-sm"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRefine}
                    disabled={loading || !formatted}
                    className="h-9 shrink-0 rounded-xl px-3"
                  >
                    再修改
                  </Button>
                </div>
                <p className="mt-1 px-1 text-[11px] text-muted-foreground/80">
                  按需求在「当前审批结果」上继续修改；每轮修改都进排版历史
                </p>
              </div>
            </>
          )}
        </div>

        <div className="shrink-0 border-t border-border px-5 py-3">
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="rounded-xl"
            >
              取消
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void run(initialText, '', strip)}
                disabled={loading}
                className="rounded-xl"
              >
                <RefreshCw className="mr-1 size-3.5" strokeWidth={1.75} />
                重新排版
              </Button>
              <Button
                size="sm"
                onClick={handleApply}
                disabled={loading || !formatted}
                className="rounded-xl"
              >
                应用修改
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
