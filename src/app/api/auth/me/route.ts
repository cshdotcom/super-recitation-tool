// GET /api/auth/me -> { registered: boolean, account: {id,username,avatar} | null }
// Never 401 — lets the client decide between register and login.
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { apiFailure } from '@/lib/api-error'

export async function GET() {
  try {
    const [account, count] = await Promise.all([
      getSessionUser(),
      db.account.count(),
    ])
    return NextResponse.json({ registered: count > 0, account })
  } catch (err: unknown) {
    return apiFailure('GET /api/auth/me', err)
  }
}
