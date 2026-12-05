/// <reference types="bun-types" />
// TTS 长文分块与缓存键：分块错会让朗读顺序错乱或超长请求被拒。
import { describe, expect, test } from 'bun:test'
import { MAX_CHUNK, mergeAudios, splitTextIntoChunks, ttsCacheHash } from '@/lib/tts-engine'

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

  test('换模型 / 换端点 / 改分片上限都必须换键（防串音）', () => {
    const a = ttsCacheHash('custom', 'alloy', 1, '你好', {
      model: 'tts-1',
      baseURL: 'https://a.example/v1',
      chunkMax: 900,
    })
    expect(
      ttsCacheHash('custom', 'alloy', 1, '你好', {
        model: 'tts-1-hd',
        baseURL: 'https://a.example/v1',
        chunkMax: 900,
      }),
    ).not.toBe(a)
    expect(
      ttsCacheHash('custom', 'alloy', 1, '你好', {
        model: 'tts-1',
        baseURL: 'https://b.example/v1',
        chunkMax: 900,
      }),
    ).not.toBe(a)
    expect(
      ttsCacheHash('custom', 'alloy', 1, '你好', {
        model: 'tts-1',
        baseURL: 'https://a.example/v1',
        chunkMax: 400,
      }),
    ).not.toBe(a)
    // 端点末尾斜杠不影响键
    expect(
      ttsCacheHash('custom', 'alloy', 1, '你好', {
        model: 'tts-1',
        baseURL: 'https://a.example/v1/',
        chunkMax: 900,
      }),
    ).toBe(a)
  })
})

describe('mergeAudios', () => {
  test('空输入返回 null；单段 MP3 原样返回', () => {
    expect(mergeAudios([])).toBeNull()
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00])
    const r = mergeAudios([{ audio: mp3, mime: 'audio/mpeg' }])
    expect(r?.mime).toBe('audio/mpeg')
    expect(Buffer.compare(r!.audio, mp3)).toBe(0)
  })

  test('多段 MP3 顺序拼接', () => {
    const a = Buffer.from([1, 2])
    const b = Buffer.from([3])
    const r = mergeAudios([
      { audio: a, mime: 'audio/mpeg' },
      { audio: b, mime: 'audio/mpeg' },
    ])
    expect([...r!.audio]).toEqual([1, 2, 3])
  })

  test('多段 WAV 拆 PCM 合并成一条合法 WAV（只有一个头）', () => {
    const mk = (samples: number[]) => {
      const pcm = Buffer.alloc(samples.length * 2)
      samples.forEach((v, i) => pcm.writeInt16LE(v, i * 2))
      const h = Buffer.alloc(44)
      h.write('RIFF', 0)
      h.writeUInt32LE(36 + pcm.length, 4)
      h.write('WAVE', 8)
      h.write('fmt ', 12)
      h.writeUInt32LE(16, 16)
      h.writeUInt16LE(1, 20)
      h.writeUInt16LE(1, 22)
      h.writeUInt32LE(24000, 24)
      h.writeUInt32LE(48000, 28)
      h.writeUInt16LE(2, 32)
      h.writeUInt16LE(16, 34)
      h.write('data', 36)
      h.writeUInt32LE(pcm.length, 40)
      return Buffer.concat([h, pcm])
    }
    const r = mergeAudios([
      { audio: mk([1, 2]), mime: 'audio/wav' },
      { audio: mk([3]), mime: 'audio/wav' },
    ])!
    expect(r.mime).toBe('audio/wav')
    expect(r.audio.length).toBe(44 + 3 * 2)
    expect(r.audio.readUInt32LE(40)).toBe(6)
    expect(r.audio.readInt16LE(44)).toBe(1)
    expect(r.audio.readInt16LE(48)).toBe(3)
  })
})