import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { runLodgingDailyJob } from "@/modules/lodging";

// GET /api/cron/lodging — the daily accommodation job Vercel invokes each
// morning (vercel.json → crons): stores EXPIRED on requests whose 24 h hold has
// lapsed and tells their guests, retires unclicked links, and mails each
// centre's admins the requests still waiting. Capacity does not wait for it —
// a lapsed hold frees its place at that instant (derived on read).
//
// Same gate as the event-lifecycle job, and a separate route so one failing job
// never skips the other: bearer `CRON_SECRET` (fail-closed when unset), only
// failed attempts rate-limited, `?dryRun=1` reports without writing or mailing,
// never cached.
export const dynamic = "force-dynamic";

function isAuthorized(req: NextRequest, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[cron] CRON_SECRET is not set — refusing to run lodging");
    return NextResponse.json({ error: "Cron not configured" }, { status: 503 });
  }
  if (!isAuthorized(req, secret)) {
    const limited = enforceRateLimit(req, { bucket: "cron-lodging", limit: 10, windowMs: 60_000 });
    if (limited) return limited;
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const result = await runLodgingDailyJob(new Date(), { dryRun });
  console.info(
    `[cron] lodging${dryRun ? " (dry run)" : ""}: expired ${result.expired.length}, ` +
      `notices failed ${result.noticesFailed.length}, failed ${result.failed.length}, ` +
      `unverified expired ${result.unverifiedExpired}, digests ${result.digests.length}`,
  );
  return NextResponse.json({ data: result });
}
