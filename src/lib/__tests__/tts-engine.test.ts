/// <reference types="bun-types" />
// TTS 长文分块与缓存键：分块错会让朗读顺序错乱或超长请求被拒。
import { describe, expect, test } from 'bun:test'
import { MAX_CHUNK, splitTextIntoChunks, ttsCacheHash } from '@/lib/tts-engine'

describe('splitTextIntoChunks', () => {
  test('短文本原样返回单块', () => {
    expect(splitTextIntoChunks('你好')).toEqual(['你好'])
  })

  test('每块都不超过上限', () => {
    const text = '这是一句测试文本。'.repeat(400)
    const chunks = splitTextIntoChunks(text, 200)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 200)).toBe(true)
  })

  test('拼接后内容不丢（按空白归一化比较）', () => {
    const text = '春眠不觉晓。处处闻啼鸟。夜来风雨声。花落知多少。'.repeat(60)
    const chunks = splitTextIntoChunks(text, 120)
    const norm = (s: string) => s.replace(/\s+/g, '')
    expect(norm(chunks.join(''))).toBe(norm(text))
  })

  test('没有标点的超长串按长度硬切，不返回空块', () => {
    const text = 'a'.repeat(2500)
    const chunks = splitTextIntoChunks(text, 900)
    expect(chunks.every((c) => c.length > 0 && c.length <= 900)).toBe(true)
    expect(chunks.join('')).toBe(text)
  })

  test('默认上限为 MAX_CHUNK', () => {
    const text = '啊'.repeat(MAX_CHUNK + 10)
    expect(splitTextIntoChunks(text).every((c) => c.length <= MAX_CHUNK)).toBe(true)
  })
})

describe('ttsCacheHash', () => {
  test('同参数稳定，换音色/语速/文本/引擎都变', () => {
    const a = ttsCacheHash('zai', 'tongtong', 1, '你好')
    expect(ttsCacheHash('zai', 'tongtong', 1, '你好')).toBe(a)
    expect(ttsCacheHash('zai', 'xiaoxiao', 1, '你好')).not.toBe(a)
    expect(ttsCacheHash('zai', 'tongtong', 1.2, '你好')).not.toBe(a)
    expect(ttsCacheHash('zai', 'tongtong', 1, '你好啊')).not.toBe(a)
    expect(ttsCacheHash('custom', 'tongtong', 1, '你好')).not.toBe(a)
  })

  test('语速按两位小数归一：1 与 1.001 同键', () => {
    expect(ttsCacheHash('zai', 'v', 1, 'x')).toBe(ttsCacheHash('zai', 'v', 1.001, 'x'))
  })
})