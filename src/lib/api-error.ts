// 统一的服务端错误出口。
//
// 背景：早期每个 route 都写 `catch (err) { return NextResponse.json({ error: msg }, { status: 500 }) }`，
// 把内部异常字符串（Prisma 报错、文件路径、上游返回）原样送给浏览器，既泄露实现细节，
// 也让前端无法区分「用户能自己处理的错」和「服务端炸了」。
//
// 规则：
//   - 预期内的错误 → 抛 ApiError（带 code 与中文 message、HTTP status），由 apiFailure 原样返回；
//   - 预期外的错误 → 只在服务端 console.error 落日志（含 scope 与原始堆栈），
//     返回固定文案 + INTERNAL 码，绝不外泄 message。
//
// 客户端拿到的形状始终是 { error: string, code: string }，apiFetch（src/lib/api.ts）据此抛出 ApiError。
import { NextResponse } from 'next/server'

/** 可安全展示给前端的业务错误。 */
export class ApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

/** 预期外错误的统一文案——不透出任何内部细节。 */
export const INTERNAL_MESSAGE = '服务暂时不可用，请稍后重试'

export interface ErrorBody {
  error: string
  code: string
}

/**
 * 把 catch 到的任意异常收敛成对外的 JSON 响应。
 * @param scope 出错位置，形如 'POST /api/cards'，只进日志不出网
 * @param err catch 到的异常
 * @param status ApiError 之外的兜底状态码，默认 500
 */
export function apiFailure(scope: string, err: unknown, status = 500): NextResponse<ErrorBody> {
  if (err instanceof ApiError) {
    // 业务错误是设计好的返回值，不算异常，不打堆栈
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
  }
  console.error(`[${scope}] failed:`, err)
  return NextResponse.json({ error: INTERNAL_MESSAGE, code: 'INTERNAL' }, { status })
}

/** 常见业务错误的快捷构造。 */
export const unauthorized = () => new ApiError('UNAUTHORIZED', '未登录', 401)
export const badRequest = (message: string, code = 'BAD_REQUEST') => new ApiError(code, message, 400)
export const notFound = (message = '资源不存在') => new ApiError('NOT_FOUND', message, 404)
export const tooLarge = (message: string) => new ApiError('PAYLOAD_TOO_LARGE', message, 413)
