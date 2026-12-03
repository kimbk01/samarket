// @vitest-environment jsdom
/**
 * 어드민 감사 7단계 1부 — 표준 부품 시험.
 * S5 공용 토스트(3초·오류 유지·최대 3개·aria-live) · S1 페이지 머리 버튼 개수 · S6 꺼진 버튼의 이유 표시 · S3 시트 「취소 / 저장」.
 */
import "@/lib/i18n/admin-catalog";
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

const shell = vi.hoisted(() => ({
  adminMe: { role: "admin", permissions: [] as string[] } as { role: string; permissions: string[] } | null,
}));
const alertSpy = vi.hoisted(() => vi.fn());

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, tt: (s: string) => s, language: "en" }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/delivery-ads/cash-charges" }));
vi.mock("@/components/admin/AdminShellContext", () => ({
  useAdminShell: () => ({ adminMe: shell.adminMe, adminMeLoading: false }),
}));
vi.mock("@/components/ui/dibay-overlay", () => ({
  dibayAlert: alertSpy,
  DibayBottomSheet: (p: { children: ReactNode; footer?: ReactNode }) => (
    <div>
      {p.children}
      {p.footer}
    </div>
  ),
}));

import {
  ADMIN_TOAST_DURATION_MS,
  ADMIN_TOAST_MAX_VISIBLE,
  AdminToastHost,
  resetAdminToastsForTest,
  useAdminToast,
} from "@/components/admin/ui/AdminToastHost";
import { AdminPageHeader, adminPageHeaderActionProblems } from "@/components/admin/AdminPageHeader";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render(node: ReactNode) {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(node));
}

const qa = (sel: string) => [...host!.querySelectorAll<HTMLElement>(sel)];

beforeEach(() => {
  resetAdminToastsForTest();
  shell.adminMe = { role: "admin", permissions: [] };
  alertSpy.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let api: ReturnType<typeof useAdminToast> | null = null;
function Grab() {
  const toast = useAdminToast();
  useEffect(() => {
    api = toast;
  }, [toast]);
  return null;
}

describe("S5 AdminToastHost · useAdminToast", () => {
  it("성공 안내는 3초 뒤 사라지고 aria-live=polite", async () => {
    vi.useFakeTimers();
    await render(
      <>
        <Grab />
        <AdminToastHost />
      </>
    );
    await act(async () => api!.success("saved"));
    const row = qa("[data-admin-toast]")[0];
    expect(row.getAttribute("data-admin-toast")).toBe("success");
    expect(row.getAttribute("role")).toBe("status");
    expect(row.getAttribute("aria-live")).toBe("polite");
    expect(ADMIN_TOAST_DURATION_MS).toBe(3000);
    await act(async () => vi.advanceTimersByTime(ADMIN_TOAST_DURATION_MS - 1));
    expect(qa("[data-admin-toast]")).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(1));
    expect(qa("[data-admin-toast]")).toHaveLength(0);
  });

  it("오류 안내는 시간이 지나도 남고, 닫기로만 사라진다 (role=alert)", async () => {
    vi.useFakeTimers();
    await render(
      <>
        <Grab />
        <AdminToastHost />
      </>
    );
    await act(async () => api!.error("failed"));
    await act(async () => vi.advanceTimersByTime(ADMIN_TOAST_DURATION_MS * 10));
    const row = qa("[data-admin-toast]")[0];
    expect(row.getAttribute("data-admin-toast")).toBe("error");
    expect(row.getAttribute("role")).toBe("alert");
    expect(row.getAttribute("aria-live")).toBe("assertive");
    await act(async () => qa("[data-admin-toast-dismiss]")[0].click());
    expect(qa("[data-admin-toast]")).toHaveLength(0);
  });

  it("최대 3개까지 쌓이고 오래된 것부터 밀려난다 · 빈 문구는 무시", async () => {
    await render(
      <>
        <Grab />
        <AdminToastHost />
      </>
    );
    await act(async () => {
      api!.error("a");
      api!.error("b");
      api!.error("c");
      api!.error("d");
      api!.error("   ");
    });
    expect(ADMIN_TOAST_MAX_VISIBLE).toBe(3);
    expect(qa("[data-admin-toast]").map((x) => x.textContent)).toEqual(["b", "c", "d"]);
    expect(host!.querySelector("[data-admin-toast-host]")?.getAttribute("aria-label")).toBe("admin_toast_region");
  });
});

describe("S1 AdminPageHeader actions", () => {
  it("주 1 · 보조 2 까지는 문제 없음, 넘으면 개수 문제", () => {
    expect(adminPageHeaderActionProblems(undefined)).toEqual([]);
    expect(adminPageHeaderActionProblems({ primary: <b />, secondary: [<i key="1" />, <i key="2" />, null] })).toEqual([]);
    expect(adminPageHeaderActionProblems({ primary: [<b key="1" />, <b key="2" />] })).toEqual(["primary 2 > 1"]);
    expect(
      adminPageHeaderActionProblems({ secondary: [<i key="1" />, <i key="2" />, <i key="3" />] })
    ).toEqual(["secondary 3 > 2"]);
  });

  it("버튼 자리를 그리고, 개수를 넘으면 개발 중 경고", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await render(
      <AdminPageHeader title="T" actions={{ primary: <span>P</span>, secondary: [<span key="a">A</span>, <span key="b">B</span>] }} />
    );
    expect(qa("[data-admin-page-header-primary]")).toHaveLength(1);
    expect(qa("[data-admin-page-header-secondary]")).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    await render(
      <AdminPageHeader
        title="T"
        actions={{ secondary: [<span key="a">A</span>, <span key="b">B</span>, <span key="c">C</span>] }}
      />
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("secondary 3 > 2"));
  });

  it("버튼이 없으면 자리도 없다 (기존 호출부 그대로)", async () => {
    await render(<AdminPageHeader title="T" description="D" />);
    expect(qa("h1")[0].textContent).toBe("T");
    expect(qa("[data-admin-page-header-actions]")).toHaveLength(0);
  });
});

