import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingDecisionSchema } from "@/lib/validation/lodging";
import { decideLodgingBooking } from "@/modules/lodging";

// POST — confirm, reject or cancel a request.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { id } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingDecisionSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return NextResponse.json({ data: await decideLodgingBooking(id, parsed.data, guard.ctx) });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
