"use client";

/**
 * 광고 「복사」 — 등록 화면이 `?copyFrom=<원본 id>` 를 읽어 원본 값을 한 번 불러온다 (설계 plan.html v3 §5 「복사」).
 * 주소는 첫 그림 뒤 `window.location.search` 로 읽는다 — 같은 만들기 화면이 Suspense 없는 옛 주소에서도 열리기 때문
 * (`useSearchParams` 는 Suspense 경계가 필요하다). 원본 읽기는 각 화면이 기존 어드민 읽기 API 로 한다.
 */
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { parseAdsCopyFrom } from "@/lib/admin/ads-console/copy-prefill";
import { parseAdsConsoleCopyFrom } from "@/lib/admin/ads-console/kinds";
import type { MessageKey } from "@/lib/i18n/messages";

export type AdsCopyState = "none" | "loading" | "loaded" | "not_found" | "failed";

/**
 * `load(id)` → 원본(없으면 null). 성공하면 `apply(원본)` 을 한 번 부른다.
 * 반환: 상태 (안내 줄 `AdsCopyNotice` 에 넘긴다).
 */
export function useAdsCopyFrom<T>(load: (id: string) => Promise<T | null>, apply: (src: T) => void): AdsCopyState {
  const [state, setState] = useState<AdsCopyState>("none");
  const ran = useRef(false);
  const loadRef = useRef(load);
  const applyRef = useRef(apply);
  // 최신 함수 기억 (그림 중 ref 쓰기 금지 — 효과에서). 아래 한 번 실행 효과보다 먼저 선언돼 먼저 돈다.
  useEffect(() => {
    loadRef.current = load;
    applyRef.current = apply;
  });
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const search = typeof window === "undefined" ? "" : window.location.search;
    // 새 복사 주소 `<종류>:<id>` (설계 v4 §5-1) · 옛 주소 `<id>` 둘 다 읽는다
    const id = parseAdsConsoleCopyFrom(new URLSearchParams(search).get("copyFrom"))?.id ?? parseAdsCopyFrom(search);
    if (!id) return;
    let cancelled = false;
    setState("loading");
    loadRef
      .current(id)
      .then((src) => {
        if (cancelled) return;
        if (src == null) {
          setState("not_found");
          return;
        }
        applyRef.current(src);
        setState("loaded");
      })
      .catch(() => {
        if (!cancelled) setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** 기존 어드민 읽기 API 한 번 — 404 = 원본 없음(null) · 그 밖 실패 = 던짐 */
export async function fetchAdsCopySource<T>(url: string, pick: (json: Record<string, unknown>) => T | null | undefined): Promise<T | null> {
  const res = await fetch(url, { credentials: "include", cache: "no-store" });
  if (res.status === 404) return null;
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || j.ok === false) throw new Error(typeof j.error === "string" ? j.error : `http_${res.status}`);
  return pick(j) ?? null;
}

const STATE_KEY: Record<Exclude<AdsCopyState, "none">, MessageKey> = {
  loading: "ads_console_copy_loading",
  loaded: "ads_console_copy_loaded",
  not_found: "ads_console_copy_not_found",
  failed: "ads_console_copy_failed",
};

/** 복사 안내 줄 — 복사로 열지 않았으면 그리지 않는다 */
export function AdsCopyNotice({ state }: { state: AdsCopyState }) {
  const { t, language } = useI18n();
  if (state === "none") return null;
  // 원본을 읽는 동안 = 4종 상태 표시(불러오는 중) — 다 읽은 뒤 칸이 바뀐다
  if (state === "loading") return <AdminLoadingState ko={language !== "en"} label={t(STATE_KEY.loading)} />;
  const warn = state === "not_found" || state === "failed";
  return (
    <p
      className={`rounded-ui-rect border px-3 py-2 text-[13px] ${
        warn ? "border-sam-warning bg-sam-warning-soft text-sam-warning" : "border-sam-border bg-sam-app text-sam-fg"
      }`}
      role={warn ? "alert" : "status"}
      data-ads-copy-state={state}
    >
      {t(STATE_KEY[state])}
    </p>
  );
}
