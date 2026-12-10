import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { lodgingTypeActiveSchema, lodgingTypeSchema } from "@/lib/validation/lodging";
import { setLodgingTypeActive, updateLodgingType } from "@/modules/lodging/settings";

// PUT — edit a type (refused when it would take a live booking's place).
export async function PUT(req: NextRequest, { params }: { params: Promise<{ typeId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { typeId } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingTypeSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    await updateLodgingType(typeId, parsed.data, guard.ctx);
    return NextResponse.json({ data: { id: typeId } });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}

// PATCH — take a type out of the offer, or put it back. Never a hard delete.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ typeId: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const { typeId } = await params;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingTypeActiveSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    await setLodgingTypeActive(typeId, parsed.data.isActive, guard.ctx);
    return NextResponse.json({ data: { id: typeId } });
  } catch (err) {
    return lodgingErrorResponse(err);
  }
}
