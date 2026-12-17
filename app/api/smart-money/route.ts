import { NextRequest, NextResponse } from 'next/server'
import { fetchSmartMoneyFeed } from '@/lib/smart-money'
import { getSession } from '@/lib/session'

export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const sourcesParam = searchParams.get('sources')
  const sources = sourcesParam
    ? (sourcesParam.split(',') as Array<'congress' | 'insider' | 'influencer'>)
    : (['congress', 'insider', 'influencer'] as Array<'congress' | 'insider' | 'influencer'>)
  const daysBack  = parseInt(searchParams.get('daysBack') ?? '90', 10)
  const atlasOnly = searchParams.get('atlasOnly') === 'true'

  try {
    const data = await fetchSmartMoneyFeed({
      sources, daysBack, atlasOnly,
      apiKey: process.env.FINNHUB_API_KEY,
    })
    return NextResponse.json(data, {
      // Signed-in content: a shared cache must never serve it to anonymous callers.
      headers: { 'Cache-Control': 'private, max-age=3600' },
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
