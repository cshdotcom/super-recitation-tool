/// <reference types="bun-types" />
// FSRS / SM-2 引擎：算错不会崩，只会「今天该来的卡不来、该难的卡不难」。
import { describe, expect, test } from 'bun:test'
import {
  computeReview,
  elapsedDays,
  isValidAlgType,
  previewCard,
  resolveConfig,
  retrievability,
} from '@/lib/spaced-repetition/engine'
import { defaultConfig } from '@/lib/spaced-repetition/presets'
import { emptyMemory } from '@/lib/spaced-repetition/types'

const NOW = new Date('2026-12-04T10:00:00+08:00')
const DAY = 86_400_000

describe('retrievability', () => {
  test('刚复习过接近 1，越久越低，且始终落在 0..1', () => {
    expect(retrievability(10, 0)).toBe(1)
    expect(retrievability(10, 10)).toBeLessThan(retrievability(10, 1))
    expect(retrievability(10, 100000)).toBeGreaterThanOrEqual(0)
    expect(retrievability(0, 5)).toBe(0)
  })

  test('稳定性越高衰减越慢', () => {
    expect(retrievability(100, 10)).toBeGreaterThan(retrievability(10, 10))
  })
})

describe('elapsedDays', () => {
  test('无历史按 0 天，未来时间不为负', () => {
    expect(elapsedDays(emptyMemory(), NOW)).toBe(0)
    expect(elapsedDays({ ...emptyMemory(), lastReviewAt: new Date(NOW.getTime() + 5 * DAY).toISOString() }, NOW)).toBe(0)
    expect(elapsedDays({ ...emptyMemory(), lastReviewAt: new Date(NOW.getTime() - 3 * DAY).toISOString() }, NOW)).toBeCloseTo(3, 5)
  })
})

describe('computeReview (fsrs)', () => {
  const cfg = defaultConfig()
  const base = { memory: emptyMemory(), config: cfg, algorithm: 'fsrs' as const, now: NOW }

  test('新卡 good：进入学习步骤，排到未来，reps 记 1', () => {
    const r = computeReview({ ...base, grade: 'good' })
    expect(r.nextReviewAt.getTime()).toBeGreaterThan(NOW.getTime())
    expect(r.interval).toBeGreaterThan(0)
    // 新卡按 learningSteps 走：good 从第 0 步推进到第 1 步（10 分钟），尚未毕业
    expect(r.memory.state).toBe('learning')
    expect(r.memory.step).toBe(1)
    expect(r.interval).toBeCloseTo(10 / 1440, 6)
  })

  test('已进入复习阶段的卡 good 后间隔按天增长', () => {
    const reviewCard = {
      ...emptyMemory(),
      s: 10,
      d: 5,
      reps: 3,
      state: 'review' as const,
      lastReviewAt: new Date(NOW.getTime() - 10 * DAY).toISOString(),
    }
    const r = computeReview({ ...base, memory: reviewCard, grade: 'good' })
    expect(r.interval).toBeGreaterThanOrEqual(1)
    expect(r.memory.s).toBeGreaterThan(10)
    expect(r.memory.reps).toBe(4)
  })

  test('即时复习（R≈1）不加稳定度，这是 FSRS 的设计而非缺陷', () => {
    const reviewCard = { ...emptyMemory(), s: 10, d: 5, reps: 3, state: 'review' as const, lastReviewAt: NOW.toISOString() }
    const r = computeReview({ ...base, memory: reviewCard, grade: 'good' })
    expect(r.memory.s).toBeCloseTo(10, 5)
  })

  test('easy 间隔不短于 good，again 不复读旧间隔', () => {
    const good = computeReview({ ...base, grade: 'good' })
    const easy = computeReview({ ...base, grade: 'easy' })
    const again = computeReview({ ...base, grade: 'again' })
    expect(easy.interval).toBeGreaterThanOrEqual(good.interval)
    expect(again.interval).toBeLessThanOrEqual(good.interval)
    expect(again.nextReviewAt.getTime()).toBeGreaterThanOrEqual(NOW.getTime())
  })

  test('间隔不超过 maxInterval', () => {
    const cfg2 = { ...cfg, maxInterval: 5 }
    const r = computeReview({
      ...base,
      memory: { ...emptyMemory(), s: 500, reps: 8 },
      config: cfg2,
      grade: 'easy',
    })
    expect(r.interval).toBeLessThanOrEqual(5)
  })

  test('SM-2 / fixed / simple 各自能出结果', () => {
    for (const algorithm of ['sm2', 'fixed', 'simple'] as const) {
      const r = computeReview({ ...base, algorithm, grade: 'good', ease: 2.5 })
      expect(r.interval).toBeGreaterThanOrEqual(1)
      expect(Number.isFinite(r.interval)).toBe(true)
    }
  })

  test('custom 公式非法时不抛异常', () => {
    const r = computeReview({
      ...base,
      algorithm: 'custom',
      grade: 'good',
      config: { ...cfg, customExpr: { stability: 'S *', difficulty: 'bad(', interval: '%%' } },
    })
    expect(Number.isFinite(r.interval)).toBe(true)
    expect(r.interval).toBeGreaterThanOrEqual(1)
  })
})

describe('previewCard', () => {
  test('四档预览齐全且 easy 最久', () => {
    const p = previewCard(emptyMemory(), defaultConfig(), 'fsrs', NOW)
    expect(p.grades.map((g) => g.grade)).toEqual(['again', 'hard', 'good', 'easy'])
    expect(p.grades[3].interval).toBeGreaterThanOrEqual(p.grades[0].interval)
    expect(p.rCurve.length).toBeGreaterThan(1)
    expect(p.current.r).toBeGreaterThanOrEqual(0)
  })
})

describe('resolveConfig', () => {
  test('无单卡设置时用全局', () => {
    const r = resolveConfig('fsrs', defaultConfig(), null, undefined)
    expect(r.algorithm).toBe('fsrs')
    expect(r.sourceChain.length).toBe(1)
  })

  test('单卡覆盖生效并记录来源链', () => {
    const r = resolveConfig('fsrs', defaultConfig(), 'sm2', JSON.stringify({ maxInterval: 30 }))
    expect(r.algorithm).toBe('sm2')
    expect(r.config.maxInterval).toBe(30)
    expect(r.sourceChain.map((s) => s.scope)).toEqual(['global', 'card'])
  })

  test('非法算法名忽略覆盖，坏 JSON 不崩', () => {
    const r = resolveConfig('fsrs', defaultConfig(), 'nope', '{坏json' as string)
    expect(r.algorithm).toBe('fsrs')
    expect(isValidAlgType('fsrs')).toBe(true)
    expect(isValidAlgType('nope')).toBe(false)
  })
})