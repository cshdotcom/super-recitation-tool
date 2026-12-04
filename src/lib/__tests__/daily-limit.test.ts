/// <reference types="bun-types" />
// 每日额度：设置里写了 20 张新卡，队列就必须真的只给 20 张。
import { describe, expect, test } from 'bun:test'
import { applyDailyAllowance, computeDailyAllowance } from '@/lib/spaced-repetition/daily-limit'

const NOW = new Date('2026-12-04T20:00:00+08:00')
const at = (h: number, m = 0) => new Date(2026, 11, 4, h, m, 0)
const log = (cardId: string, d: Date) => ({ cardId, createdAt: d })

describe('computeDailyAllowance', () => {
  test('没有记录时额度全满', () => {
    const a = computeDailyAllowance([], { dailyNewLimit: 20, dailyReviewLimit: 200 }, NOW)
    expect(a.newDone).toBe(0)
    expect(a.newRemaining).toBe(20)
    expect(a.reviewRemaining).toBe(200)
  })

  test('首次学习算新卡，之前学过再复习算旧卡', () => {
    const logs = [
      log('a', at(9)), // 今天首次 → 新卡
      log('b', new Date(2026, 11, 1, 10)), // 前几天首次
      log('b', at(10)), // 今天复习 → 旧卡
      log('a', at(11)), // 同卡二次复习，不重复计数
    ]
    const a = computeDailyAllowance(logs, { dailyNewLimit: 5, dailyReviewLimit: 5 }, NOW)
    expect(a.newDone).toBe(1)
    expect(a.reviewDone).toBe(1)
    expect(a.newRemaining).toBe(4)
    expect(a.reviewRemaining).toBe(4)
  })

  test('超额后额度不为负', () => {
    const logs = [log('a', at(8)), log('b', at(9)), log('c', at(10))]
    const a = computeDailyAllowance(logs, { dailyNewLimit: 2, dailyReviewLimit: 1 }, NOW)
    expect(a.newDone).toBe(3)
    expect(a.newRemaining).toBe(0)
    expect(a.reviewRemaining).toBe(1)
  })

  test('昨天的不计入今天', () => {
    const logs = [log('x', new Date(2026, 11, 3, 23, 59))]
    const a = computeDailyAllowance(logs, { dailyNewLimit: 1, dailyReviewLimit: 1 }, NOW)
    expect(a.newDone).toBe(0)
    expect(a.reviewRemaining).toBe(1)
  })
})

describe('applyDailyAllowance', () => {
  const q = [
    { id: 'n1', isNew: true },
    { id: 'n2', isNew: true },
    { id: 'r1', isNew: false },
    { id: 'n3', isNew: true },
    { id: 'r2', isNew: false },
  ]

  test('按类别分别扣额度，保持原顺序', () => {
    const { kept, hidden } = applyDailyAllowance(q, { newRemaining: 1, reviewRemaining: 2 })
    expect(kept.map((x) => x.id)).toEqual(['n1', 'r1', 'r2'])
    expect(hidden).toBe(2)
  })

  test('新卡额度为 0 时只给复习卡', () => {
    const { kept } = applyDailyAllowance(q, { newRemaining: 0, reviewRemaining: 1 })
    expect(kept.map((x) => x.id)).toEqual(['r1'])
  })

  test('额度充足时全保留', () => {
    const { kept, hidden } = applyDailyAllowance(q, { newRemaining: 99, reviewRemaining: 99 })
    expect(kept.length).toBe(q.length)
    expect(hidden).toBe(0)
  })

  test('不修改原数组', () => {
    const snapshot = q.map((x) => x.id)
    applyDailyAllowance(q, { newRemaining: 0, reviewRemaining: 0 })
    expect(q.map((x) => x.id)).toEqual(snapshot)
  })
})