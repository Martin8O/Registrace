import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingNotifySchema } from "@/lib/validation/lodging";
import { setLodgingNotify } from "@/modules/lodging/settings";

// PUT — whether one admin of the centre gets its new-request e-mails.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ centerId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { centerId } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingNotifySchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    await setLodgingNotify(centerId, parsed.data, guard.ctx);
    return NextResponse.json({ data: { centerId } });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
