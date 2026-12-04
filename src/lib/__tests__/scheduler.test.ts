/// <reference types="bun-types" />
// 复习队列排序 / 未来负载预测：错了不会崩，只会“该复习的不出现”。
import { describe, expect, test } from 'bun:test'
import { forecast, orderQueue, stateDistribution, type DueCardMeta } from '@/lib/spaced-repetition/scheduler'
import { defaultConfig, mergeConfig } from '@/lib/spaced-repetition/presets'
import { emptyMemory } from '@/lib/spaced-repetition/types'

const NOW = new Date('2026-12-04T08:00:00+08:00')
const DAY = 86_400_000

function card(id: string, nextReviewAt: Date | null, extra: Partial<DueCardMeta> = {}): DueCardMeta {
  return {
    id,
    title: id,
    nextReviewAt,
    memory: emptyMemory(),
    interval: 1,
    lastReviewedAt: null,
    ...extra,
  }
}

describe('orderQueue', () => {
  test('due：新卡最前，其余按到期时间升序', () => {
    const cards = [card('late', new Date(NOW.getTime() + 3 * DAY)), card('new', null), card('early', new Date(NOW.getTime() + DAY))]
    const out = orderQueue(cards, defaultConfig(), NOW).map((c) => c.id)
    expect(out).toEqual(['new', 'early', 'late'])
  })

  test('random：不丢卡也不改集合', () => {
    const cards = [card('a', null), card('b', null), card('c', null)]
    const out = orderQueue(cards, mergeConfig({ reviewOrder: 'random' }), NOW)
    expect(out.map((c) => c.id).sort()).toEqual(['a', 'b', 'c'])
  })

  test('lowR：可提取性最低的排前面', () => {
    const weak = card('weak', new Date(NOW.getTime() - DAY), {
      memory: { ...emptyMemory(), s: 1, lastReviewAt: new Date(NOW.getTime() - 30 * DAY).toISOString() },
    })
    const strong = card('strong', new Date(NOW.getTime() - DAY), {
      memory: { ...emptyMemory(), s: 100, lastReviewAt: new Date(NOW.getTime() - DAY).toISOString() },
    })
    const out = orderQueue([strong, weak], mergeConfig({ reviewOrder: 'lowR' }), NOW).map((c) => c.id)
    expect(out).toEqual(['weak', 'strong'])
  })

  test('不修改传入数组', () => {
    const cards = [card('b', new Date(NOW.getTime() + DAY)), card('a', null)]
    const snapshot = cards.map((c) => c.id)
    orderQueue(cards, defaultConfig(), NOW)
    expect(cards.map((c) => c.id)).toEqual(snapshot)
  })
})

describe('forecast', () => {
  test('桶数量等于天数，且按天分桶', () => {
    const buckets = forecast([card('t', new Date(NOW.getTime() + 2 * DAY))], 5, NOW)
    expect(buckets.length).toBe(5)
    expect(buckets[0].count).toBe(0)
    expect(buckets[2].count).toBe(1)
  })

  test('新卡与已逾期卡都算今天', () => {
    const buckets = forecast([card('new', null), card('overdue', new Date(NOW.getTime() - 5 * DAY))], 3, NOW)
    expect(buckets[0].count).toBe(2)
  })

  test('超出窗口的卡不计入', () => {
    const buckets = forecast([card('far', new Date(NOW.getTime() + 20 * DAY))], 7, NOW)
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(0)
  })
})

describe('stateDistribution', () => {
  test('按记忆状态归类（srsState 存的是 CardMemory JSON）', () => {
    const mem = (state: string) => JSON.stringify({ ...emptyMemory(), state })
    const dist = stateDistribution([
      { srsState: mem('new'), nextReviewAt: null },
      { srsState: mem('review'), nextReviewAt: new Date(NOW.getTime() + DAY) },
      { srsState: mem('review'), nextReviewAt: new Date(NOW.getTime() + DAY) },
      { srsState: 'not-json', nextReviewAt: null },
    ])
    const map = Object.fromEntries(dist.map((d) => [d.state, d.count]))
    expect(map.new).toBe(2)
    expect(map.review).toBe(2)
    expect(dist.reduce((s, d) => s + d.count, 0)).toBe(4)
  })
})
