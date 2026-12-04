// 每日额度（Anki 的 New / Review 上限）——纯函数，可单测
//
// 背景：dailyNewLimit / dailyReviewLimit 早就写在设置里，但队列从来没读过，
// 相当于「新卡每天 20 张」完全无效。这里把额度计算抽出来，路由只管调用。

export interface DayLog {
  cardId: string
  createdAt: Date
}

export interface Allowance {
  /** 今天已首次学习的卡数 */
  newDone: number
  /** 今天已复习的旧卡数 */
  reviewDone: number
  newRemaining: number
  reviewRemaining: number
  newLimit: number
  reviewLimit: number
}

export function computeDailyAllowance(
  logs: DayLog[],
  limits: { dailyNewLimit: number; dailyReviewLimit: number },
  now: Date = new Date(),
): Allowance {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const dayStart = start.getTime()

  const firstSeen = new Map<string, number>()
  for (const l of logs) {
    const t = l.createdAt.getTime()
    if (!Number.isFinite(t)) continue
    const prev = firstSeen.get(l.cardId)
    if (prev === undefined || t < prev) firstSeen.set(l.cardId, t)
  }

  const today = new Set<string>()
  for (const l of logs) {
    if (l.createdAt.getTime() >= dayStart) today.add(l.cardId)
  }

  let newDone = 0
  let reviewDone = 0
  for (const id of today) {
    const first = firstSeen.get(id) ?? 0
    if (first >= dayStart) newDone += 1
    else reviewDone += 1
  }

  const newLimit = Math.max(0, Math.floor(limits.dailyNewLimit || 0))
  const reviewLimit = Math.max(0, Math.floor(limits.dailyReviewLimit || 0))
  return {
    newDone,
    reviewDone,
    newRemaining: Math.max(0, newLimit - newDone),
    reviewRemaining: Math.max(0, reviewLimit - reviewDone),
    newLimit,
    reviewLimit,
  }
}

/**
 * 按额度裁剪队列（保持传入顺序），超额的条目直接不出现。
 * 返回被裁掉的张数，便于前端提示「今日额度已用完」。
 */
export function applyDailyAllowance<T extends { isNew: boolean }>(
  queue: T[],
  allowance: Pick<Allowance, 'newRemaining' | 'reviewRemaining'>,
): { kept: T[]; hidden: number } {
  let newLeft = allowance.newRemaining
  let reviewLeft = allowance.reviewRemaining
  const kept: T[] = []
  for (const item of queue) {
    if (item.isNew) {
      if (newLeft <= 0) continue
      newLeft -= 1
    } else {
      if (reviewLeft <= 0) continue
      reviewLeft -= 1
    }
    kept.push(item)
  }
  return { kept, hidden: queue.length - kept.length }
}