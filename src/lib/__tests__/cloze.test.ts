/// <reference types="bun-types" />
// 挖空核心：出现位置语义（legacy 全挖 vs occ 定点挖）、tokenize 覆盖全文
import { describe, expect, test } from 'bun:test'
import {
  computeBlankRanges,
  countTextOccurrences,
  levenshtein,
  normKeywordEntries,
  occAt,
  ruleCloze,
  similarity,
  splitCharTokens,
  tokenize,
  toggleOccurrence,
} from '@/lib/cloze'

describe('occAt', () => {
  const content = '春风又绿江南岸，江南好'
  test('定位第 0 / 第 1 次出现', () => {
    expect(occAt(content, '江南', 4)).toBe(0)
    expect(occAt(content, '江南', 8)).toBe(1)
  })
  test('起点对不上词返回 -1', () => {
    expect(occAt(content, '江南', 0)).toBe(-1)
    expect(occAt(content, '', 0)).toBe(-1)
  })
})

describe('computeBlankRanges', () => {
  test('legacy 字符串条目挖掉全部出现', () => {
    const r = computeBlankRanges('a b a b a', ['a'])
    expect(r.map((x) => x.start)).toEqual([0, 4, 8])
  })

  test('occ 定点只挖指定那一次，其余保持原样', () => {
    const content = '炸鸡和炸酱面'
    const only1 = computeBlankRanges(content, [{ t: '炸', occ: 1 }])
    expect(only1.length).toBe(1)
    expect(only1[0].start).toBe(3)
  })

  test('长词优先，不会被短词切碎', () => {
    const r = computeBlankRanges('abcabc', ['ab', 'abc'])
    expect(r.every((x) => x.text === 'abc')).toBe(true)
    expect(r.length).toBe(2)
  })

  test('空内容或空关键词返回空数组', () => {
    expect(computeBlankRanges('', ['a'])).toEqual([])
    expect(computeBlankRanges('abc', [])).toEqual([])
  })
})

describe('tokenize', () => {
  test('片段拼接后等于原文（不丢字不重复）', () => {
    const content = '窗前明月光，疑是地上霜。'
    const segs = tokenize(content, ['明月光', '地上霜'])
    expect(segs.map((s) => s.text).join('')).toBe(content)
    expect(segs.filter((s) => s.isBlank).map((s) => s.text)).toEqual(['明月光', '地上霜'])
  })

  test('没有关键词时整体一段非挖空', () => {
    const segs = tokenize('abc', [])
    expect(segs).toEqual([{ text: 'abc', isBlank: false }])
  })
})

describe('normKeywordEntries', () => {
  test('容错非法 JSON 结构', () => {
    expect(normKeywordEntries(null)).toEqual([])
    expect(normKeywordEntries([' a ', '', 3, { t: 'b', occ: '2' }, { t: '  ' }])).toEqual([
      'a',
      { t: 'b', occ: 2 },
    ])
  })
})

describe('toggleOccurrence', () => {
  test('点第二次取消该次挖空', () => {
    const content = '天苍苍，野茫茫'
    const once = toggleOccurrence([], '苍', 1, content)
    expect(computeBlankRanges(content, once).length).toBe(1)
    const twice = toggleOccurrence(once, '苍', 1, content)
    expect(computeBlankRanges(content, twice).length).toBe(0)
  })
})

describe('countTextOccurrences / levenshtein / similarity', () => {
  test('出现次数统计', () => {
    expect(countTextOccurrences('啊啊啊', '啊')).toBe(3)
    expect(countTextOccurrences('abc', '')).toBe(0)
  })
  test('编辑距离', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3)
    expect(levenshtein('', 'abc')).toBe(3)
    expect(levenshtein('同', '同')).toBe(0)
  })
  test('相似度：相同为 1，完全不同接近 0', () => {
    expect(similarity('春眠不觉晓', '春眠不觉晓')).toBe(1)
    expect(similarity('春眠不觉晓', '春眠不觉晓啊')).toBeGreaterThan(0.8)
    expect(similarity('', '')).toBe(1)
  })
})

describe('ruleCloze', () => {
  test('step<2 不挖空', () => {
    expect(ruleCloze('春眠不觉晓', 1)).toEqual([])
  })
  test('每 step 个字挖一个，且条目为定点条目', () => {
    const entries = ruleCloze('春眠不觉晓处处闻啼鸟', 3)
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every((e) => typeof e === 'object' && e.occ >= 0)).toBe(true)
  })
})

describe('splitCharTokens', () => {
  test('中文按字切，英文数字按词切', () => {
    const toks = splitCharTokens('我爱AI 2026')
    expect(toks.map((t) => t.text)).toContain('爱')
    expect(toks.map((t) => t.text)).toContain('AI')
    expect(toks.map((t) => t.text)).toContain('2026')
  })
})