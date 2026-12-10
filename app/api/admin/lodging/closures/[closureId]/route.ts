import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { removeLodgingClosure } from "@/modules/lodging/settings";

// DELETE — re-open a closed period (soft delete).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ closureId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { closureId } = await params;
  try {
    await removeLodgingClosure(closureId, guard.ctx);
    return NextResponse.json({ data: { id: closureId } });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
