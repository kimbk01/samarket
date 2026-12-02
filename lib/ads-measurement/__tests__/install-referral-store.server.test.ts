/**
 * 설치 출처 첫 실행 저장 — 서버 쪽 (docs/audit/install-referral-first-open-design-2026-12-02.md)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sb = vi.hoisted(() => ({ calls: [] as Array<{ op: string; args: unknown[] }>, client: null as unknown }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => sb.client }));

import {
  admitInstallReferralWrite,
  buildInstallReferralRow,
  linkInstallReferral,
  persistInstallReferral,
  resetInstallReferralStoreForTests,
  INSTALL_REFERRAL_WRITES_PER_CLIENT_HOUR,
} from "@/lib/ads-measurement/install-referral-store.server";
import { createInstallKey } from "@/lib/ads-measurement/install-referral-contract";

function chain() {
  const record = (op: string) => (...args: unknown[]) => {
    sb.calls.push({ op, args });
    return builder;
  };
  const builder: Record<string, unknown> = {
    upsert: (...args: unknown[]) => {
      sb.calls.push({ op: "upsert", args });
      return Promise.resolve({ error: null });
    },
    update: record("update"),
    delete: record("delete"),
    eq: record("eq"),
    is: record("is"),
    lt: (...args: unknown[]) => {
      sb.calls.push({ op: "lt", args });
      return Promise.resolve({ error: null });
    },
    then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
  };
  return builder;
}

beforeEach(() => {
  resetInstallReferralStoreForTests();
  sb.calls = [];
  sb.client = { from: (table: string) => (sb.calls.push({ op: "from", args: [table] }), chain()) };
});

const base = { installKey: createInstallKey(), platform: "android" as const, available: true, referrerClickTs: null, installBeginTs: 1796100000, appVersion: "1.3.0 (100)" };

describe("분류 — 기존 단일 정의 그대로", () => {
  it("gclid 있음 = google_ads (값은 저장 안 함)", () => {
    const row = buildInstallReferralRow({ ...base, referrer: "gclid=SECRET123" });
    expect(row.source).toBe("google_ads");
    expect(row.has_gclid).toBe(true);
    expect(JSON.stringify(row)).not.toContain("SECRET123");
    expect(row.install_begin_at).toBe(new Date(1796100000 * 1000).toISOString());
  });

  it("페이스북 앱 리퍼러 = meta · Play 자연 = organic · iOS = ios_unknown", () => {
    expect(buildInstallReferralRow({ ...base, referrer: "utm_source=apps.facebook.com&utm_campaign=fb4a" }).source).toBe("meta");
    expect(buildInstallReferralRow({ ...base, referrer: "utm_source=google-play&utm_medium=organic" }).source).toBe("organic");
    expect(buildInstallReferralRow({ ...base, platform: "ios", available: false, referrer: "" }).source).toBe("ios_unknown");
  });
});

describe("저장 — 처음 값 유지·남용 제한·오래된 미연결 행 정리", () => {
  it("설치 키 충돌은 무시(처음 값 유지) + 시간당 1회 90일 지난 「연결 안 된」 행만 삭제", async () => {
    await persistInstallReferral({ ...base, referrer: "" }, 1_000_000_000_000, "1.2.3.4");
    const upsert = sb.calls.find((c) => c.op === "upsert");
    expect(upsert?.args[1]).toEqual({ onConflict: "install_key", ignoreDuplicates: true });
    const ops = sb.calls.map((c) => c.op);
    expect(ops).toContain("delete");
    expect(sb.calls.find((c) => c.op === "is")?.args).toEqual(["user_id", null]);
    sb.calls = [];
    await persistInstallReferral({ ...base, installKey: createInstallKey(), referrer: "" }, 1_000_000_000_000 + 60_000, "1.2.3.4");
    expect(sb.calls.map((c) => c.op)).not.toContain("delete");
  });

  it("같은 IP 시간당 상한을 넘으면 쓰지 않는다", () => {
    const now = 2_000_000_000_000;
    for (let i = 0; i < INSTALL_REFERRAL_WRITES_PER_CLIENT_HOUR; i++) expect(admitInstallReferralWrite("9.9.9.9", now + i)).toBe(true);
    expect(admitInstallReferralWrite("9.9.9.9", now + 100)).toBe(false);
  });
});

describe("연결 — 비어 있는 행만", () => {
  it("user_id 가 null 인 행만 채운다", async () => {
    const key = createInstallKey();
    await linkInstallReferral(key, "11111111-1111-1111-1111-111111111111", 1_000);
    expect(sb.calls.find((c) => c.op === "update")?.args[0]).toMatchObject({ user_id: "11111111-1111-1111-1111-111111111111" });
    expect(sb.calls.find((c) => c.op === "eq")?.args).toEqual(["install_key", key]);
    expect(sb.calls.find((c) => c.op === "is")?.args).toEqual(["user_id", null]);
  });
});
