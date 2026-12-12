// lib/audit — DB audit log writer (P4). Records every admin write operation to
// the AuditLog table (provisioned ahead of time; P4 adds the `ip` column + these
// writes). Best-effort / non-blocking: a failure here must NEVER roll back or
// fail the business operation (same spirit as invariant 6 / email), so errors are
// logged and swallowed. Call AFTER the business write commits.
//
// One figure is read back from these rows: how much an unpaid registration has
// already paid (lib/utils/paidBefore). A lost row there means the payment desk
// is shown the whole total again.
//
// AuditLog rows are append-only — never mutated or deleted. Each row carries
// its author's e-mail as well as their id: removing an admin deletes their User
// row (userId goes null), and without the e-mail every change they made would
// read as a system write.

import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma";

// The set of audited actions. Events + registrations were the P4 spec; centre +
// user management were added on iteration (those admin writes are at least as
// security-sensitive — creating/removing admins, (de)activating centres).
export type AuditAction =
  | "event.create"
  | "event.update"
  | "event.status_change"
  | "registration.update"
  | "registration.status_change"
  | "registration.full_update"
  | "registration.export"
  | "email.resend"
  | "center.create"
  | "center.update"
  | "center.activate"
  | "center.deactivate"
  | "user.invite"
  | "user.update"
  | "user.remove"
  | "user.password_reset"
  | "lodging.verify"
  | "lodging.expire"
  | "lodging.confirm"
  | "lodging.reject"
  | "lodging.cancel"
  | "lodging.settings"
  | "lodging.type"
  | "lodging.closure"
  | "lodging.notify"
  | "lodging.update"
  | "lodging.payment"
  | "lodging.resend"
  | "lodging.export";

export type AuditParams = {
  userId: string | null; // actor (= Supabase auth uuid / User.id); null only for system writes
  ip?: string | null;
  action: AuditAction;
  entityType: string; // "Event" | "Registration"
  entityId: string;
  oldData?: unknown; // pre-image (null for creates)
  newData?: unknown; // post-image / applied changes
};

function asJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined || value === null ? undefined : (value as Prisma.InputJsonValue);
}

// The author's e-mail is a courtesy for reading the log later; failing to look
// it up must not cost the row itself, which still carries the author's id.
async function actorEmailOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const actor = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    return actor?.email ?? null;
  } catch (err) {
    console.error(`[audit] could not look up the author ${userId}`, err);
    return null;
  }
}

export async function logAuditEvent(params: AuditParams): Promise<void> {
  const actorEmail = await actorEmailOf(params.userId);
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId,
        actorEmail,
        ip: params.ip ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        oldData: asJson(params.oldData),
        newData: asJson(params.newData),
      },
    });
  } catch (err) {
    console.error(
      `[audit] failed to record ${params.action} on ${params.entityType}:${params.entityId}`,
      err,
    );
  }
}

// One row of the audit log, shaped for the admin read surface (the SUPER_ADMIN
// API + the Logs page both use this — single source of truth).
export type AuditLogRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  actorEmail: string | null;
  ip: string | null;
  oldData: unknown;
  newData: unknown;
  createdAt: string; // UTC ISO (formatted to Europe/Prague in the UI)
};

// The most recent audit entries, newest first, with the actor email joined —
// or, for an admin removed since, the e-mail stored on the row.
// SUPER_ADMIN-only is enforced by the callers (the API route + the page guard);
// append-only table — this is read-only.
export async function listAuditLogs(limit = 200): Promise<AuditLogRow[]> {
  const rows = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { email: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    actorId: r.userId,
    actorEmail: r.user?.email ?? r.actorEmail ?? null,
    ip: r.ip,
    oldData: r.oldData,
    newData: r.newData,
    createdAt: r.createdAt.toISOString(),
  }));
}
