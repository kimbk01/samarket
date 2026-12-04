// @vitest-environment jsdom
/**
 * 병합 전 재감사 (2026-12-04 결함 5·6)
 * - 6: 문의 상세 첫 읽기 실패 문구는 예전처럼 문의 전용 문구(adminSupportErrorLabel) — 공용 오류 틀로 바꾸면서 일반 문구로 바뀌던 것.
 *   공용 틀(AdminErrorState)에 `message` 를 받아, 화면 전용 문구가 있으면 그 문구를 보인다.
 * - 5(개발 화면 /dev 토스트 없음)는 고치지 않는다: 회원 묶음 화면이라 토스트 호스트를 넣으면 관리자 문구가 회원 JS 에 실린다
 *   (admin-catalog-member-split 계약). 운영 화면 영향 없음.
 */
import "@/lib/i18n/admin-catalog";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("공용 오류 틀의 화면 전용 문구", () => {
  it("message 를 주면 그 문구를 보인다", () => {
    const html = renderToStaticMarkup(<AdminErrorState ko code="case_not_found" message="문의를 찾을 수 없어요" />);
    expect(html).toContain("문의를 찾을 수 없어요");
  });
  it("문의 상세 실패는 문의 전용 문구를 넘긴다", () => {
    const src = read("components/admin/support/AdminSupportPage.tsx");
    expect(src).toMatch(/<AdminErrorState[^>]*code=\{detailLoadErr\}[^>]*message=\{adminSupportErrorLabel\(safeT, detailLoadErr\)\}/);
  });
});
