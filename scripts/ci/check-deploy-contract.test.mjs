import { describe, expect, it } from "vitest";
import { checkContract, isCallPath, parseContract } from "./check-deploy-contract.mjs";

const body = (over = {}) => {
  const f = {
    작업: "info-share-admin",
    지시: "「정보공유 어드민 1~6단계 진행」 2026-12-02",
    단계: "완료",
    "배포 구분": "웹",
    "로컬 검증": "typecheck:build PASS · vitest 12 PASS · eslint PASS",
    재감사: "병합 전 완료",
    "운영 DB": "해당 없음",
    "통화 승인": "해당 없음",
    "규정 변경": "해당 없음",
    "코드 없음": "해당 없음",
    후속: "없음",
    ...over,
  };
  return `요약\n\n<!-- deploy-contract -->\n${Object.entries(f)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join("\n")}\n<!-- /deploy-contract -->\n`;
};
const code = ["components/admin/X.tsx", "lib/a.ts"];
const errs = (r) => r.errors.map((e) => e.slice(0, 6));

describe("deploy contract (docs/deploy-contract-ssot.md)", () => {
  it("계약을 지킨 코드 PR 은 통과 — 횟수 상한 없음", () => {
    expect(checkContract({ body: body(), files: code }).ok).toBe(true);
  });

  it("계약 블록 없으면 실패", () => {
    expect(checkContract({ body: "fix", files: code }).ok).toBe(false);
  });

  it("중간 단계는 병합 불가", () => {
    expect(errs(checkContract({ body: body({ 단계: "3/6" }), files: code }))).toContain("§2-3 단");
  });

  it("설계·감사 보고서·시안이 섞이면 실패", () => {
    const r = checkContract({ body: body(), files: [...code, "docs/audit/x-design.md", "docs/x-mockup.html"] });
    expect(errs(r)).toContain("§2-1 설");
  });

  it("코드 없는 PR 은 Owner 요청 원문이 있어야", () => {
    expect(checkContract({ body: body(), files: ["docs/foo-ssot.md"] }).ok).toBe(false);
    expect(checkContract({ body: body({ "코드 없음": "Owner 요청 「규정 갱신」 2026-12-03" }), files: ["docs/foo-ssot.md"] }).ok).toBe(true);
  });

  it("통화 경로는 Owner 승인 원문 필요", () => {
    const files = ["lib/community-messenger/call-busy-policy.ts"];
    expect(errs(checkContract({ body: body(), files }))).toContain("§2-5 통");
    expect(checkContract({ body: body({ "통화 승인": "「통화 설계 승인」 2026-12-01" }), files }).ok).toBe(true);
  });

  it("supabase 변경은 운영 DB 적용 완료·배포 구분 DB 필요", () => {
    const files = [...code, "supabase/migrations/1.sql"];
    const r = checkContract({ body: body(), files });
    expect(errs(r)).toEqual(expect.arrayContaining(["§2-6 s", "§1 배포 "]));
    expect(checkContract({ body: body({ "운영 DB": "적용 완료 10:20 PHT", "배포 구분": "웹 · DB" }), files }).ok).toBe(true);
  });

  it("같은 작업 재병합은 후속 사유 필요", () => {
    expect(errs(checkContract({ body: body(), files: code, priorSameTask: [811] }))).toContain("§2-4 같");
    expect(checkContract({ body: body({ 후속: "#811 원인 다음 페이지 멈춤" }), files: code, priorSameTask: [811] }).ok).toBe(true);
  });

  it("규정·검사·CI 변경은 Owner 지시 원문 필요", () => {
    const files = [...code, "scripts/ci/check-deploy-contract.mjs"];
    expect(errs(checkContract({ body: body(), files }))).toContain("§2-7 규");
  });

  it("빈 양식 칸(<...>)은 채운 것으로 보지 않음", () => {
    expect(checkContract({ body: body({ 지시: "<Owner 원문 「…」 YYYY-MM-DD>" }), files: code }).ok).toBe(false);
  });

  it("통화 경로 판정", () => {
    expect(isCallPath("components/community-messenger/CallScreen.tsx")).toBe(true);
    expect(isCallPath("lib/push/voip-dispatch.ts")).toBe(true);
    expect(isCallPath("components/admin/CallbackList.tsx")).toBe(false);
    expect(isCallPath("lib/trade/callback.ts")).toBe(false);
  });

  it("양식 파싱", () => {
    expect(parseContract(body())?.["작업"]).toBe("info-share-admin");
  });
});