describe("S6 AdminGuardedButton — 권한 없으면 끄고 이유 표시", () => {
  const reasonEn = translate("en", "admin_access_need_permission", { perm: translate("en", "admin_perm_finance") });

  it("재무 권한이 없으면 꺼지고 title·보조 문구에 권한 이름(화면 언어)", async () => {
    const onClick = vi.fn();
    await render(
      <AdminGuardedButton guardPath="/admin/delivery-ads/cash-charges" showReason onClick={onClick}>
        go
      </AdminGuardedButton>
    );
    const btn = qa("button")[0] as HTMLButtonElement;
    expect(reasonEn).toContain("Finance");
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe(reasonEn);
    expect(btn.getAttribute("data-admin-permission-denied")).toBe("1");
    expect(qa("[data-admin-permission-reason]")[0].textContent).toBe(reasonEn);
  });

  it("권한이 있으면 켜지고 누르면 실행", async () => {
    shell.adminMe = { role: "admin", permissions: ["finance"] };
    const onClick = vi.fn();
    await render(
      <AdminGuardedButton guardPath="/admin/delivery-ads/cash-charges" showReason onClick={onClick}>
        go
      </AdminGuardedButton>
    );
    const btn = qa("button")[0] as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.title).toBe("");
    expect(qa("[data-admin-permission-reason]")).toHaveLength(0);
    await act(async () => btn.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("S3 AdminFormSheetSaveBar", () => {
  it("취소(보조) · 저장(주 1개) 순서, 저장 중엔 둘 다 꺼짐", async () => {
    const onCancel = vi.fn();
    const onSave = vi.fn();
    await render(<AdminFormSheetSaveBar onCancel={onCancel} onSave={onSave} />);
    const [cancel, save] = qa("button") as HTMLButtonElement[];
    expect(cancel.getAttribute("data-admin-action")).toBe("secondary");
    expect(save.getAttribute("data-admin-action")).toBe("primary");
    expect(qa('[data-admin-action="primary"]')).toHaveLength(1);
    await act(async () => save.click());
    expect(onSave).toHaveBeenCalledTimes(1);
    await render(<AdminFormSheetSaveBar onCancel={onCancel} onSave={onSave} saving />);
    expect((qa("button") as HTMLButtonElement[]).every((b) => b.disabled)).toBe(true);
  });
});
