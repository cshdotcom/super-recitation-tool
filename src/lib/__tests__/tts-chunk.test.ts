/// <reference types="bun-types" />
// 长文切片：切错 = 朗读断句怪异 / 少读一段 / 请求超限被拒。
import { describe, expect, test } from 'bun:test'
import {
  BROWSER_CHUNK_MAX,
  TTS_CHUNK_DEFAULT,
  TTS_CHUNK_MAX,
  TTS_CHUNK_MIN,
  clampChunkMax,
  splitSpeechText,
} from '@/lib/tts-chunk'

const norm = (s: string) => s.replace(/[\s\u3000]+/g, '')

describe('clampChunkMax', () => {
  test('越界收敛、非法回落默认', () => {
    expect(clampChunkMax(50)).toBe(TTS_CHUNK_MIN)
    expect(clampChunkMax(99999)).toBe(TTS_CHUNK_MAX)
    expect(clampChunkMax(900)).toBe(900)
    expect(clampChunkMax('abc')).toBe(TTS_CHUNK_DEFAULT)
    expect(clampChunkMax(undefined)).toBe(TTS_CHUNK_DEFAULT)
    expect(clampChunkMax('700')).toBe(700)
  })
})

describe('splitSpeechText', () => {
  test('短文本单块直出', () => {
    expect(splitSpeechText('春眠不觉晓。')).toEqual(['春眠不觉晓。'])
    expect(splitSpeechText('   ')).toEqual([])
  })

  test('默认按空行分块：段落在同一请求里、不跨段硬拼', () => {
    const a = '第一段。'.repeat(40) // 200 字
    const b = '第二段。'.repeat(40)
    const chunks = splitSpeechText(`${a}\n\n${b}`, 300)
    expect(chunks.length).toBe(2)
    expect(chunks[0].startsWith('第一段')).toBe(true)
    expect(chunks[1].startsWith('第二段')).toBe(true)
  })

  test('相邻短段落合并进同一块（少发请求）', () => {
    const chunks = splitSpeechText('甲段。\n\n乙段。\n\n丙段。', 900)
    expect(chunks.length).toBe(1)
    expect(chunks[0]).toContain('乙段')
  })

  test('每块不超过上限', () => {
    const text = Array.from({ length: 20 }, (_, i) => `第${i}段` + '内容。'.repeat(30)).join('\n\n')
    const chunks = splitSpeechText(text, 400)
    expect(chunks.every((c) => c.length <= 400)).toBe(true)
  })

  test('内容不丢：去空白后拼接等于原文', () => {
    const text =
      '春眠不觉晓，处处闻啼鸟。夜来风雨声，花落知多少。\n\n' +
      '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。\n\n' +
      '无标点长串' + '啊'.repeat(500)
    const chunks = splitSpeechText(text, 300)
    expect(norm(chunks.join(''))).toBe(norm(text))
  })

  test('单段超长：先按句切，句子边界保留', () => {
    const para = '第一句。第二句。第三句。'.repeat(30)
    const chunks = splitSpeechText(para, 300)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 300)).toBe(true)
    // 尽量不在句子中间断开
    expect(chunks.slice(0, -1).every((c) => /[。！？]$/.test(c.trim()))).toBe(true)
  })

  test('无标点超长串：硬切但不越界、不丢字', () => {
    const raw = 'a'.repeat(2500)
    const chunks = splitSpeechText(raw, 900)
    expect(chunks.every((c) => c.length <= 900)).toBe(true)
    expect(chunks.join('')).toBe(raw)
  })

  test('浏览器上限常量足够保守', () => {
    expect(BROWSER_CHUNK_MAX).toBeLessThanOrEqual(200)
  })
})