import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingClosureSchema } from "@/lib/validation/lodging";
import { addLodgingClosure } from "@/modules/lodging/settings";

// POST — close a period (whole centre, a whole type, or some of its beds/units).
export async function POST(req: NextRequest, { params }: { params: Promise<{ centerId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { centerId } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingClosureSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const created = await addLodgingClosure(centerId, parsed.data, guard.ctx);
    return NextResponse.json({ data: created }, { status: 201 });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
