import { NextResponse } from "next/server";
import {
  LodgingConflictError,
  LodgingForbiddenError,
  LodgingInvalidError,
  LodgingNoCapacityError,
  LodgingNotFoundError,
  LodgingUnavailableError,
} from "@/modules/lodging";
import { LodgingRuleError } from "@/modules/lodging/settings";

// One mapping from the lodging services' errors to HTTP, shared by every
// lodging route. Unknown errors are rethrown (500, logged by the platform).
//   403 not this admin's centre · 404 missing / lodging not offered
//   409 a rule or a concurrent change refused the write (with the nights in
//       the way, when there are any) · 422 a request outside the centre's rules
// A lock wait or transaction timeout (Prisma P2028 / P2034) is a 503 to retry.
export function lodgingErrorResponse(err: unknown): NextResponse {
  if (err instanceof LodgingForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (err instanceof LodgingNotFoundError || err instanceof LodgingUnavailableError) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (err instanceof LodgingRuleError) {
    return NextResponse.json({ error: err.code, nights: err.nights }, { status: 409 });
  }
  if (err instanceof LodgingNoCapacityError) {
    return NextResponse.json({ error: "no_capacity", shortages: err.shortages }, { status: 409 });
  }
  if (err instanceof LodgingConflictError) return NextResponse.json({ error: err.message }, { status: 409 });
  if (err instanceof LodgingInvalidError) return NextResponse.json({ error: err.problem }, { status: 422 });
  const code = typeof err === "object" && err !== null && "code" in err ? (err as { code: unknown }).code : null;
  if (code === "P2028" || code === "P2034") {
    return NextResponse.json({ error: "busy" }, { status: 503, headers: { "Retry-After": "2" } });
  }
  throw err;
}
