// @vitest-environment jsdom
import "@/lib/i18n/admin-catalog";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

/**
 * 정보 공유 어드민 4단계 C10 — 이의신청 판정 시트: 「답변만 보내기」 = 기존 고객지원 답변 API 만(판정 없음) ·
 * 판정 권한이 없으면 인정·기각 버튼이 막힌다 · 판정된 건은 인정·기각 버튼이 없다.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/community/appeals",
}));

import { CommunityAppealSheet } from "@/components/admin/community/appeals/CommunityAppealSheet";
import type { CommunityAppealRow } from "@/components/admin/community/appeals/community-appeal-types";

const CASE = "11111111-1111-4111-8111-111111111111";
let host: HTMLDivElement;
let root: Root;
const both = (key: string) => [translate("ko", key as never), translate("en", key as never)];
const button = (key: string) => [...document.querySelectorAll("button")].find((b) => both(key).includes((b.textContent ?? "").trim()));

function typeInto(el: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const ROW: CommunityAppealRow = {
  id: CASE,
  public_case_no: "C-1",
  status: "OPEN",
  category: "ACCOUNT",
  subject: "s",
  created_at: "2026-12-02T00:00:00Z",
  last_message_at: "2026-12-02T00:00:00Z",
  requester_user_id: "u1",
  requester_display_name: "회원A",
  reference_type: "COMMUNITY_SANCTION",
  reference_id: "s1",
  target: {
    sanction: {
      id: "s1",
      kind: "community_restriction",
      restriction: "post",
      start_at: "2026-12-01T00:00:00Z",
      end_at: "2026-12-08T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      status: "active",
      href: "/admin/community/restrictions?sanctionId=s1",
    },
    report: null,
    content: null,
  },
  decision: null,
};

const calls: Array<{ url: string; method: string; body: unknown }> = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (!init?.method) {
        return new Response(
          JSON.stringify({ ok: true, case: { status: "OPEN", last_message_at: "2026-12-02T00:00:00Z" }, messages: [] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(props: Partial<Parameters<typeof CommunityAppealSheet>[0]> = {}) {
  await act(async () => {
    root.render(
      createElement(CommunityAppealSheet, {
        row: ROW,
        canDecide: true,
        deniedReason: null,
        memberHref: "/admin/community/members/u1",
        onClose: () => undefined,
        onBanner: () => undefined,
        onChanged: () => undefined,
        ...props,
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("이의신청 판정 시트", () => {
  it("답변만 보내기 → 고객지원 답변 PATCH(action reply) 1번 · 판정 API 호출 없음", async () => {
    await render();
    const ta = document.querySelector("textarea[data-appeal-sheet-draft]") as HTMLTextAreaElement;
    expect(ta).toBeTruthy();
    await act(async () => typeInto(ta, "확인 중입니다"));
    await act(async () => {
      button("admin_info_share_appeal_reply_only")!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe(`/api/admin/support/cases/${CASE}`);
    expect(writes[0].method).toBe("PATCH");
    expect(writes[0].body).toMatchObject({ action: "reply", body: "확인 중입니다", seenLastMessageAt: "2026-12-02T00:00:00Z" });
    expect(calls.some((c) => c.url.includes("/decide"))).toBe(false);
  });

  it("판정 권한 없으면 인정·기각 막힘 · 판정된 건은 인정·기각 버튼 없음", async () => {
    await render({ canDecide: false, deniedReason: "권한 없음" });
    expect(button("admin_info_share_appeal_accept")!.disabled).toBe(true);
    expect(button("admin_info_share_appeal_reject")!.disabled).toBe(true);
    await render({
      row: {
        ...ROW,
        decision: {
          decision: "rejected",
          reason: "광고 맞음",
          decided_at: "2026-12-02T01:00:00Z",
          decided_by: "a1",
          decided_by_nickname: "운영자",
          sanction_revoked: false,
          post_restored: false,
          comment_restored: false,
        },
      },
    });
    expect(button("admin_info_share_appeal_accept")).toBeUndefined();
    expect(button("admin_info_share_appeal_reject")).toBeUndefined();
  });
});
