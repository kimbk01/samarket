import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";

const read = (path: string) => withCatalogCopy(readFileSync(`${process.cwd()}/${path}`, "utf8"));

describe("popup operational rewire source contracts", () => {
  it("requires a hub name and no longer posts an untitled fallback", () => {
    const route = read("app/api/admin/platform-popup-campaigns/route.ts");
    expect(route).not.toContain('"Untitled popup"');
  });

  // 마무리 R1: 광고 화면 「팝업 등록」 한 번에 만들기(admin-direct-complete-create)는 지운 route 만 써서 삭제 — 그 시험 삭제

  // 어드민 감사 9단계 L4: 안 쓰던 옛 광고 작업 화면 부품(AdminAdvertisingWorkspace) 삭제 — 그 시험 삭제
});
