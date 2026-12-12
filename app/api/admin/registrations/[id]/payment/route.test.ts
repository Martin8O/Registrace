// PUT /api/admin/registrations/[id]/payment — the overview's paid / not-paid
// switch (M66). The service is mocked; this pins the HTTP contract the switch
// reads: the guard first, the body checked, and every refusal as its code.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const h = vi.hoisted(() => ({ guard: vi.fn(), service: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/app/api/_lib/guard", () => ({ requireAdminContext: h.guard }));
vi.mock("@/modules/registrations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/registrations")>()),
  setRegistrationPaid: h.service,
}));

import * as regs from "@/modules/registrations";
import { PUT } from "./route";

const CTX = { userId: "u1", role: "SUPER_ADMIN", centerIds: [], ip: null };
const params = { params: Promise.resolve({ id: "r1" }) };
const body = { paid: true, method: "CASH", expectedUpdatedAt: "2026-12-12T10:00:00.000Z" };
const req = (payload: unknown) =>
  new NextRequest("http://localhost:3000/api/admin/registrations/r1/payment", {
    method: "PUT",
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.guard.mockResolvedValue({ ctx: CTX });
  h.service.mockResolvedValue({ id: "r1", status: "PAID", paymentMethod: "CASH", updatedAt: "2026-12-12T10:01:00.000Z" });
});

describe("PUT /api/admin/registrations/[id]/payment", () => {
  it("answers the guard's refusal and runs nothing; the guard sees the request (CSRF)", async () => {
    h.guard.mockResolvedValue({ response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    const r = req(body);
    expect((await PUT(r, params)).status).toBe(401);
    expect(h.guard).toHaveBeenCalledWith(r);
    expect(h.service).not.toHaveBeenCalled();
  });

  it("refuses paid without a method, and hands a valid body to the service", async () => {
    expect((await PUT(req({ ...body, method: null }), params)).status).toBe(400);
    expect(h.service).not.toHaveBeenCalled();
    const res = await PUT(req(body), params);
    expect(res.status).toBe(200);
    expect(h.service).toHaveBeenCalledWith("r1", body, CTX);
  });

  it("answers each refusal with the code the switch reads", async () => {
    const codeOf = async (err: Error) => {
      h.service.mockRejectedValueOnce(err);
      const res = await PUT(req(body), params);
      return [res.status, ((await res.json()) as { code: string }).code];
    };
    expect(await codeOf(new regs.RegistrationCancelledError())).toEqual([409, "registration_cancelled"]);
    expect(await codeOf(new regs.RegistrationChangedError())).toEqual([409, "registration_changed"]);
    expect(await codeOf(new regs.RegistrationForbiddenError())).toEqual([403, "forbidden"]);
    expect(await codeOf(new regs.RegistrationNotFoundError())).toEqual([404, "not_found"]);
  });
});
