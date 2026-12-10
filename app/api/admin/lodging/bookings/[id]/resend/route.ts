import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { resendLodgingGuestMail } from "@/modules/lodging/admin";

// POST — send the guest the e-mail that matches the request's state now.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ data: await resendLodgingGuestMail(id, guard.ctx) });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
