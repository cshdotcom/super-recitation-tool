// Next.js 启动钩子：只在 Node 运行时（生产服务器 / node server.js）跑一次首启建库。
// Edge 运行时没有 fs 与 Prisma，必须跳过。
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { ensureDatabaseSchema } = await import('@/lib/db-bootstrap')
  try {
    await ensureDatabaseSchema()
  } catch (err) {
    // 建库失败不阻断启动：页面与登录页仍可访问，错误留给日志
    console.error('[instrumentation] 数据库初始化失败：', err)
  }
}
