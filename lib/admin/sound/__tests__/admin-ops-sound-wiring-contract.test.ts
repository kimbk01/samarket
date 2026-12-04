/**
 * 관리자 운영 알림음 연결 계약 — 감사 SD1~SD14 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 * 회원 소리 공유 파일(판정·엔진·잠금 해제·리더)은 본문을 바꾸지 않고, 관리자만 새 모듈을 쓴다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isAdminSoundEligible } from "@/lib/notifications/admin-notification-sound-policy";
import { isAdminPathname } from "@/components/notifications/NotificationSoundLeaderBootstrap";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(path.join(process.cwd(), dir))) {
    const rel = `${dir}/${name}`;
    const st = fs.statSync(path.join(process.cwd(), rel));
    if (st.isDirectory()) out.push(...listFiles(rel));
    else if (/\.(ts|tsx)$/.test(name) && !rel.includes("__tests__")) out.push(rel);
  }
  return out;
}

describe("admin ops sound wiring", () => {
  it("관리자 화면은 회원 GATE 2 관리자 진입(ingestAdminRowSound)을 쓰지 않는다", () => {
    const users = listFiles("components/admin").filter((f) => read(f).includes("ingestAdminRowSound"));
    expect(users).toEqual([]);
  });

  it("실시간 연결: 관리자 판정 · 담당 탭 · 중계 · 행 상태 비교", () => {
    const provider = read("components/admin/store-points/AdminStorePointPendingProvider.tsx");
    expect(provider).toContain("ingestAdminOpsSound");
    expect(provider).toContain("subscribeAdminOpsLeader");
    expect(provider).toContain("openAdminOpsRelay");
    /** 재감사 v2 §6-2 — 행 상태 기억은 탭 단위 한 벌 */
    expect(provider).toContain("sharedOpsStatusTracker()");
    expect(provider).not.toContain("createOpsStatusTracker()");
    expect(provider).toContain("[refresh, realtimeMeRetryTick, opsLeader]");
    /** 담당이 아닌 탭은 채널을 구독하지 않고 중계만 받는다 */
    expect(provider).toMatch(/if \(!leaderMode\) \{\s*traceAdminSound\("RT_SUBSCRIBE", \{ status: "RELAY_FOLLOWER" \}\);\s*return;/);
    /** 중계로 받은 신호는 소리 판정에서 「담당 아님」 (재감사 4) */
    expect(provider).toContain("runAsRelayedAdminOpsSignal(() => route(msg.payload as never))");
    /** §5-1 — 실시간 신호 새로 읽기는 담당 탭만 */
    expect(provider).toContain("if (!leaderMode || handoff) return;");
    /** 담당 판정 전에는 실시간 효과를 돌리지 않는다 (재감사 5) */
    expect(provider).toContain("if (opsLeader === null) return;");
  });

  it("셸에 「알림음 켜기」 띠가 붙고, 잠금 해제는 소리 없는 AudioContext.resume 뿐", () => {
    expect(read("components/admin/shell/AdminPlatformShell.tsx")).toContain("<AdminOpsSoundBanner />");
    const player = read("lib/admin/sound/admin-sound-player.ts");
    const unlockBody = player.slice(player.indexOf("export async function unlockAdminSound"), player.indexOf("function decode("));
    expect(unlockBody).toContain("resume()");
    expect(unlockBody).not.toContain("resolveNotificationSound");
    expect(unlockBody).not.toContain("new Audio");
    expect(unlockBody).not.toContain("decode(");
    const banner = read("components/admin/shell/AdminOpsSoundBanner.tsx");
    expect(banner).toContain('"keydown"');
  });

  it("SD3 — /admin 에서는 회원 소리 담당 줄에 서지 않는다", () => {
    expect(isAdminPathname("/admin")).toBe(true);
    expect(isAdminPathname("/admin/stores")).toBe(true);
    expect(isAdminPathname("/administrator")).toBe(false);
    expect(isAdminPathname("/market")).toBe(false);
    const boot = read("components/notifications/NotificationSoundLeaderBootstrap.tsx");
    expect(boot).toContain("if (!isAdminPathname(window.location.pathname)) ensureNotificationSoundRuntimeStarted();");
  });

  it("SD11 — 구독하지 않는 주문·문의 스레드는 소리 정책에서 뺐다", () => {
    expect(isAdminSoundEligible("store_orders")).toBe(false);
    expect(isAdminSoundEligible("inquiry_threads")).toBe(false);
    expect(isAdminSoundEligible("delivery_operation_alert_events")).toBe(true);
  });
});
