// 统一错误出口的单元测试：确认「业务错误原样返回、意外错误不外泄」这两条边界。
import { describe, expect, test } from 'bun:test'
import { ApiError, INTERNAL_MESSAGE, apiFailure, badRequest, notFound, unauthorized } from '@/lib/api-error'

describe('apiFailure', () => {
  test('ApiError 原样透出 message / code / status', async () => {
    const res = apiFailure('t', new ApiError('CONFLICT', '名字重复了', 409))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: '名字重复了', code: 'CONFLICT' })
  })

  test('非 ApiError 只返回固定文案，不泄露原始 message', async () => {
    const boom = new Error('connect ECONNREFUSED 10.0.0.7:5432 — password=hunter2')
    const res = apiFailure('api/test', boom)
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: string; code: string }
    expect(body.error).toBe(INTERNAL_MESSAGE)
    expect(body.code).toBe('INTERNAL')
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED')
    expect(JSON.stringify(body)).not.toContain('hunter2')
  })

  test('字符串/undefined 等非 Error 抛出物也不会被当成文案', async () => {
    for (const thrown of ['some path /home/app/secret.ts', undefined, 42]) {
      const body = (await apiFailure('api/test', thrown).json()) as { error: string }
      expect(body.error).toBe(INTERNAL_MESSAGE)
    }
  })

  test('可指定兜底状态码', async () => {
    expect(apiFailure('t', new Error('x'), 503).status).toBe(503)
  })
})

describe('错误快捷构造', () => {
  test('unauthorized / badRequest / notFound 的码与状态', async () => {
    const u = unauthorized()
    expect([u.code, u.status]).toEqual(['UNAUTHORIZED', 401])
    const b = badRequest('缺少 key')
    expect([b.code, b.status, b.message]).toEqual(['BAD_REQUEST', 400, '缺少 key'])
    const n = notFound()
    expect([n.code, n.status]).toEqual(['NOT_FOUND', 404])
  })
})
