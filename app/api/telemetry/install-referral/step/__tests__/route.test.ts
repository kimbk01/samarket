import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/ads-measurement/install-referral-store.server", () => ({ recordInstallFunnelStep: record }));

import { POST } from "@/app/api/telemetry/install-referral/step/route";
import { createInstallKey } from "@/lib/ads-measurement/install-referral-contract";

const req = (body: string, ip = "9.9.9.9") =>
  new Request("https://samarket.vercel.app/api/telemetry/install-referral/step", {
    method: "POST",
    body,
    headers: { "x-forwarded-for": `${ip}, 10.0.0.1` },
  });

beforeEach(() => record.mockClear());

describe("/api/telemetry/install-referral/step — 항상 204, 바른 본문만 기록", () => {
  it("바른 본문 → 기록(첫 번째 IP 를 제한 키로)", async () => {
    const key = createInstallKey();
    const res = await POST(req(JSON.stringify({ install_key: key, step: "login_start", detail: "google" })));
    expect(res.status).toBe(204);
    expect(record).toHaveBeenCalledWith({ installKey: key, step: "login_start", detail: "google" }, expect.any(Number), "9.9.9.9");
  });

  it("JSON 오류·256자 초과·허용 밖 단계 → 기록 없음, 204", async () => {
    for (const body of ["{bad", "x".repeat(300), JSON.stringify({ install_key: createInstallKey(), step: "nope" }), ""]) {
      const res = await POST(req(body));
      expect(res.status).toBe(204);
    }
    expect(record).not.toHaveBeenCalled();
  });
});
