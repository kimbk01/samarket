/**
 * 정보 공유 5단계 B (설계 D6) — 충전 신청 서비스 구분 `serviceDomain` 허용 목록(community·trade)만 저장, 그 외 null.
 * 화면 경로: 상위노출 시트(chargeHref `domain=`) → 충전 화면 → PointChargeForm 본문 `serviceDomain`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserIdStrict: () => auth() }));

let existing: Record<string, unknown> | null = null;
let insertError: { code?: string; message: string } | null = null;
const inserts: Array<Record<string, unknown>> = [];

function sbMock() {
  return {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      Object.assign(q, { select: chain, eq: chain });
      if (table === "point_plans") {
        q.maybeSingle = async () => ({
          data: { id: "plan-1", is_active: true, point_amount: 1000, bonus_amount: 0, payment_amount: 100, rate_version: 1, name_ko: "1000P", name_en: "1000P" },
          error: null,
        });
      } else if (table === "profiles") {
        q.maybeSingle = async () => ({ data: { nickname: "회원" }, error: null });
      } else {
        q.maybeSingle = async () => ({ data: existing, error: null });
        q.insert = (row: Record<string, unknown>) => {
          inserts.push(row);
          return {
            select: () => ({
              maybeSingle: async () =>
                insertError ? { data: null, error: insertError } : { data: { id: "req-new", ...row }, error: null },
            }),
          };
        };
      }
      return q;
    },
  };
}
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => sbMock() }));

import { POST } from "@/app/api/me/points/charge/route";

const req = (body: unknown) =>
  new Request("https://x.test/api/me/points/charge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as never;

beforeEach(() => {
  existing = null;
  insertError = null;
  inserts.length = 0;
  auth.mockResolvedValue({ ok: true, userId: "u1" });
});

const base = { planId: "plan-1", paymentMethod: "manual_confirm", depositorName: "홍" };

describe("POST /api/me/points/charge — serviceDomain whitelist", () => {
  it("community (정보 공유 시트) → service_domain community", async () => {
    const res = await POST(req({ ...base, idempotencyKey: "point_charge:c0000001", serviceDomain: "community" }));
    expect(res.status).toBe(200);
    expect(inserts[0]).toMatchObject({ service_domain: "community" });
  });

  it("trade (거래 시트) → service_domain trade", async () => {
    await POST(req({ ...base, idempotencyKey: "point_charge:t0000001", serviceDomain: "trade" }));
    expect(inserts[0]).toMatchObject({ service_domain: "trade" });
  });

  it("없음·허용 밖 값 → null (지어내지 않음)", async () => {
    await POST(req({ ...base, idempotencyKey: "point_charge:n0000001" }));
    await POST(req({ ...base, idempotencyKey: "point_charge:n0000002", serviceDomain: "store" }));
    await POST(req({ ...base, idempotencyKey: "point_charge:n0000003", serviceDomain: 1 }));
    expect(inserts.map((r) => r.service_domain)).toEqual([null, null, null]);
  });
});

describe("parsePointChargeServiceDomain", () => {
  it("community·trade 만 (대소문자·공백 무시)", async () => {
    const { parsePointChargeServiceDomain } = await import("@/lib/points/point-charge-service-domain");
    expect(parsePointChargeServiceDomain(" Community ")).toBe("community");
    expect(parsePointChargeServiceDomain("trade")).toBe("trade");
    expect(parsePointChargeServiceDomain("")).toBeNull();
    expect(parsePointChargeServiceDomain(null)).toBeNull();
    expect(parsePointChargeServiceDomain("philife")).toBeNull();
  });
});
