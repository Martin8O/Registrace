import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody } from "@/app/api/_lib/full-edit";
import { lodgingErrorResponse } from "@/app/api/_lib/lodging";
import { logAuditEvent } from "@/lib/audit";
import { toXlsx } from "@/lib/export/xlsx";
import { lodgingExportSchema } from "@/lib/validation/lodging";
import { buildLodgingExport } from "@/modules/lodging/admin";

// POST (invariant 17: filters in the body) — one centre's accommodation
// bookings for a period as XLSX: a sheet of bookings and a sheet of guests.
export async function POST(req: NextRequest) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;
  const read = await readJsonBody(req);
  if ("response" in read) return read.response;
  const parsed = lodgingExportSchema.safeParse(read.body);
  if (!parsed.success) return validationError(parsed.error);
  let built;
  try {
    built = await buildLodgingExport(parsed.data, guard.ctx);
  } catch (err) {
    return lodgingErrorResponse(err);
  }
  // Exporting guests' personal data is audit-worthy.
  await logAuditEvent({
    userId: guard.ctx.userId,
    ip: guard.ctx.ip,
    action: "lodging.export",
    entityType: "LodgingBooking",
    entityId: "export",
    newData: { ...parsed.data, count: built.count },
  });
  const xlsx = await toXlsx(built.sheets);
  return new NextResponse(new Uint8Array(xlsx), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="accommodation-${parsed.data.from}-${parsed.data.to}.xlsx"`,
    },
  });
}
