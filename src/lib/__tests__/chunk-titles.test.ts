import { describe, expect, test } from 'bun:test'
import { cleanTitleLine, fallbackChunkTitle, parseChunkTitles } from '@/lib/chunk-titles'

describe('cleanTitleLine', () => {
  test('去掉序号与引号', () => {
    expect(cleanTitleLine('1. 「春江花月夜」')).toBe('春江花月夜')
    expect(cleanTitleLine('第2块：月下思乡。')).toBe('月下思乡')
  })
  test('压成一行并限长', () => {
    expect(cleanTitleLine('a\nb')).toBe('a b')
    expect(cleanTitleLine('字'.repeat(50)).length).toBe(30)
  })
})

describe('parseChunkTitles', () => {
  test('数量对齐：多了截断，少了补空', () => {
    expect(parseChunkTitles('一\n二\n三', 2)).toEqual(['一', '二'])
    expect(parseChunkTitles('一', 3)).toEqual(['一', '', ''])
  })
  test('空输入返回空串数组', () => {
    expect(parseChunkTitles('', 2)).toEqual(['', ''])
    expect(parseChunkTitles('x', 0)).toEqual([])
  })
})

describe('fallbackChunkTitle', () => {
  test('取第一句并限长', () => {
    expect(fallbackChunkTitle('春江潮水连海平。海上明月共潮生。')).toBe('春江潮水连海平')
    expect(fallbackChunkTitle('')).toBe('')
    expect(fallbackChunkTitle('字'.repeat(40) + '。后面')).toBe('字'.repeat(18) + '…')
  })
})
