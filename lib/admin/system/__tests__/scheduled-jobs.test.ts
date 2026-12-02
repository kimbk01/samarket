import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { ADMIN_SCHEDULED_JOBS } from "@/lib/admin/system/scheduled-jobs.server";
import { ADMIN_SCHEDULED_JOB_NAME_KEYS, describeCronSchedulePht } from "@/lib/admin/system/scheduled-jobs";

describe("시스템 상태 예약 작업 (감사 v3 6-2)", () => {
  it("vercel.json crons 와 같은 목록", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    expect(ADMIN_SCHEDULED_JOBS).toEqual(vercel.crons.map((c) => ({ path: c.path, schedule: c.schedule })));
  });

  it("모든 예약 작업에 운영자용 이름 키가 있다", () => {
    for (const j of ADMIN_SCHEDULED_JOBS) expect(ADMIN_SCHEDULED_JOB_NAME_KEYS[j.path], j.path).toBeTruthy();
  });

  it("화면은 vercel.json 을 불러오지 않는다 (서버 응답 crons 만)", () => {
    const page = readFileSync(join(process.cwd(), "components/admin/system/AdminRuntimeHealthPage.tsx"), "utf8");
    const pure = readFileSync(join(process.cwd(), "lib/admin/system/scheduled-jobs.ts"), "utf8");
    expect(page).not.toContain("scheduled-jobs.server");
    expect(pure).not.toContain("vercel.json\"");
    expect(pure).not.toMatch(/import .*vercel\.json/);
  });

  it("주기를 필리핀 시간 말로 바꾼다", () => {
    expect(describeCronSchedulePht("* * * * *")).toEqual({ key: "admin_runtime_cron_every_minute" });
    expect(describeCronSchedulePht("*/5 * * * *")).toEqual({ key: "admin_runtime_cron_every_n_minutes", vars: { n: 5 } });
    expect(describeCronSchedulePht("7 * * * *")).toEqual({ key: "admin_runtime_cron_hourly_at", vars: { minute: "07" } });
    expect(describeCronSchedulePht("17 */6 * * *")).toEqual({
      key: "admin_runtime_cron_every_n_hours",
      vars: { n: 6, minute: "17" },
    });
    // 01:00 UTC = 09:00 PHT · 19:00 UTC = 03:00 PHT
    expect(describeCronSchedulePht("0 1 * * *")).toEqual({ key: "admin_runtime_cron_daily_at", vars: { time: "09:00" } });
    expect(describeCronSchedulePht("0 19 * * *")).toEqual({ key: "admin_runtime_cron_daily_at", vars: { time: "03:00" } });
    expect(describeCronSchedulePht("0 0 1 * *")).toEqual({ raw: "0 0 1 * *" });
  });
});
