import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingPaymentSchema } from "@/lib/validation/lodging";
import { setLodgingPayment } from "@/modules/lodging/admin";

// PUT — paid (and how) or not paid. A separate axis from the booking's status.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { id } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingPaymentSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return NextResponse.json({ data: await setLodgingPayment(id, parsed.data, guard.ctx) });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
