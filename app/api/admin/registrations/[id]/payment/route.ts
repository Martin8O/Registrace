import { NextRequest, NextResponse } from "next/server";
import { requireAdminContext } from "@/app/api/_lib/guard";
import { validationError } from "@/app/api/_lib/http";
import { readJsonBody, fullEditErrorResponse } from "@/app/api/_lib/full-edit";
import { registrationPaymentSchema } from "@/lib/validation";
import { RegistrationCancelledError, setRegistrationPaid } from "@/modules/registrations";

// PUT — the registration overview's quick payment switch (M66): paid (with how)
// or not paid. 400 invalid body, 403 not-owner, 404 missing, 409 changed since
// the page loaded (`registration_changed`) or cancelled (`registration_cancelled`,
// the code the resend endpoint gives the same refusal).
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminContext(req);
  if ("response" in guard) return guard.response;

  const parsed = await readJsonBody(req);
  if ("response" in parsed) return parsed.response;
  const result = registrationPaymentSchema.safeParse(parsed.body);
  if (!result.success) return validationError(result.error);

  const { id } = await params;
  try {
    return NextResponse.json({ data: await setRegistrationPaid(id, result.data, guard.ctx) });
  } catch (err) {
    if (err instanceof RegistrationCancelledError) {
      return NextResponse.json({ error: "Registration is cancelled", code: "registration_cancelled" }, { status: 409 });
    }
    const refused = fullEditErrorResponse(err);
    if (refused) return refused;
    throw err;
  }
}
