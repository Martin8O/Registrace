import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingSettingsSchema } from "@/lib/validation/lodging";
import { updateLodgingSettings } from "@/modules/lodging/settings";

// PUT — a centre's lodging switch, maximum nights and info texts.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ centerId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { centerId } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingSettingsSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    await updateLodgingSettings(centerId, parsed.data, guard.ctx);
    return NextResponse.json({ data: { centerId } });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
