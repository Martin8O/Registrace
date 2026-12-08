import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { registrationExportSchema } from "@/lib/validation";
import {
  buildRegistrationExportWorkbook,
  RegistrationEventNotFoundError,
} from "@/modules/registrations";
import { logAuditEvent } from "@/lib/audit";
import { toXlsx } from "@/lib/export/xlsx";

// POST per invariant 17 (export filters in the body, not query params). Admin +
// CSRF guarded (requireAdminContext(req)); role/ownership scoping happens inside
// the service. XLSX-only (exceljs), always scoped to one event; labels localized
// to the requested `lang`. Thin handler (invariant 8) — only serialization here.
export async function POST(req: NextRequest) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;

  const body: unknown = await req.json().catch(() => null);
  const parsed = registrationExportSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const { format, lang, ...filters } = parsed.data;

  // The full workbook: full data, the trimmed selection, plus the kitchen
  // meal-prep and accommodation tables — one sheet each, the event name as title.
  // An eventId outside this admin's scope (or simply unknown) is a 404, the same
  // answer the registration detail gives — not a 200 carrying an empty file.
  let sheets;
  try {
    ({ sheets } = await buildRegistrationExportWorkbook(filters, guard.ctx, lang));
  } catch (err) {
    if (err instanceof RegistrationEventNotFoundError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw err;
  }

  // Exporting registrant PII is audit-worthy (who pulled what, when) — best-effort.
  await logAuditEvent({
    userId: guard.ctx.userId,
    ip: guard.ctx.ip,
    action: "registration.export",
    entityType: "Registration",
    entityId: "export",
    // Counted on the full-data sheet (always last): the selection sheet now ends
    // with a totals row, which is not a registration.
    newData: { format, lang, count: sheets.at(-1)?.rows.length ?? 0, filters },
  });

  // Filename date = today in Europe/Prague (en-CA → YYYY-MM-DD).
  const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(
    new Date(),
  );
  const xlsx = await toXlsx(sheets);
  return new NextResponse(new Uint8Array(xlsx), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="registrations-${stamp}.xlsx"`,
    },
  });
}
