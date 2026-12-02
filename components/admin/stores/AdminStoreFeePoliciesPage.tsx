"use client";

import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { formatAdminNumber, formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { DibayOverlayButton, DibayOverlayRoot } from "@/components/ui/dibay-overlay";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { useAdminListQuery, type UseAdminListQueryResult } from "@/lib/admin/list-query/use-admin-list-query";
import { AdminConfigAuditHistoryPanel } from "@/components/admin/delivery/AdminConfigAuditHistoryPanel";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { formatAdminManilaDate } from "@/lib/admin/metrics/manila-period";
import { useSearchParams } from "next/navigation";

type RateLite = {
  fee_percent: number | null;
  fixed_fee: number | null;
  policy_id: string | null;
  policy_name: string | null;
  updated_at?: string | null;
};

type OverviewStore = {
  store_id: string;
  store_name: string;
  slug: string | null;
  category_id: string | null;
  category_name: string | null;
  topic_id: string | null;
  topic_name: string | null;
  has_store_override: boolean;
  ladder: {
    platform: RateLite;
    category: RateLite;
    topic: RateLite;
    store: RateLite;
  };
  effective: {
    fee_percent: number;
    fixed_fee: number;
    scope: "store" | "topic" | "category" | "default" | "missing_policy";
    policy_id: string | null;
    policy_name: string;
    missing: boolean;
  };
};

type OverviewCategory = {
  category_id: string;
  name: string;
  name_en?: string | null;
  store_count: number;
  override_store_count: number;
  topic_wins_store_count: number;
  would_apply_store_count: number;
  policy: {
    id: string;
    fee_percent: number;
    fixed_fee: number;
    policy_name: string;
    updated_at?: string | null;
  } | null;
};

type OverviewTopic = {
  topic_id: string;
  category_id: string;
  name: string;
  name_en?: string | null;
  store_count: number;
  override_store_count: number;
  would_apply_store_count: number;
  policy: {
    id: string;
    fee_percent: number;
    fixed_fee: number;
    policy_name: string;
    updated_at?: string | null;
  } | null;
};

type ScheduledChange = {
  id: string;
  scope: "store" | "topic" | "category" | "default";
  target_label: string;
  fee_percent: number;
  fixed_fee: number;
  starts_at: string | null;
  ends_at: string | null;
  policy_name: string;
};

type PolicyHistoryRow = {
  id: string;
  scope: "store" | "topic" | "category" | "default";
  target_label: string;
  fee_percent: number;
  fixed_fee: number;
  is_active: boolean;
  is_archived: boolean;
  starts_at: string | null;
  ends_at: string | null;
  memo: string | null;
  updated_at: string | null;
  policy_name: string;
};

type VerifyRow = {
  settlement_id: string;
  settlement_id_short: string;
  order_id: string;
  order_id_short: string;
  store_id: string;
  store_name: string;
  gross_amount: number;
  policy_fee_percent: number | null;
  policy_fixed_fee?: number;
  settlement_fee_percent: number;
  settlement_fixed_fee?: number;
  calculated_fee_amount: number;
  settlement_fee_amount: number;
  /** 감면 주문의 감면액(PHP) — 부과(settlement)는 스냅샷 `applied` 값 (설계 §3-7 K) */
  relief_amount?: number;
  matched: boolean;
  settlement_status: string;
  created_at: string | null;
};

type Overview = {
  summary: {
    stores_total: number;
    applied_default: number;
    applied_category: number;
    applied_topic: number;
    applied_business: number;
    applied_store: number;
    missing_policy: number;
    reserved_future: number;
    verification_mismatch: number;
  };
  platform_default: {
    id: string;
    policy_name: string;
    fee_percent: number;
    fixed_fee: number;
    updated_at?: string | null;
  } | null;
  /** B-2: 수수료 변경은 super_admin 만 — 서버가 판정. */
  viewer?: { can_edit_fee_policy?: boolean };
  categories: OverviewCategory[];
  topics: OverviewTopic[];
  scheduled_changes: ScheduledChange[];
  policy_history: PolicyHistoryRow[];
  verification: VerifyRow[];
  /** 최종 감사 E-3: 조회 실패 표시 — 빈 목록·「불일치 0」 으로 보이지 않게 */
  settlements_error?: string | null;
  scheduled_error?: string | null;
};

type TabId = "industry" | "stores" | "verify" | "history";
const TAB_IDS: readonly TabId[] = ["industry", "stores", "verify", "history"];
type IndustryLevel = "category" | "topic";
type Timing = "now" | "schedule";

type ApplyTarget =
  | { kind: "default"; policyId: string | null }
  | { kind: "category"; categoryId: string; name: string; policyId: string | null }
  | { kind: "topic"; topicId: string; name: string; policyId: string | null }
  | { kind: "store"; storeId: string; name: string; policyId: string | null }
  | { kind: "stores_bulk"; stores: Array<{ storeId: string; name: string; policyId: string | null }> };

function panelClass() {
  return "rounded-ui-rect border border-sam-border bg-sam-surface p-4";
}

/** Always show % + PHP — product fee is fee_percent + fixed_fee. */
function fmtRate(pct: number | null | undefined, fixed?: number | null) {
  if (pct == null || !Number.isFinite(Number(pct))) return "—";
  const p = Number(pct);
  const f = Math.round(Number(fixed) || 0);
  return f > 0 ? `${p}% + ${f} PHP` : `${p}% + 0 PHP`;
}

function fmtMoney(n: number) {
  return formatAdminPhp(Math.round(Number(n) || 0));
}

function fmtDate(iso: string | null | undefined) {
  return formatAdminManilaDate(iso);
}

function previewFee(gross: number, pct: number, fixed: number) {
  const percentFee = Math.min(gross, Math.floor((gross * pct) / 100));
  return Math.min(gross, percentFee + fixed);
}

const FEE_POLICY_PASSTHROUGH_CODES = new Set([
  "topic_missing_category",
  "topic_not_found",
  "supersede_requires_starts_at",
  "not_archived",
  "not_found",
  "no_fields",
  "invalid_scope",
]);

function feePolicyApiErrorCode(error: unknown, httpStatus: number): string {
  const e = String(error ?? "").trim();
  if (httpStatus === 403) return e === "super_admin_only" ? e : "forbidden";
  if (e === "would_leave_no_default_policy") return e;
  if (
    e === "stale_policy" ||
    e === "rpc_missing" ||
    e === "supersede_window_invalid" ||
    e === "supersede_policy_not_found" ||
    e === "reason_required"
  ) {
    return e;
  }
  if (e === "policy_archived") return e;
  if (httpStatus === 409) {
    if (e.includes("conflict_priority_overlap")) return "conflict_priority_overlap";
    if (e.includes("conflict_default_overlap")) return "conflict_default_overlap";
    return "conflict";
  }
  if (e === "table_missing" || e === "supabase_unconfigured") return e;
  if (e === "topic_column_missing") return e;
  if (e === "invalid_window") return e;
  if (e === "policy_name_required") return e;
  // 최종 감사 T-16: 서버가 보내는 사유 코드 — 일반 문구로 뭉개지 않는다.
  if (FEE_POLICY_PASSTHROUGH_CODES.has(e)) return e;
  if (httpStatus >= 500) return "server_error";
  return e || "unknown_error";
}

function feePolicyErrorMessage(
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  code: string
) {
  const map: Record<string, MessageKey> = {
    forbidden: "admin_stores_fee_err_forbidden",
    table_missing: "admin_stores_fee_err_table_missing",
    supabase_unconfigured: "admin_stores_fee_err_supabase",
    conflict_priority_overlap: "admin_stores_fee_err_conflict_priority",
    conflict_default_overlap: "admin_stores_fee_err_conflict_default",
    conflict: "admin_stores_fee_err_conflict_priority",
    topic_column_missing: "admin_stores_fee_err_topic_column",
    invalid_window: "admin_stores_fee_err_invalid_window",
    policy_name_required: "admin_stores_fee_err_name_required",
    network_error: "admin_stores_fee_err_network",
    server_error: "admin_stores_fee_err_generic",
    would_leave_no_default_policy: "admin_stores_fee_err_no_default_left",
    policy_archived: "admin_stores_fee_err_policy_archived",
    super_admin_only: "admin_r4c_fee_err_super_admin_only",
    stale_policy: "admin_r4c_fee_err_stale",
    rpc_missing: "admin_r4c_fee_err_rpc_missing",
    supersede_window_invalid: "admin_r4c_fee_err_supersede_window",
    supersede_policy_not_found: "admin_r4c_fee_err_supersede_missing",
    reason_required: "admin_r4c_fee_err_reason_required",
    // 최종 감사 T-16 · E-12
    topic_missing_category: "admin_dfa_fee_err_topic_missing_category",
    topic_not_found: "admin_dfa_fee_err_topic_not_found",
    supersede_requires_starts_at: "admin_dfa_fee_err_supersede_requires_starts_at",
    not_archived: "admin_dfa_fee_err_not_archived",
    not_found: "admin_dfa_fee_err_not_found",
    no_fields: "admin_dfa_fee_err_no_fields",
    invalid_scope: "admin_dfa_fee_err_invalid_scope",
  };
  const key = map[code];
  if (key) return t(key);
  return t("admin_stores_fee_err_generic");
}

function dateInputToIsoRangeStart(d: string): string | null {
  const s = d.trim();
  if (!s) return null;
  const t = new Date(`${s}T00:00:00.000Z`).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function dateInputToIsoRangeEnd(d: string): string | null {
  const s = d.trim();
  if (!s) return null;
  const t = new Date(`${s}T23:59:59.999Z`).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function scopePriority(kind: ApplyTarget["kind"]): number {
  if (kind === "store" || kind === "stores_bulk") return 10;
  if (kind === "topic") return 40;
  if (kind === "category") return 60;
  return 100;
}

function reasonKey(scope: OverviewStore["effective"]["scope"]): MessageKey {
  if (scope === "store") return "admin_stores_fee_reason_store";
  if (scope === "topic") return "admin_stores_fee_reason_topic";
  if (scope === "category") return "admin_stores_fee_reason_category";
  if (scope === "missing_policy") return "admin_stores_fee_reason_missing";
  return "admin_stores_fee_reason_default";
}

async function upsertPolicy(opts: {
  policyId: string | null;
  body: Record<string, unknown>;
  timing: Timing;
  startsAtIso: string | null;
  endsAtIso: string | null;
  /** 화면 로드 시점 정책 updated_at — 서버 CAS (다르면 stale_policy). */
  expectedUpdatedAt: string | null;
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const { policyId, body, timing, startsAtIso, endsAtIso, expectedUpdatedAt } = opts;

  // Schedule: 서버가 같은 요청에서 기존 정책 종료 + 새 정책 생성 (실패 시 종료 시각 복구, DEF-3).
  if (timing === "schedule") {
    if (!startsAtIso) {
      return { ok: false, error: "invalid_window", status: 400 };
    }
    const createRes = await fetch("/api/admin/store-fee-policies", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...body,
        starts_at: startsAtIso,
        ends_at: endsAtIso,
        supersede_policy_id: policyId,
        supersede_expected_updated_at: policyId ? expectedUpdatedAt : null,
        change_reason: typeof body.memo === "string" ? body.memo : null,
      }),
    });
    const createJson = (await createRes.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!createJson.ok) {
      return {
        ok: false,
        error: feePolicyApiErrorCode(createJson.error, createRes.status),
        status: createRes.status,
      };
    }
    return { ok: true };
  }

  // Immediate: update existing or create.
  if (policyId) {
    const res = await fetch(`/api/admin/store-fee-policies/${encodeURIComponent(policyId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...body,
        starts_at: null,
        ends_at: null,
        is_active: true,
        expected_updated_at: expectedUpdatedAt,
        change_reason: typeof body.memo === "string" ? body.memo : null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!json.ok) {
      return { ok: false, error: feePolicyApiErrorCode(json.error, res.status), status: res.status };
    }
    return { ok: true };
  }

  const res = await fetch("/api/admin/store-fee-policies", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...body,
      starts_at: null,
      ends_at: null,
      change_reason: typeof body.memo === "string" ? body.memo : null,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!json.ok) {
    return { ok: false, error: feePolicyApiErrorCode(json.error, res.status), status: res.status };
  }
  return { ok: true };
}

/** 「매장별 적용」 탭 목록 조건 = 주소 (`q` 매장 검색 · `cat` 업종) — 새로고침·링크 공유 시 유지. */
const STORE_LIST_CONFIG = { extras: ["cat"] as const };

export function AdminStoreFeePoliciesPage() {
  return (
    <Suspense fallback={null}>
      <AdminStoreFeePoliciesPageInner />
    </Suspense>
  );
}

function AdminStoreFeePoliciesPageInner() {
  const { t, language } = useI18n();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 화면 불러오기 실패 (작업 실패 `error` 와 분리) — 직전 화면은 지우지 않는다 (§8-5). */
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  const [result, setResult] = useState<{ ok: true; message: string } | null>(null);
  /** 최종 감사 E-12: 여러 매장 일괄 적용 중 일부 실패 — 적용·실패 개수와 첫 실패 사유 */
  const [partialApply, setPartialApply] = useState<{ applied: number; failed: number; code: string } | null>(null);
  const [historyToken, setHistoryToken] = useState(0);
  const searchParams = useSearchParams();
  // 탭은 주소 `?tab=` 에 보존 (새로고침·뒤로가기 유지). 감면은 단독 메뉴 `/admin/store-fee-reliefs` (감사 v2 §9) — 옛 `?tab=relief` 는 페이지가 이동시킨다.
  const [tab, setTab] = useState<TabId>(() => {
    const raw = searchParams.get("tab");
    return TAB_IDS.includes(raw as TabId) ? (raw as TabId) : "industry";
  });

  const [industryLevel, setIndustryLevel] = useState<IndustryLevel>("category");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);

  const storeLq = useAdminListQuery(STORE_LIST_CONFIG);
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  /** 선택한 매장 정보 — 다른 쪽(서버 페이지)으로 넘어가도 일괄 적용 대상·CAS 값을 유지한다 (R7). */
  const [selectedStoreInfo, setSelectedStoreInfo] = useState<
    Record<string, { name: string; policyId: string | null; updatedAt: string | null }>
  >({});
  /** 매장 탭 서버 페이지 (R7) — 검색·업종·쪽은 주소(storeLq), 결과·전체 건수는 서버. */
  const [storePage, setStorePage] = useState<{ rows: OverviewStore[]; total: number }>({ rows: [], total: 0 });
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeLoadError, setStoreLoadError] = useState<{ code: string; status?: number } | null>(null);
  const [storeReloadToken, setStoreReloadToken] = useState(0);

  const [verifyMismatchOnly, setVerifyMismatchOnly] = useState(true);
  const [verifyStoreQuery, setVerifyStoreQuery] = useState("");

  const [applyTarget, setApplyTarget] = useState<ApplyTarget | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feePercent, setFeePercent] = useState("");
  const [fixedFee, setFixedFee] = useState("0");
  const [timing, setTiming] = useState<Timing>("now");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [memo, setMemo] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLoadError(null);
    try {
      const oRes = await fetch("/api/admin/store-fee-policies/overview", { credentials: "include" });
      const oJson = (await oRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      } & Partial<Overview>;
      if (!oJson.ok) {
        setLoadError({ code: feePolicyApiErrorCode(oJson.error, oRes.status), status: oRes.status });
        return;
      }
      setOverview({
        summary: {
          stores_total: oJson.summary?.stores_total ?? 0,
          applied_default: oJson.summary?.applied_default ?? 0,
          applied_category: oJson.summary?.applied_category ?? 0,
          applied_topic: oJson.summary?.applied_topic ?? 0,
          applied_business: oJson.summary?.applied_business ?? 0,
          applied_store: oJson.summary?.applied_store ?? 0,
          missing_policy: oJson.summary?.missing_policy ?? 0,
          reserved_future: oJson.summary?.reserved_future ?? 0,
          verification_mismatch: oJson.summary?.verification_mismatch ?? 0,
        },
        platform_default: oJson.platform_default ?? null,
        categories: oJson.categories ?? [],
        topics: oJson.topics ?? [],
        scheduled_changes: oJson.scheduled_changes ?? [],
        policy_history: oJson.policy_history ?? [],
        viewer: oJson.viewer,
        verification: oJson.verification ?? [],
        settlements_error: oJson.settlements_error ?? null,
        scheduled_error: oJson.scheduled_error ?? null,
      });
    } catch {
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
      setStoreReloadToken((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const storeApiQuery = storeLq.apiQueryString;
  useEffect(() => {
    if (tab !== "stores") return;
    let cancelled = false;
    setStoreLoading(true);
    void (async () => {
      try {
        const res = await fetch(`/api/admin/store-fee-policies/overview?section=stores&${storeApiQuery}`, {
          credentials: "include",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          stores?: OverviewStore[];
          total?: number;
        };
        if (cancelled) return;
        if (!json.ok) {
          setStoreLoadError({ code: feePolicyApiErrorCode(json.error, res.status), status: res.status });
          return;
        }
        setStoreLoadError(null);
        setStorePage({ rows: json.stores ?? [], total: Math.max(0, Number(json.total) || 0) });
      } catch {
        if (!cancelled) setStoreLoadError({ code: "network_error" });
      } finally {
        if (!cancelled) setStoreLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, storeApiQuery, storeLq.refreshKey, storeReloadToken]);

  // 쓰기 = 서버 응답(can_edit_fee_policy) + 접근표 쓰기 권한(useAdminRouteAction) 둘 다 — 서버 가드가 최종 판정
  const writeAction = useAdminRouteAction("/admin/store-fee-policies");
  const canEdit = overview?.viewer?.can_edit_fee_policy === true && writeAction.allowed;

  /** 정책 id → 화면 로드 시점 updated_at (CAS). */
  const policyUpdatedAt = useMemo(() => {
    const m = new Map<string, string | null>();
    if (!overview) return m;
    if (overview.platform_default) m.set(overview.platform_default.id, overview.platform_default.updated_at ?? null);
    for (const c of overview.categories) if (c.policy) m.set(c.policy.id, c.policy.updated_at ?? null);
    for (const tp of overview.topics) if (tp.policy) m.set(tp.policy.id, tp.policy.updated_at ?? null);
    for (const info of Object.values(selectedStoreInfo)) {
      if (info.policyId) m.set(info.policyId, info.updatedAt);
    }
    for (const st of storePage.rows) {
      const sp = st.ladder.store;
      if (sp.policy_id) m.set(sp.policy_id, sp.updated_at ?? null);
    }
    return m;
  }, [overview, selectedStoreInfo, storePage.rows]);

  /** L3 재입력 대상 이름 — 정책이 걸린 범위(기본·업종·매장) 이름. */
  const policyLabel = useCallback(
    (id: string): string => {
      if (!overview) return id.slice(0, 8);
      if (overview.platform_default?.id === id) return t("admin_stores_fee_scope_default");
      const cat = overview.categories.find((c) => c.policy?.id === id);
      if (cat) return cat.name;
      const tp = overview.topics.find((x) => x.policy?.id === id);
      if (tp) return tp.name;
      const st = storePage.rows.find((x) => x.ladder.store.policy_id === id);
      if (st) return st.store_name;
      const picked = Object.values(selectedStoreInfo).find((x) => x.policyId === id);
      if (picked) return picked.name;
      return id.slice(0, 8);
    },
    [overview, selectedStoreInfo, storePage.rows, t]
  );

  const openApply = useCallback(
    (
      target: ApplyTarget,
      seed?: { fee_percent?: number | null; fixed_fee?: number | null }
    ) => {
      setApplyTarget(target);
      setConfirmOpen(false);
      const pct = seed?.fee_percent;
      const fixed = seed?.fixed_fee;
      setFeePercent(pct != null && Number.isFinite(Number(pct)) ? String(pct) : "");
      setFixedFee(fixed != null && Number.isFinite(Number(fixed)) ? String(Math.round(Number(fixed))) : "0");
      setTiming("now");
      setStartsAt("");
      setEndsAt("");
      setMemo("");
      setError(null);
    },
    []
  );

  const closeApply = useCallback(() => {
    if (busy) return;
    setApplyTarget(null);
    setConfirmOpen(false);
  }, [busy]);

  const submitApply = useCallback(async () => {
    if (!applyTarget) return;
    const pct = Number(feePercent);
    if (!Number.isFinite(pct)) return;
    if (memo.trim().length < 2) {
      setError("reason_required");
      return;
    }
    if (timing === "schedule" && !startsAt.trim()) {
      setError("invalid_window");
      return;
    }
    const fixed = Math.max(0, Math.round(Number(fixedFee) || 0));
    const startsAtIso = timing === "schedule" ? dateInputToIsoRangeStart(startsAt) : null;
    const endsAtIso = timing === "schedule" ? dateInputToIsoRangeEnd(endsAt) : null;
    if (timing === "schedule" && !startsAtIso) {
      setError("invalid_window");
      return;
    }

    setBusy(true);
    setError(null);
    setResult(null);
    setPartialApply(null);
    try {
      const targets: Array<{
        kind: "default" | "category" | "topic" | "store";
        name: string;
        policyId: string | null;
        storeId?: string;
        categoryId?: string;
        topicId?: string;
      }> =
        applyTarget.kind === "stores_bulk"
          ? applyTarget.stores.map((s) => ({
              kind: "store" as const,
              name: s.name,
              policyId: s.policyId,
              storeId: s.storeId,
            }))
          : [
              applyTarget.kind === "default"
                ? { kind: "default", name: "Platform Default", policyId: applyTarget.policyId }
                : applyTarget.kind === "category"
                  ? {
                      kind: "category",
                      name: applyTarget.name,
                      policyId: applyTarget.policyId,
                      categoryId: applyTarget.categoryId,
                    }
                  : applyTarget.kind === "topic"
                    ? {
                        kind: "topic",
                        name: applyTarget.name,
                        policyId: applyTarget.policyId,
                        topicId: applyTarget.topicId,
                      }
                    : {
                        kind: "store",
                        name: applyTarget.name,
                        policyId: applyTarget.policyId,
                        storeId: applyTarget.storeId,
                      },
            ];

      let appliedCount = 0;
      let failedCount = 0;
      let firstFailCode: string | null = null;
      for (const item of targets) {
        const body: Record<string, unknown> = {
          policy_name: item.name.slice(0, 80),
          fee_percent: pct,
          fixed_fee: fixed,
          is_active: true,
          priority: scopePriority(item.kind),
          memo: memo.trim() ? memo.trim().slice(0, 1000) : null,
          store_id: item.storeId ?? null,
          category_id: item.categoryId ?? null,
          topic_id: item.topicId ?? null,
        };
        // New rows need delivery defaults; PATCH must not wipe existing delivery_fee_*.
        if (!item.policyId || timing === "schedule") {
          body.delivery_fee_mode = "none";
          body.delivery_fee_percent = 0;
        }
        const res = await upsertPolicy({
          policyId: item.policyId,
          body,
          timing,
          startsAtIso,
          endsAtIso,
          expectedUpdatedAt: item.policyId ? policyUpdatedAt.get(item.policyId) ?? null : null,
        });
        if (!res.ok) {
          if (targets.length === 1) {
            setError(res.error);
            await load();
            setHistoryToken((n) => n + 1);
            return;
          }
          // 여러 매장: 멈추지 않고 나머지도 적용한 뒤 적용·실패 개수를 알린다.
          failedCount += 1;
          firstFailCode = firstFailCode ?? res.error;
          continue;
        }
        appliedCount += 1;
      }
      if (failedCount > 0) {
        setPartialApply({ applied: appliedCount, failed: failedCount, code: firstFailCode ?? "server_error" });
        // 일부 매장만 반영됐으므로 현재 상태를 다시 불러온다.
        await load();
        setHistoryToken((n) => n + 1);
        return;
      }
      setApplyTarget(null);
      setConfirmOpen(false);
      setSelectedStoreIds([]);
      setSelectedStoreInfo({});
      setResult({
        ok: true,
        message: timing === "schedule" ? t("admin_r4c_fee_result_scheduled") : t("admin_r4c_fee_result_applied"),
      });
      await load();
      setHistoryToken((n) => n + 1);
    } catch {
      setError("network_error");
    } finally {
      setBusy(false);
    }
  }, [applyTarget, feePercent, fixedFee, load, memo, startsAt, endsAt, timing, policyUpdatedAt, t]);

  const deactivate = useCallback(
    async (id: string) => {
      if (!canEdit) {
        setError("super_admin_only");
        return;
      }
      // L3 (DEF-62): 정책 종료·매장 개별 수수료 해제는 주문 수수료에 바로 영향 — 사유 + 대상 재입력.
      // 서버가 플랫폼 기본 정책 공백(would_leave_no_default_policy)을 다시 검사한다.
      const label = policyLabel(id);
      const c = await confirmAdminAction({
        level: adminActionLevel("forceCancel"),
        ko: language !== "en",
        title: t("admin_stores_fee_deactivate_confirm_title"),
        description: `${label}\n${t("admin_stores_fee_deactivate_confirm_desc")}`,
        confirmLabel: t("admin_stores_fee_deactivate_confirm_cta"),
        destructive: true,
        retypeValue: label,
        reasonPlaceholder: t("admin_stores_fee_change_reason_placeholder"),
      });
      if (!c.ok) return;
      setBusy(true);
      setError(null);
      setResult(null);
      try {
        const res = await fetch(`/api/admin/store-fee-policies/${encodeURIComponent(id)}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            is_active: false,
            change_reason: c.reason,
            expected_updated_at: policyUpdatedAt.get(id) ?? null,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!json.ok) {
          setError(feePolicyApiErrorCode(json.error, res.status));
          return;
        }
        setResult({ ok: true, message: t("admin_r4c_fee_result_deactivated") });
        await load();
        setHistoryToken((n) => n + 1);
      } catch {
        setError("network_error");
      } finally {
        setBusy(false);
      }
    },
    [canEdit, language, load, policyLabel, policyUpdatedAt, t]
  );

  const selectedCategory = useMemo(
    () => overview?.categories.find((c) => c.category_id === selectedCategoryId) ?? null,
    [overview?.categories, selectedCategoryId]
  );
  const selectedTopic = useMemo(
    () => overview?.topics.find((tp) => tp.topic_id === selectedTopicId) ?? null,
    [overview?.topics, selectedTopicId]
  );

  /** 검색어·업종 필터는 서버(DB)가 적용한 결과 — 현재 쪽 행 (R7). */
  const filteredStores = storePage.rows;

  const filteredVerification = useMemo(() => {
    let rows = overview?.verification ?? [];
    if (verifyMismatchOnly) rows = rows.filter((r) => !r.matched);
    const q = verifyStoreQuery.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (r) =>
          r.store_name.toLowerCase().includes(q) ||
          r.order_id_short.toLowerCase().includes(q) ||
          r.order_id.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [overview?.verification, verifyMismatchOnly, verifyStoreQuery]);

  const applyPct = Number(feePercent);
  const applyFixed = Math.max(0, Math.round(Number(fixedFee) || 0));
  const applyRateValid = Number.isFinite(applyPct) && feePercent.trim() !== "";
  const previewGross = 1000;
  const previewAmount = applyRateValid ? previewFee(previewGross, applyPct, applyFixed) : null;
  const applyScopeStoreCount = (() => {
    if (!applyTarget || !overview) return null;
    if (applyTarget.kind === "stores_bulk") return applyTarget.stores.length;
    if (applyTarget.kind === "store") return 1;
    if (applyTarget.kind === "category") {
      return overview.categories.find((c) => c.category_id === applyTarget.categoryId)?.would_apply_store_count ?? null;
    }
    if (applyTarget.kind === "topic") {
      return overview.topics.find((tp) => tp.topic_id === applyTarget.topicId)?.would_apply_store_count ?? null;
    }
    return overview.summary.applied_default + overview.summary.missing_policy;
  })();
  const applyTargetHasPolicy = (() => {
    if (!applyTarget) return false;
    if (applyTarget.kind === "stores_bulk") return applyTarget.stores.some((x) => Boolean(x.policyId));
    return Boolean(applyTarget.policyId);
  })();

  const tabs: Array<{ id: TabId; label: MessageKey }> = [
    { id: "industry", label: "admin_stores_fee_tab_apply_industry" },
    { id: "stores", label: "admin_stores_fee_tab_apply_stores" },
    { id: "verify", label: "admin_stores_fee_tab_verify" },
    { id: "history", label: "admin_stores_fee_tab_history" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <AdminPageHeader titleKey="admin_page_store_fee_policies" descriptionKey="admin_dipick_v2_fee_policies_desc" />
          <p className="mt-1 sam-text-body-secondary text-sam-muted">{t("admin_stores_fee_desc")}</p>
        </div>
        <AdminActionButton variant="secondary" disabled={loading || busy} onClick={() => void load()}>
          {adminCta("refresh", language !== "en")}
        </AdminActionButton>
      </div>

      <p className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 sam-text-helper text-sam-muted">
        {t("admin_r4c_fee_direct_payment_note")}
      </p>

      {overview && !canEdit ? (
        <p
          data-admin-state="forbidden-edit"
          role="note"
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning"
        >
          {t("admin_r4c_fee_super_admin_only_notice")}
        </p>
      ) : null}

      <AdminResultBanner ko={language !== "en"} result={result} onClose={() => setResult(null)} />

      {partialApply ? (
        <p
          role="alert"
          data-fee-partial-apply="1"
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning"
        >
          {t("admin_dfa_fee_partial_apply", { applied: partialApply.applied, failed: partialApply.failed })}{" "}
          {feePolicyErrorMessage(t, partialApply.code)}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning"
        >
          {feePolicyErrorMessage(t, error)}
        </p>
      ) : null}

      {loadError ? (
        <AdminErrorState ko={language !== "en"} code={loadError.code} httpStatus={loadError.status} onRetry={() => void load()} />
      ) : null}

      {loading && !overview ? (
        <AdminLoadingState ko={language !== "en"} />
      ) : overview ? (
        <>
          <section className={`${panelClass()} flex flex-wrap items-center justify-between gap-3`}>
            <div>
              <p className="sam-text-helper text-sam-muted">{t("admin_stores_fee_platform_rate")}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-sam-fg">
                {overview.platform_default
                  ? fmtRate(overview.platform_default.fee_percent, overview.platform_default.fixed_fee)
                  : t("admin_stores_fee_platform_missing")}
              </p>
            </div>
            <AdminActionButton
              variant="secondary"
              disabled={busy || !canEdit}
              title={canEdit ? undefined : t("admin_r4c_fee_super_admin_only_notice")}
              onClick={() =>
                openApply(
                  { kind: "default", policyId: overview.platform_default?.id ?? null },
                  overview.platform_default
                    ? {
                        fee_percent: overview.platform_default.fee_percent,
                        fixed_fee: overview.platform_default.fixed_fee,
                      }
                    : undefined
                )
              }
            >
              {t("admin_stores_fee_platform_edit")}
            </AdminActionButton>
          </section>

          <p className="sam-text-helper text-sam-muted">
            {t("admin_stores_fee_count_plain", {
              total: overview.summary.stores_total,
              biz: overview.summary.applied_business,
              store: overview.summary.applied_store,
              def: overview.summary.applied_default,
              miss: overview.summary.missing_policy,
              sched: overview.summary.reserved_future,
            })}
          </p>
          <p className="sam-text-xxs text-sam-muted">{t("admin_stores_fee_immediate_apply_note")}</p>

          <AdminTabs
            ariaLabel={t("admin_stores_fee_scope_tabs_aria")}
            value={tab}
            onChange={(id) => setTab(id as TabId)}
            tabs={tabs.map((item) => ({ id: item.id, label: t(item.label) }))}
          />

          {tab === "industry" ? (
            <IndustryApplyTab
              t={t}
              busy={busy || !canEdit}
              overview={overview}
              industryLevel={industryLevel}
              selectedCategoryId={selectedCategoryId}
              selectedTopicId={selectedTopicId}
              selectedCategory={selectedCategory}
              selectedTopic={selectedTopic}
              onLevel={setIndustryLevel}
              onSelectCategory={(id) => {
                setSelectedCategoryId(id);
                setSelectedTopicId(null);
              }}
              onSelectTopic={(id, catId) => {
                setSelectedTopicId(id);
                setSelectedCategoryId(catId);
              }}
              onApplyCategory={() => {
                if (!selectedCategory) return;
                openApply(
                  {
                    kind: "category",
                    categoryId: selectedCategory.category_id,
                    name: selectedCategory.name,
                    policyId: selectedCategory.policy?.id ?? null,
                  },
                  selectedCategory.policy
                    ? {
                        fee_percent: selectedCategory.policy.fee_percent,
                        fixed_fee: selectedCategory.policy.fixed_fee,
                      }
                    : overview.platform_default
                      ? {
                          fee_percent: overview.platform_default.fee_percent,
                          fixed_fee: overview.platform_default.fixed_fee,
                        }
                      : undefined
                );
              }}
              onApplyTopic={() => {
                if (!selectedTopic || !selectedCategory) return;
                const seed =
                  selectedTopic.policy ?? selectedCategory.policy ?? overview.platform_default;
                openApply(
                  {
                    kind: "topic",
                    topicId: selectedTopic.topic_id,
                    name: `${selectedCategory.name} > ${selectedTopic.name}`,
                    policyId: selectedTopic.policy?.id ?? null,
                  },
                  seed
                    ? { fee_percent: seed.fee_percent, fixed_fee: seed.fixed_fee }
                    : undefined
                );
              }}
              onDeactivate={(id) => void deactivate(id)}
            />
          ) : null}

          {tab === "stores" ? (
            <StoresApplyTab
              t={t}
              busy={busy || !canEdit}
              overview={overview}
              ko={language !== "en"}
              listQuery={storeLq}
              filteredStores={filteredStores}
              storeTotal={storePage.total}
              storeLoading={storeLoading}
              storeLoadError={storeLoadError}
              selectedStoreIds={selectedStoreIds}
              onToggleStore={(s) => {
                const id = s.store_id;
                const on = selectedStoreIds.includes(id);
                setSelectedStoreIds((prev) => (on ? prev.filter((x) => x !== id) : [...prev, id]));
                setSelectedStoreInfo((prev) => {
                  const next = { ...prev };
                  if (on) delete next[id];
                  else
                    next[id] = {
                      name: s.store_name,
                      policyId: s.ladder.store.policy_id,
                      updatedAt: s.ladder.store.updated_at ?? null,
                    };
                  return next;
                });
              }}
              onToggleAllFiltered={() => {
                const ids = filteredStores.map((s) => s.store_id);
                const allOn = ids.length > 0 && ids.every((id) => selectedStoreIds.includes(id));
                setSelectedStoreIds(allOn ? selectedStoreIds.filter((id) => !ids.includes(id)) : [
                  ...new Set([...selectedStoreIds, ...ids]),
                ]);
                setSelectedStoreInfo((prev) => {
                  const next = { ...prev };
                  for (const s of filteredStores) {
                    if (allOn) delete next[s.store_id];
                    else
                      next[s.store_id] = {
                        name: s.store_name,
                        policyId: s.ladder.store.policy_id,
                        updatedAt: s.ladder.store.updated_at ?? null,
                      };
                  }
                  return next;
                });
              }}
              onApplyOne={(s) =>
                openApply(
                  {
                    kind: "store",
                    storeId: s.store_id,
                    name: s.store_name,
                    policyId: s.ladder.store.policy_id,
                  },
                  {
                    fee_percent: s.ladder.store.fee_percent ?? s.effective.fee_percent,
                    fixed_fee: s.ladder.store.fixed_fee ?? s.effective.fixed_fee,
                  }
                )
              }
              onApplyBulk={() => {
                const stores = selectedStoreIds
                  .map((id) => (selectedStoreInfo[id] ? { storeId: id, ...selectedStoreInfo[id] } : null))
                  .filter((x): x is { storeId: string; name: string; policyId: string | null; updatedAt: string | null } => x != null);
                if (stores.length === 0) return;
                openApply(
                  {
                    kind: "stores_bulk",
                    stores: stores.map((s) => ({
                      storeId: s.storeId,
                      name: s.name,
                      policyId: s.policyId,
                    })),
                  },
                  overview.platform_default
                    ? {
                        fee_percent: overview.platform_default.fee_percent,
                        fixed_fee: overview.platform_default.fixed_fee,
                      }
                    : undefined
                );
              }}
              onClearOverride={(id) => void deactivate(id)}
            />
          ) : null}

          {tab === "verify" ? (
            <VerifyTab
              t={t}
              rows={filteredVerification}
              mismatchOnly={verifyMismatchOnly}
              storeQuery={verifyStoreQuery}
              mismatchCount={overview.summary.verification_mismatch}
              sampleN={overview.verification.length}
              loadFailed={Boolean(overview.settlements_error)}
              onMismatchOnly={setVerifyMismatchOnly}
              onStoreQuery={setVerifyStoreQuery}
            />
          ) : null}

          {tab === "history" ? (
            <HistoryTab overview={overview} t={t} historyToken={historyToken} />
          ) : null}

          <p className="sam-text-xxs text-sam-muted">{t("admin_stores_fee_settlement_note")}</p>
          <p className="sam-text-xxs text-sam-muted">{t("admin_stores_fee_footer_formula")}</p>
        </>
      ) : null}

      {applyTarget ? (
        <ApplyModal
          t={t}
          busy={busy}
          applyTarget={applyTarget}
          feePercent={feePercent}
          fixedFee={fixedFee}
          timing={timing}
          startsAt={startsAt}
          endsAt={endsAt}
          memo={memo}
          applyRateValid={applyRateValid}
          previewGross={previewGross}
          previewAmount={previewAmount}
          scopeStoreCount={applyScopeStoreCount}
          supersedesExisting={applyTargetHasPolicy}
          confirmOpen={confirmOpen}
          onFeePercent={setFeePercent}
          onFixedFee={setFixedFee}
          onTiming={setTiming}
          onStartsAt={setStartsAt}
          onEndsAt={setEndsAt}
          onMemo={setMemo}
          onClose={closeApply}
          onRequestConfirm={() => setConfirmOpen(true)}
          onCancelConfirm={() => setConfirmOpen(false)}
          onSubmit={() => void submitApply()}
          errorText={error ? feePolicyErrorMessage(t, error) : null}
        />
      ) : null}
    </div>
  );
}

function IndustryApplyTab({
  t,
  busy,
  overview,
  industryLevel,
  selectedCategoryId,
  selectedTopicId,
  selectedCategory,
  selectedTopic,
  onLevel,
  onSelectCategory,
  onSelectTopic,
  onApplyCategory,
  onApplyTopic,
  onDeactivate,
}: {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  busy: boolean;
  overview: Overview;
  industryLevel: IndustryLevel;
  selectedCategoryId: string | null;
  selectedTopicId: string | null;
  selectedCategory: OverviewCategory | null;
  selectedTopic: OverviewTopic | null;
  onLevel: (v: IndustryLevel) => void;
  onSelectCategory: (id: string) => void;
  onSelectTopic: (topicId: string, categoryId: string) => void;
  onApplyCategory: () => void;
  onApplyTopic: () => void;
  onDeactivate: (id: string) => void;
}) {
  const platform = overview.platform_default;
  const childTopics = selectedCategory
    ? overview.topics.filter((tp) => tp.category_id === selectedCategory.category_id)
    : [];

  const active =
    industryLevel === "category"
      ? selectedCategory
      : selectedTopic;

  const currentRate =
    industryLevel === "category"
      ? selectedCategory?.policy
        ? fmtRate(selectedCategory.policy.fee_percent, selectedCategory.policy.fixed_fee)
        : platform
          ? `${t("admin_stores_fee_inherit_parent")} (${fmtRate(platform.fee_percent, platform.fixed_fee)})`
          : t("admin_stores_fee_inherit_parent")
      : selectedTopic?.policy
        ? fmtRate(selectedTopic.policy.fee_percent, selectedTopic.policy.fixed_fee)
        : selectedCategory?.policy
          ? `${t("admin_stores_fee_inherit_parent")} (${fmtRate(selectedCategory.policy.fee_percent, selectedCategory.policy.fixed_fee)})`
          : platform
            ? `${t("admin_stores_fee_inherit_parent")} (${fmtRate(platform.fee_percent, platform.fixed_fee)})`
            : t("admin_stores_fee_inherit_parent");

  return (
    <section className="grid gap-4 lg:grid-cols-2">
      <div className={panelClass()}>
        <h2 className="text-sm font-semibold text-sam-fg">{t("admin_stores_fee_select_target")}</h2>
        <fieldset className="mt-3 flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="industry-level"
              checked={industryLevel === "category"}
              onChange={() => onLevel("category")}
            />
            {t("admin_stores_fee_level_primary")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="industry-level"
              checked={industryLevel === "topic"}
              onChange={() => onLevel("topic")}
            />
            {t("admin_stores_fee_level_secondary")}
          </label>
        </fieldset>

        {industryLevel === "category" ? (
          <ul className="mt-3 max-h-[28rem] space-y-1 overflow-y-auto">
            {overview.categories.map((cat) => (
              <li key={cat.category_id}>
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-ui-rect border px-3 py-2 text-sm ${
                    selectedCategoryId === cat.category_id
                      ? "border-sam-ink bg-sam-app"
                      : "border-sam-border-soft"
                  }`}
                >
                  <input
                    type="radio"
                    name="industry-category"
                    className="mt-1"
                    checked={selectedCategoryId === cat.category_id}
                    onChange={() => onSelectCategory(cat.category_id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-sam-fg">{cat.name}</span>
                    <span className="mt-0.5 block tabular-nums text-sam-muted">
                      {cat.policy
                        ? fmtRate(cat.policy.fee_percent, cat.policy.fixed_fee)
                        : t("admin_stores_fee_inherit_parent")}{" "}
                      · {t("admin_stores_fee_kpi_count_stores", { count: cat.store_count })}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-3 space-y-3">
            <label className="block text-sm">
              <span className="text-sam-muted">{t("admin_stores_fee_level_primary")}</span>
              <select
                className="mt-1 w-full rounded border border-sam-border px-2 py-1.5 text-sm"
                value={selectedCategoryId ?? ""}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id) onSelectCategory(id);
                }}
              >
                <option value="">{t("admin_stores_fee_select_primary_first")}</option>
                {overview.categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <ul className="max-h-[22rem] space-y-1 overflow-y-auto">
              {childTopics.map((tp) => (
                <li key={tp.topic_id}>
                  <label
                    className={`flex cursor-pointer items-start gap-2 rounded-ui-rect border px-3 py-2 text-sm ${
                      selectedTopicId === tp.topic_id
                        ? "border-sam-ink bg-sam-app"
                        : "border-sam-border-soft"
                    }`}
                  >
                    <input
                      type="radio"
                      name="industry-topic"
                      className="mt-1"
                      checked={selectedTopicId === tp.topic_id}
                      onChange={() => onSelectTopic(tp.topic_id, tp.category_id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium text-sam-fg">{tp.name}</span>
                      <span className="mt-0.5 block tabular-nums text-sam-muted">
                        {tp.policy
                          ? fmtRate(tp.policy.fee_percent, tp.policy.fixed_fee)
                          : t("admin_stores_fee_inherit_parent")}{" "}
                        · {t("admin_stores_fee_kpi_count_stores", { count: tp.store_count })}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
              {selectedCategory && childTopics.length === 0 ? (
                <p className="text-sm text-sam-muted">{t("admin_stores_fee_no_topics")}</p>
              ) : null}
            </ul>
          </div>
        )}
      </div>

      <div className={panelClass()}>
        <h2 className="text-sm font-semibold text-sam-fg">{t("admin_stores_fee_apply_panel_title")}</h2>
        {!active ? (
          <p className="mt-3 text-sm text-sam-muted">{t("admin_stores_fee_select_target_hint")}</p>
        ) : (
          <div className="mt-3 space-y-3">
            <div>
              <p className="sam-text-helper text-sam-muted">{t("admin_stores_fee_apply_target")}</p>
              <p className="font-medium text-sam-fg">
                {industryLevel === "category"
                  ? `${t("admin_stores_fee_level_primary")}: ${selectedCategory?.name}`
                  : `${t("admin_stores_fee_level_secondary")}: ${selectedCategory?.name} > ${selectedTopic?.name}`}
              </p>
            </div>
            <div>
              <p className="sam-text-helper text-sam-muted">{t("admin_stores_fee_current_rate")}</p>
              <p className="text-[16px] font-semibold tabular-nums text-sam-fg">{currentRate}</p>
            </div>
            <div className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 sam-text-xxs text-sam-muted">
              <p>{t("admin_stores_fee_apply_semantics")}</p>
              {industryLevel === "category" && selectedCategory ? (
                <p className="mt-1">
                  {t("admin_stores_fee_impact_would", { n: selectedCategory.would_apply_store_count })} ·{" "}
                  {t("admin_stores_fee_impact_override", { n: selectedCategory.override_store_count })} ·{" "}
                  {t("admin_stores_fee_impact_topic", { n: selectedCategory.topic_wins_store_count })}
                </p>
              ) : null}
              {industryLevel === "topic" && selectedTopic ? (
                <p className="mt-1">
                  {t("admin_stores_fee_impact_would", { n: selectedTopic.would_apply_store_count })} ·{" "}
                  {t("admin_stores_fee_impact_override", { n: selectedTopic.override_store_count })}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <AdminActionButton variant="primary" disabled={busy} onClick={industryLevel === "category" ? onApplyCategory : onApplyTopic}>
                {t("admin_stores_fee_bulk_apply_open")}
              </AdminActionButton>
              {industryLevel === "category" && selectedCategory?.policy ? (
                <AdminActionButton variant="secondary" disabled={busy} onClick={() => onDeactivate(selectedCategory.policy!.id)}>
                  {t("admin_stores_fee_deactivate")}
                </AdminActionButton>
              ) : null}
              {industryLevel === "topic" && selectedTopic?.policy ? (
                <AdminActionButton variant="secondary" disabled={busy} onClick={() => onDeactivate(selectedTopic.policy!.id)}>
                  {t("admin_stores_fee_deactivate")}
                </AdminActionButton>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function StoresApplyTab({
  t,
  busy,
  overview,
  ko,
  listQuery,
  filteredStores,
  storeTotal,
  storeLoading,
  storeLoadError,
  selectedStoreIds,
  onToggleStore,
  onToggleAllFiltered,
  onApplyOne,
  onApplyBulk,
  onClearOverride,
}: {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  busy: boolean;
  overview: Overview;
  ko: boolean;
  listQuery: UseAdminListQueryResult<"cat">;
  filteredStores: OverviewStore[];
  /** 서버 전체 건수 (검색·업종 필터 적용 후) */
  storeTotal: number;
  storeLoading: boolean;
  storeLoadError: { code: string; status?: number } | null;
  selectedStoreIds: string[];
  onToggleStore: (s: OverviewStore) => void;
  onToggleAllFiltered: () => void;
  onApplyOne: (s: OverviewStore) => void;
  onApplyBulk: () => void;
  onClearOverride: (policyId: string) => void;
}) {
  const allFilteredSelected =
    filteredStores.length > 0 &&
    filteredStores.every((s) => selectedStoreIds.includes(s.store_id));

  return (
    <section className={panelClass()}>
      <h2 className="text-sm font-semibold text-sam-fg">{t("admin_stores_fee_stores_title")}</h2>
      <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_stores_fee_stores_bulk_help")}</p>
      <AdminFilterBar
        className="mt-3"
        ko={ko}
        draft={listQuery.draft}
        onDraftChange={listQuery.setDraft}
        onSubmit={listQuery.submit}
        onReset={listQuery.reset}
        showPeriod={false}
        searchPlaceholder={t("admin_stores_fee_search_store_list")}
      >
        <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
          {t("admin_stores_fee_th_taxonomy")}
          <select
            className="h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-2 sam-text-helper text-sam-fg"
            value={listQuery.query.extras.cat}
            onChange={(e) => listQuery.setExtra("cat", e.target.value)}
          >
            <option value="">{t("admin_stores_fee_filter_all")}</option>
            {overview.categories.map((c) => (
              <option key={c.category_id} value={c.category_id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </AdminFilterBar>
      <div className="mt-2 flex justify-end">
        {/* 필터 바 [조회] 가 primary — 일괄 적용은 secondary (화면당 primary 1개) */}
        <AdminActionButton variant="secondary" size="sm" disabled={busy || selectedStoreIds.length === 0} onClick={onApplyBulk}>
          {t("admin_stores_fee_bulk_apply", { n: selectedStoreIds.length })}
        </AdminActionButton>
      </div>
      {storeLoadError ? (
        <div className="mt-3">
          <AdminErrorState
            ko={ko}
            code={storeLoadError.code}
            httpStatus={storeLoadError.status}
            onRetry={listQuery.refresh}
          />
        </div>
      ) : null}
      {filteredStores.length === 0 && !storeLoading && !storeLoadError ? (
        <div className="mt-3">
          <AdminEmptyState
            ko={ko}
            onReset={listQuery.isFiltered ? listQuery.reset : undefined}
          />
        </div>
      ) : null}
      <div className={`mt-3 overflow-x-auto ${filteredStores.length === 0 ? "hidden" : ""}`}>
        <table className="min-w-[920px] w-full text-left sam-text-body-secondary">
          <thead className="border-b border-sam-border-soft bg-sam-app text-sam-muted">
            <tr>
              <th className="px-3 py-2">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={onToggleAllFiltered}
                  aria-label={t("admin_stores_fee_bulk_select_all")}
                />
              </th>
              <th className="px-3 py-2">{t("admin_stores_fee_th_store")}</th>
              <th className="px-3 py-2">{t("admin_stores_fee_th_taxonomy")}</th>
              <th className="px-3 py-2">{t("admin_stores_fee_th_effective")}</th>
              <th className="px-3 py-2">{t("admin_stores_fee_th_reason")}</th>
              <th className="px-3 py-2">{t("admin_stores_settlements_th_action")}</th>
            </tr>
          </thead>
          <tbody>
            {filteredStores.map((s) => (
              <tr key={s.store_id} className="border-b border-sam-border-soft">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selectedStoreIds.includes(s.store_id)}
                    onChange={() => onToggleStore(s)}
                  />
                </td>
                <td className="px-3 py-2 font-medium text-sam-fg">{s.store_name}</td>
                <td className="px-3 py-2 text-sam-muted">
                  {[s.category_name, s.topic_name].filter(Boolean).join(" > ") || "—"}
                </td>
                <td className="px-3 py-2 tabular-nums font-medium">
                  {s.effective.missing
                    ? t("admin_stores_fee_reason_missing")
                    : fmtRate(s.effective.fee_percent, s.effective.fixed_fee)}
                </td>
                <td className="px-3 py-2 text-sam-muted">{t(reasonKey(s.effective.scope))}</td>
                <td className="px-3 py-2">
                  <AdminActionButton variant="ghost" size="sm" disabled={busy} onClick={() => onApplyOne(s)}>
                    {t("admin_stores_fee_set_rate")}
                  </AdminActionButton>
                  {s.has_store_override && s.ladder.store.policy_id ? (
                    <AdminActionButton variant="quiet" size="sm" className="ml-2" disabled={busy} onClick={() => onClearOverride(s.ladder.store.policy_id!)}>
                      {t("admin_stores_fee_clear_override")}
                    </AdminActionButton>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AdminPagination
        className="mt-3"
        ko={ko}
        page={listQuery.query.page}
        size={listQuery.query.size}
        total={storeTotal}
        onPageChange={listQuery.setPage}
        onSizeChange={listQuery.setSize}
        disabled={storeLoading}
      />
    </section>
  );
}

function VerifyTab({
  t,
  rows,
  mismatchOnly,
  storeQuery,
  mismatchCount,
  sampleN,
  loadFailed,
  onMismatchOnly,
  onStoreQuery,
}: {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  rows: VerifyRow[];
  mismatchOnly: boolean;
  storeQuery: string;
  mismatchCount: number;
  sampleN: number;
  loadFailed: boolean;
  onMismatchOnly: (v: boolean) => void;
  onStoreQuery: (v: string) => void;
}) {
  return (
    <section className={panelClass()}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-sam-fg">{t("admin_stores_fee_verify_title")}</h2>
          {loadFailed ? (
            <p className="mt-1 sam-text-helper text-sam-danger" role="alert" data-fee-verify-load-failed="1">
              {t("admin_dfa_fee_verify_load_failed")}
            </p>
          ) : (
            <p className="mt-1 sam-text-helper text-sam-muted">
              {t("admin_stores_fee_verify_sample_n", { n: sampleN })}
              {mismatchCount > 0
                ? ` · ${t("admin_stores_fee_verify_mismatch_count", { count: mismatchCount })}`
                : ""}
            </p>
          )}
          <p className="mt-1 sam-text-xxs text-sam-muted">{t("admin_stores_fee_settlement_note")}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={mismatchOnly}
            onChange={(e) => onMismatchOnly(e.target.checked)}
          />
          {t("admin_stores_fee_verify_mismatch_only")}
        </label>
      </div>
      <input
        className="mt-3 w-full max-w-md rounded border border-sam-border px-2 py-1.5 text-sm"
        placeholder={t("admin_stores_fee_search_store_list")}
        value={storeQuery}
        onChange={(e) => onStoreQuery(e.target.value)}
      />
      {loadFailed ? null : rows.length === 0 ? (
        <p className="mt-3 text-sm text-sam-muted">{t("admin_stores_fee_verify_empty")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-[980px] w-full text-left sam-text-body-secondary">
            <thead className="border-b border-sam-border-soft bg-sam-app text-sam-muted">
              <tr>
                <th className="px-3 py-2">{t("admin_stores_fee_th_store")}</th>
                <th className="px-3 py-2">{t("admin_stores_settlements_th_order_id")}</th>
                <th className="px-3 py-2">{t("admin_stores_fee_verify_policy")}</th>
                <th className="px-3 py-2">{t("admin_stores_fee_verify_calc")}</th>
                <th className="px-3 py-2">{t("admin_stores_fee_verify_settlement")}</th>
                <th className="px-3 py-2">{t("admin_stores_fee_verify_result")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.settlement_id} className="border-b border-sam-border-soft">
                  <td className="px-3 py-2">{r.store_name}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {r.order_id_short}
                    <span className="mt-0.5 block text-sam-muted">{fmtMoney(r.gross_amount)}</span>
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {fmtRate(r.policy_fee_percent, r.policy_fixed_fee ?? 0)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{fmtMoney(r.calculated_fee_amount)}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {fmtRate(r.settlement_fee_percent, r.settlement_fixed_fee ?? 0)}
                    <span className="mt-0.5 block">{fmtMoney(r.settlement_fee_amount)}</span>
                    {(r.relief_amount ?? 0) > 0 ? (
                      <span className="mt-0.5 block text-sam-success" data-fee-verify-relief="1">
                        {t("admin_fee_relief_verify_relief_line", { amount: fmtMoney(r.relief_amount ?? 0) })}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {r.matched ? (
                      <span className="text-sam-success">{t("admin_stores_fee_verify_match")}</span>
                    ) : (
                      <span className="text-sam-danger">{t("admin_stores_fee_verify_mismatch")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function HistoryTab({
  overview,
  t,
  historyToken,
}: {
  overview: Overview;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  historyToken: number;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={panelClass()}>
        <h2 className="text-sm font-semibold text-sam-fg">{t("admin_stores_fee_section_scheduled")}</h2>
        {overview.scheduled_error ? (
          <p className="mt-3 text-sm text-sam-danger" role="alert" data-fee-schedule-load-failed="1">
            {t("admin_dfa_fee_schedule_load_failed")}
          </p>
        ) : overview.scheduled_changes.length === 0 ? (
          <p className="mt-3 text-sm text-sam-muted">{t("admin_stores_fee_schedule_empty")}</p>
        ) : (
          <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto">
            {overview.scheduled_changes.map((row) => (
              <li
                key={row.id}
                className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 text-sm"
              >
                <p className="font-medium text-sam-fg">{row.target_label}</p>
                <p className="mt-0.5 tabular-nums text-sam-muted">
                  {fmtRate(row.fee_percent, row.fixed_fee)} · {fmtDate(row.starts_at)}
                  {row.ends_at ? ` → ${fmtDate(row.ends_at)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* DEF-2: 이력 = 감사 기록 (변경자·사유·이전/이후). */}
      <section className={panelClass()}>
        <AdminConfigAuditHistoryPanel scope="fee_policy" refreshToken={historyToken} />
      </section>
    </div>
  );
}

function ApplyModal({
  t,
  busy,
  applyTarget,
  feePercent,
  fixedFee,
  timing,
  startsAt,
  endsAt,
  memo,
  applyRateValid,
  previewGross,
  previewAmount,
  scopeStoreCount,
  supersedesExisting,
  confirmOpen,
  onFeePercent,
  onFixedFee,
  onTiming,
  onStartsAt,
  onEndsAt,
  onMemo,
  onClose,
  onRequestConfirm,
  onCancelConfirm,
  onSubmit,
  errorText,
}: {
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  busy: boolean;
  applyTarget: ApplyTarget;
  feePercent: string;
  fixedFee: string;
  timing: Timing;
  startsAt: string;
  endsAt: string;
  memo: string;
  applyRateValid: boolean;
  previewGross: number;
  previewAmount: number | null;
  /** 저장 전 미리보기 — 이 변경이 적용되는 매장 수 (매장 개별 수수료가 있는 매장 제외). */
  scopeStoreCount: number | null;
  /** 예약 변경 시 기존 정책을 시작 시각에 종료하는지. */
  supersedesExisting: boolean;
  confirmOpen: boolean;
  onFeePercent: (v: string) => void;
  onFixedFee: (v: string) => void;
  onTiming: (v: Timing) => void;
  onStartsAt: (v: string) => void;
  onEndsAt: (v: string) => void;
  onMemo: (v: string) => void;
  onClose: () => void;
  onRequestConfirm: () => void;
  onCancelConfirm: () => void;
  onSubmit: () => void;
  /** 저장 실패 사유 — 모달이 열린 채 남으므로 페이지 배너(오버레이 뒤) 대신 모달 안에도 표시한다. */
  errorText: string | null;
}) {
  const targetLabel =
    applyTarget.kind === "default"
      ? t("admin_stores_fee_scope_default")
      : applyTarget.kind === "category"
        ? `${t("admin_stores_fee_level_primary")}: ${applyTarget.name}`
        : applyTarget.kind === "topic"
          ? `${t("admin_stores_fee_level_secondary")}: ${applyTarget.name}`
          : applyTarget.kind === "stores_bulk"
            ? t("admin_stores_fee_bulk_selected", { n: applyTarget.stores.length })
            : `${t("admin_stores_fee_scope_store")}: ${applyTarget.name}`;

  const rateLabel = applyRateValid
    ? fmtRate(Number(feePercent), Math.round(Number(fixedFee) || 0))
    : "—";
  const whenLabel =
    timing === "now"
      ? t("admin_stores_fee_when_now")
      : t("admin_stores_fee_when_schedule", { date: startsAt || "—" });

  return (
    <DibayOverlayRoot open onClose={onClose} dismissible={!busy} placement="center" zRole="dialog">
      <div
        className={`${OverlayUi.dialogPanel} !max-w-lg max-h-[90vh] overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={OverlayUi.title}>
          {confirmOpen ? t("admin_stores_fee_confirm_apply") : t("admin_stores_fee_apply_title")}
        </h2>
        <div className={`${OverlayUi.body} mt-3 space-y-3`}>
          {confirmOpen ? (
            <div className="space-y-2 text-sm">
              <p>{t("admin_stores_fee_confirm_body", { target: targetLabel, rate: rateLabel, when: whenLabel })}</p>
              {/* DEF-3: 저장 전 미리보기 — 적용 시작 시각 · 대상 범위 */}
              <dl className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 sam-text-helper">
                <div className="flex justify-between gap-3">
                  <dt className="text-sam-muted">{t("admin_r4c_fee_preview_start")}</dt>
                  <dd className="text-right text-sam-fg">
                    {timing === "now"
                      ? t("admin_r4c_fee_preview_start_now")
                      : t("admin_r4c_fee_preview_start_at", { date: startsAt || "—" })}
                  </dd>
                </div>
                <div className="mt-1 flex justify-between gap-3">
                  <dt className="text-sam-muted">{t("admin_r4c_fee_preview_scope")}</dt>
                  <dd className="text-right text-sam-fg">
                    {scopeStoreCount != null
                      ? t("admin_r4c_fee_preview_scope_stores", { n: scopeStoreCount })
                      : "—"}
                  </dd>
                </div>
                {timing === "schedule" && supersedesExisting ? (
                  <p className="mt-1 text-sam-muted">{t("admin_r4c_fee_preview_supersede")}</p>
                ) : null}
                {memo.trim() ? (
                  <div className="mt-1 flex justify-between gap-3">
                    <dt className="text-sam-muted">{t("admin_stores_fee_apply_reason")}</dt>
                    <dd className="text-right text-sam-fg">{memo.trim()}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="tabular-nums text-sam-muted">
                {t("admin_stores_fee_rate_formula_preview", {
                  gross: formatAdminNumber(previewGross),
                  fee: previewAmount != null ? formatAdminNumber(previewAmount) : "—",
                })}
              </p>
              <p className="sam-text-xxs text-sam-muted">{t("admin_stores_fee_settlement_note")}</p>
              {timing === "now" ? (
                <p className="sam-text-xxs text-sam-muted">{t("admin_stores_fee_immediate_apply_note")}</p>
              ) : null}
            </div>
          ) : (
            <>
              <div>
                <p className={OverlayUi.caption}>{t("admin_stores_fee_apply_target")}</p>
                <p className="text-sm text-sam-fg">{targetLabel}</p>
              </div>
              <label className="block">
                <span className={OverlayUi.caption}>{t("admin_stores_fee_apply_rate")}</span>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    className="w-28 rounded border border-sam-border px-2 py-1.5 text-sm"
                    value={feePercent}
                    onChange={(e) => onFeePercent(e.target.value)}
                    inputMode="decimal"
                  />
                  <span className="text-sm text-sam-muted">%</span>
                </div>
              </label>
              <label className="block">
                <span className={OverlayUi.caption}>{t("admin_stores_fee_fixed_php")}</span>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    className="w-28 rounded border border-sam-border px-2 py-1.5 text-sm"
                    value={fixedFee}
                    onChange={(e) => onFixedFee(e.target.value)}
                    inputMode="numeric"
                  />
                  <span className="text-sm text-sam-muted">PHP</span>
                </div>
              </label>
              {applyRateValid ? (
                <p className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 text-sm tabular-nums">
                  {t("admin_stores_fee_new_rate")}: <strong>{rateLabel}</strong>
                  <span className="mt-1 block sam-text-xxs text-sam-muted">
                    {t("admin_stores_fee_rate_formula_preview", {
                      gross: formatAdminNumber(previewGross),
                      fee: String(previewAmount ?? "—"),
                    })}
                  </span>
                </p>
              ) : null}
              <fieldset>
                <legend className={OverlayUi.caption}>{t("admin_stores_fee_apply_timing")}</legend>
                <label className="mt-1 flex items-center gap-2 text-sm">
                  <input type="radio" checked={timing === "now"} onChange={() => onTiming("now")} />
                  {t("admin_stores_fee_apply_now")}
                </label>
                <label className="mt-1 flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    checked={timing === "schedule"}
                    onChange={() => onTiming("schedule")}
                  />
                  {t("admin_stores_fee_apply_schedule")}
                </label>
                {timing === "schedule" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <label className="text-sm">
                      <span className="text-sam-muted">{t("admin_stores_fee_schedule_start")}</span>
                      <input
                        type="date"
                        className="mt-1 block rounded border border-sam-border px-2 py-1.5 text-sm"
                        value={startsAt}
                        onChange={(e) => onStartsAt(e.target.value)}
                      />
                    </label>
                    <label className="text-sm">
                      <span className="text-sam-muted">{t("admin_stores_fee_schedule_end")}</span>
                      <input
                        type="date"
                        className="mt-1 block rounded border border-sam-border px-2 py-1.5 text-sm"
                        value={endsAt}
                        onChange={(e) => onEndsAt(e.target.value)}
                      />
                    </label>
                  </div>
                ) : null}
              </fieldset>
              <label className="block">
                <span className={OverlayUi.caption}>{t("admin_stores_fee_apply_reason")}</span>
                <textarea
                  className="mt-1 w-full rounded border border-sam-border px-2 py-1.5 text-sm"
                  rows={2}
                  value={memo}
                  onChange={(e) => onMemo(e.target.value)}
                  placeholder={t("admin_stores_fee_change_reason_placeholder")}
                />
                <span className="mt-0.5 block sam-text-xxs text-sam-muted">{t("admin_r4c_fee_reason_required_hint")}</span>
              </label>
            </>
          )}
        </div>
        {errorText ? (
          <p
            role="alert"
            className="mt-3 rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning"
          >
            {errorText}
          </p>
        ) : null}
        <div className={`${OverlayUi.actionsRow} mt-4`}>
          {confirmOpen ? (
            <>
              <DibayOverlayButton roleTone="secondary" disabled={busy} onClick={onCancelConfirm}>
                {t("admin_stores_fee_apply_cancel")}
              </DibayOverlayButton>
              <DibayOverlayButton roleTone="primary" disabled={busy} onClick={onSubmit}>
                {t("admin_stores_fee_apply_submit")}
              </DibayOverlayButton>
            </>
          ) : (
            <>
              <DibayOverlayButton roleTone="secondary" disabled={busy} onClick={onClose}>
                {t("admin_stores_fee_apply_cancel")}
              </DibayOverlayButton>
              <DibayOverlayButton
                roleTone="primary"
                disabled={
                  busy ||
                  !applyRateValid ||
                  memo.trim().length < 2 ||
                  (timing === "schedule" && !startsAt.trim())
                }
                onClick={onRequestConfirm}
              >
                {t("admin_stores_fee_confirm_apply")}
              </DibayOverlayButton>
            </>
          )}
        </div>
      </div>
    </DibayOverlayRoot>
  );
}
