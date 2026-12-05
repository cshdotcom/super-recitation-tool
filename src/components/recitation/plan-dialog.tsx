'use client'

import * as React from 'react'

import type { CardData } from '@/lib/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'

interface PlanDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: CardData
  /** 今日已背词数（localStorage）。 */
  progress: number
  onSavePlan: (goal: number) => void
}

// 今日计划（制定 / 查看）
export function PlanDialog({
  open,
  onOpenChange,
  card,
  progress,
  onSavePlan,
}: PlanDialogProps) {
  const [goalDraft, setGoalDraft] = React.useState('10')
  /** 不限：0 表示无限（今天背多少都不封顶）。 */
  const [unlimited, setUnlimited] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      const g = card.plan?.goal ?? 10
      setUnlimited(g <= 0)
      setGoalDraft(g > 0 ? String(g) : '10')
    }
  }, [open, card.plan])

  const goal = card.plan?.goal ?? 10
  const unlimitedNow = goal <= 0
  const pct = unlimitedNow ? 100 : Math.min(100, Math.round((Math.min(progress, goal) / goal) * 100))
  const parsed = unlimited ? 0 : Math.round(Number(goalDraft))
  const valid = unlimited || (Number.isFinite(parsed) && parsed >= 1)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>今日计划</DialogTitle>
          <DialogDescription>设定每日背诵词数目标，坚持每天进步一点</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-2xl bg-muted/60 px-4 py-3.5">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">今日进度</span>
              <span className="text-muted-foreground">
                {unlimitedNow ? `已背 ${progress} 词 · 不限` : `已背 ${Math.min(progress, goal)} / ${goal} 词`}
              </span>
            </div>
            <Progress value={pct} className="mt-2.5 h-2" aria-label="今日背诵进度" />
            <p className="mt-2 text-xs text-muted-foreground">
              {unlimitedNow
                ? '不设上限：今天背多少都算完成，进度条只作参考'
                : progress >= goal
                  ? '🎉 今天的计划已完成，太棒了！'
                  : `还差 ${Math.max(0, goal - progress)} 词完成今日目标`}
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="plan-goal" className="text-sm font-medium">
              每日背诵词数
            </label>
            <Input
              id="plan-goal"
              type="number"
              min={1}
              value={goalDraft}
              disabled={unlimited}
              onChange={(e) => setGoalDraft(e.target.value)}
              className="h-11 rounded-xl disabled:opacity-50"
              placeholder="10"
            />
            <label className="flex items-center gap-2 pt-1 text-[12px] text-muted-foreground">
              <input
                type="checkbox"
                checked={unlimited}
                onChange={(e) => setUnlimited(e.target.checked)}
                className="size-4 accent-emerald-600"
              />
              不限词数（无限，只记录进度不封顶）
            </label>
            <p className="text-[11px] text-muted-foreground">
              揭示一处挖空答案或新增一处挖空记 1 词
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            className="rounded-full bg-primary font-semibold"
            disabled={!valid}
            onClick={() => onSavePlan(parsed)}
          >
            保存计划
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
