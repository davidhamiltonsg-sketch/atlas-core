import { authorizeCron } from "@/lib/cron-auth"
import { portfolioOwner } from "@/lib/active-portfolio"
import { updatePaper } from "@/lib/paper-store"

export const maxDuration = 60
export async function GET(req: Request) {
  const denied = authorizeCron(req)
  if (denied) return denied
  const owner = await portfolioOwner("atlas-core")
  if (!owner) return Response.json({ ok: false }, { status: 404 })
  const result = await updatePaper(owner.id)
  return Response.json({ ok: !!result.book.marks.length, notice: result.notice })
}
