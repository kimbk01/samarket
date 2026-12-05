// @vitest-environment jsdom
/**
 * D3 (디픽 재감사 2026-12-06) — 사장님 허브 입점 계약 카드: 샘플·시험 매장은 입점 계약 API 를 부르지 않는다.
 * 매장 종류는 `/api/me/stores` 목록의 `store_kind` (빈 값 = 실매장, 서버 판정과 같은 규칙).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchAgreement = vi.fn();
vi.mock("@/lib/stores/partner/fetch-owner-partner-agreement", () => ({
  fetchOwnerPartnerAgreement: (...a: unknown[]) => fetchAgreement(...a),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, language: "ko" }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => (
    <a href={href} className={className}>
      {children as never}
    </a>
  ),
}));

import { OwnerPartnerAgreementHubCard } from "@/components/business/owner/OwnerPartnerAgreementHubCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchAgreement.mockReset();
  fetchAgreement.mockResolvedValue({ ok: true, consentNeed: "first", current: { terms: { version: "1.0" } } });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("D3 허브 카드 — 실매장만 조회", () => {
  it("샘플 매장 → 조회 0회 · 카드 없음", async () => {
    await act(async () => root.render(<OwnerPartnerAgreementHubCard storeId="s1" storeKind="sample" />));
    await flush();
    expect(fetchAgreement).not.toHaveBeenCalled();
    expect(host.querySelector("[data-owner-partner-hub-card]")).toBeNull();
  });

  it("실매장 → 1회 조회 · 동의 필요하면 카드", async () => {
    await act(async () => root.render(<OwnerPartnerAgreementHubCard storeId="s1" storeKind="real" />));
    await flush();
    expect(fetchAgreement).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-owner-partner-hub-card]")).not.toBeNull();
  });

  it("store_kind 없음(구 행) → 실매장으로 보고 조회", async () => {
    await act(async () => root.render(<OwnerPartnerAgreementHubCard storeId="s1" storeKind={null} />));
    await flush();
    expect(fetchAgreement).toHaveBeenCalledTimes(1);
  });
});
