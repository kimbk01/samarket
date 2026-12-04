// @vitest-environment jsdom
/** 재감사 v2 §6-14 (감사 E2) — 광고 등록 폼 선택지 3곳: 실패를 빈 목록으로 숨기지 않고 실패 문구 + 다시 시도 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const t = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);
  return { useI18n: () => ({ t, safeT: t, tt: (s: string) => s, language: "ko" }) };
});
vi.mock("@/lib/stores/store-delivery-api-client", () => ({
  fetchStoresTaxonomyDeduped: vi.fn(async () => ({ status: 500, json: { ok: false, error: "load_failed" } })),
}));

import { AdsForm } from "@/components/admin/ads-console/form/AdsForm";
import { emptyAdsFormValues } from "@/lib/admin/ads-console/new-kinds";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root!.unmount());
  host!.remove();
});

async function renderForm(fields: string[]) {
  await act(async () =>
    root!.render(
      <AdsForm kind={"feed_banner" as never} preset={null} fields={fields as never} values={emptyAdsFormValues()} onChange={() => {}} />
    )
  );
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

describe("광고 등록 폼 선택지 실패", () => {
  it("이벤트·주제·분류 목록 403 → 실패 문구 + 다시 시도 (빈 목록 아님)", async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ ok: false, error: "forbidden" }) }));
    globalThis.fetch = fetchMock as never;
    await renderForm(["event", "topic", "category"]);
    for (const id of ["event", "topic", "category"]) {
      const box = host!.querySelector(`[data-ads-form-options-error="${id}"]`);
      expect(box, `${id} 실패 안내`).toBeTruthy();
      expect(box!.textContent).toContain(translate("ko", "admin_api_err_forbidden"));
      expect(box!.textContent).toContain(translate("ko", "admin_err_retry"));
    }
    // 실패를 「이벤트 없음」으로 보이지 않는다
    expect(host!.textContent).not.toContain(translate("ko", "ads_v4_b_event_none"));
    // 다시 시도 → 다시 부른다
    const calls = fetchMock.mock.calls.length;
    const retry = host!.querySelector('[data-ads-form-options-error="event"] button') as HTMLButtonElement;
    await act(async () => retry.click());
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls);
  });

  it("디픽 업종 목록 500 → 실패 문구", async () => {
    globalThis.fetch = vi.fn() as never;
    await renderForm(["dipickCategory"]);
    expect(host!.querySelector('[data-ads-form-options-error="dipick"]')).toBeTruthy();
  });
});
