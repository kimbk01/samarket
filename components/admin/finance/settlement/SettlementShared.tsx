"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";
import { DEFAULT_PERMISSIONS_BY_ROLE } from "@/lib/admin-users/admin-permissions";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  parseSettlementSource,
  formatSettlementInt,
  settlementOrderStatusKind,
  type SettlementPermission,
  type SettlementUnit,
} from "@/lib/finance/settlement/settlement-contract";

/** 회원 = 파랑(관리자 콘솔 강조색), 매장 = 초록(성공색) — 기존 토큰만 */
export type SettlementSide = "member" | "store" | "neutral";

export const SIDE_HEAD_CLASS: Record<SettlementSide, string> = {
  member: "bg-[var(--admin-console-accent)] text-[var(--admin-console-surface)]",
  store: "bg-sam-success text-sam-surface",
  neutral: "border-b border-sam-border bg-sam-app text-sam-fg",
};

export const SIDE_TH_CLASS: Record<SettlementSide, string> = {
  member: "bg-[var(--admin-console-active-bg)] text-[var(--admin-console-accent)]",
  store: "bg-sam-success-soft text-sam-success",
  neutral: "bg-sam-app text-sam-fg",
};

export const SIDE_NUM_CLASS: Record<SettlementSide, string> = {
  member: "text-[var(--admin-console-accent)]",
  store: "text-sam-success",
  neutral: "text-sam-fg",
};

export function SideBadge({ side, children }: { side: "member" | "store"; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[12px] font-semibold ${SIDE_TH_CLASS[side]}`}
      data-settlement-side={side}
    >
      {children}
    </span>
  );
}

export function FlagBadge({ tone, children }: { tone: "danger" | "warning" | "neutral"; children: ReactNode }) {
  const cls =
    tone === "danger"
      ? "bg-sam-danger-soft text-sam-danger"
      : tone === "warning"
        ? "bg-sam-warning-soft text-sam-warning"
        : "bg-sam-surface-muted text-sam-muted";
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${cls}`}>{children}</span>;
}

const PERMISSION_KEYS: Record<SettlementPermission, MessageKey> = {
  point: "admin_perm_point",
  business: "admin_perm_business",
  master: "admin_fin_settle_perm_master",
};

/** 처리 권한 칸 — 권한 이름 + 운영자 기본 권한에 들어 있으면 「운영자 기본」 표식 (감사 A1) */
export function SettlementPermissionCell({ permission }: { permission: SettlementPermission }) {
  const { t } = useI18n();
  const operatorDefault =
    permission !== "master" && (DEFAULT_PERMISSIONS_BY_ROLE.operator as readonly string[]).includes(permission);
  return (
    <span className="inline-flex items-center gap-1" data-settlement-permission={permission}>
      {t(PERMISSION_KEYS[permission])}
      {operatorDefault ? <FlagBadge tone="warning">{t("admin_fin_settle_perm_operator_default")}</FlagBadge> : null}
    </span>
  );
}

type FetchState<T> = { query: string | null; data: T | null; error: string | null; status?: number; loading: boolean };
type FetchResult = { ok: boolean; status: number; json: { ok?: boolean; error?: string; data?: unknown } };

/** 같은 주소를 동시에 여러 부품이 읽으면 요청 1건만 보낸다 (상세 합계 칸 + 장부 첫 쪽 등). 끝나면 지운다 — 결과를 캐시하지 않는다. */
const inflight = new Map<string, Promise<FetchResult>>();
function fetchSettlementOnce(query: string, fresh = false): Promise<FetchResult> {
  // 다시 읽기(reload)는 진행 중인 같은 요청을 재사용하지 않는다 — 조정 직후 이전 결과를 받지 않게
  const hit = fresh ? undefined : inflight.get(query);
  if (hit) return hit;
  const p = fetch(`/api/admin/finance/settlement?${query}`, { credentials: "include", cache: "no-store" })
    .then(async (res) => ({ ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as FetchResult["json"] }))
    .finally(() => {
      if (inflight.get(query) === p) inflight.delete(query);
    });
  inflight.set(query, p);
  return p;
}

/** 처리 대기·관리자 조치는 지금 할 일이라 API 가 운영 현재만 읽는다 → 보관 기록 표시를 붙이지 않는다(전환 때 다시 읽지 않음) */
const LIVE_ONLY_VIEWS = new Set(["queue", "actions"]);
function withSource(rawQuery: string, archive: boolean): string {
  if (!archive) return rawQuery;
  const view = new URLSearchParams(rawQuery).get("view") ?? "";
  if (LIVE_ONLY_VIEWS.has(view)) return rawQuery;
  return `${rawQuery}${rawQuery ? "&" : ""}src=archive`;
}

/**
 * 결제·정산 API 1회 읽기 — 주소(query)가 바뀌면 다시 읽고, 늦게 온 이전 응답·닫힌 뒤 온 응답은 버린다. query null = 읽지 않음.
 * 다른 주소로 받은 결과(예: 닫았다 다시 연 정산서의 이전 기간)는 새 주소 결과가 올 때까지 보이지 않는다.
 * 「삭제 전 보관 기록」(주소 src=archive)이면 장부·정산서 조회에 같은 값을 붙인다.
 */
export function useSettlementFetch<T>(rawQuery: string | null, pick: "data" | "root" = "data") {
  const archive = parseSettlementSource(useSearchParams()?.get("src")) === "archive";
  const query = rawQuery == null ? null : withSource(rawQuery, archive);
  const [state, setState] = useState<FetchState<T>>({ query: null, data: null, error: null, loading: query != null });
  const seq = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (fresh = false) => {
    if (query == null) return;
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const r = await fetchSettlementOnce(query, fresh);
      if (!alive.current || id !== seq.current) return;
      if (!r.ok || !r.json.ok) {
        setState({ query, data: null, error: adminSafeErrorCode(r.json.error, "load_failed"), status: r.status, loading: false });
        return;
      }
      setState({ query, data: (pick === "root" ? r.json : r.json.data) as T, error: null, loading: false });
    } catch {
      if (alive.current && id === seq.current) setState({ query, data: null, error: "network_error", loading: false });
    }
  }, [query, pick]);

  useEffect(() => {
    void load();
  }, [load]);

  const same = state.query === query;
  return {
    data: same ? state.data : null,
    error: same ? state.error : null,
    status: same ? state.status : undefined,
    loading: state.loading || !same,
    reload: () => load(true),
  };
}

/** 「운영 현재 | 삭제 전 보관 기록」 — 화면 전체가 같은 값을 본다 (빈 줄 버튼·보관 기록에서 막을 동작) */
export type SettlementSourceState = { archive: boolean; canArchive: boolean; setArchive: (v: boolean) => void };
export const SettlementSourceContext = createContext<SettlementSourceState>({ archive: false, canArchive: false, setArchive: () => {} });
export function useSettlementSource(): SettlementSourceState {
  return useContext(SettlementSourceContext);
}

/** 빈 줄 — 운영 현재에서 보관 기록을 볼 수 있으면 「삭제 전 보관 기록 보기」 버튼 (시안 emptyRow) */
export function SettlementEmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  const { t } = useI18n();
  const src = useSettlementSource();
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-6 text-center text-sam-muted">
        {children}
        {!src.archive && src.canArchive ? (
          <>
            {" "}
            <AdminChipButton selected={false} onClick={() => src.setArchive(true)} data-settlement-empty-archive="1">
              {t("admin_fin_settle_src_archive_view")}
            </AdminChipButton>
          </>
        ) : null}
      </td>
    </tr>
  );
}

export type SettlementTile = {
  label: string;
  value: string;
  note?: ReactNode;
  side: SettlementSide;
  negative?: boolean;
  onClick?: () => void;
  testId?: string;
};

export function SettlementTiles({ tiles, cols = 4 }: { tiles: readonly SettlementTile[]; cols?: 2 | 4 }) {
  return (
    <div
      className={`grid grid-cols-2 gap-px bg-sam-border ${cols === 4 ? "lg:grid-cols-4" : ""}`}
      data-settlement-tiles="1"
    >
      {tiles.map((tile) => {
        const body = (
          <>
            <div className="text-[12px] text-sam-muted">{tile.label}</div>
            <div
              className={`mt-0.5 break-all text-[20px] font-bold tabular-nums ${tile.negative ? "text-sam-danger" : SIDE_NUM_CLASS[tile.side]}`}
            >
              {tile.value}
            </div>
            {tile.note ? <div className="mt-0.5 text-[12px] text-sam-muted">{tile.note}</div> : null}
          </>
        );
        return tile.onClick ? (
          <AdminListItemButton
            key={tile.label}
            className="!rounded-none bg-sam-surface !px-3 !py-2.5"
            onClick={tile.onClick}
            data-settlement-tile={tile.testId ?? tile.label}
          >
            {body}
          </AdminListItemButton>
        ) : (
          <div key={tile.label} className="bg-sam-surface px-3 py-2.5" data-settlement-tile={tile.testId ?? tile.label}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

export function SettlementCard({
  side,
  title,
  aside,
  children,
}: {
  side: SettlementSide;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface" data-settlement-card={side}>
      <div className={`flex items-center justify-between gap-2 px-3 py-2 text-[14px] font-bold ${SIDE_HEAD_CLASS[side]}`}>
        <span className="whitespace-nowrap">{title}</span>
        {aside ? <span className="text-right text-[12px] font-medium opacity-90">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** 표 바깥 상자 — 화면 가로 넘침 없이 표 안에서만 가로 스크롤 */
export function SettlementTableBox({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="min-w-0">
      <AdminManagementTableViewport className="rounded-t-ui-rect [-webkit-overflow-scrolling:touch]">
        <table className="w-full border-collapse text-[13px]">{children}</table>
      </AdminManagementTableViewport>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-ui-rect border border-t-0 border-sam-border bg-sam-surface px-2.5 py-2 text-[12px] text-sam-muted">
        {footer ?? <span />}
      </div>
    </div>
  );
}

export const TH = "whitespace-nowrap border-b border-sam-border px-2 py-2 text-right font-semibold first:sticky first:left-0 first:z-[1] first:text-left";
export const TD = "whitespace-nowrap border-b border-sam-border px-2 py-2 text-right tabular-nums first:sticky first:left-0 first:z-[1] first:bg-inherit first:text-left";
export const TD_LEFT = "whitespace-nowrap border-b border-sam-border px-2 py-2 text-left";
export const TR_TOTAL = "bg-sam-warning-soft font-bold";
export const TR_GO = "cursor-pointer bg-sam-surface hover:bg-sam-app focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--admin-console-accent)]";

/** 누를 수 있는 표 줄 — Enter·Space 로도 연다 */
export function rowGoProps(onGo: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    className: TR_GO,
    onClick: onGo,
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onGo();
      }
    },
  };
}

export function negClass(v: number): string {
  return v < 0 ? "text-sam-danger" : "";
}

export function SettlementPager({
  total,
  offset,
  pageSize,
  onOffset,
  disabled,
  lead,
}: {
  total: number;
  offset: number;
  pageSize: number;
  onOffset: (next: number) => void;
  disabled?: boolean;
  lead?: ReactNode;
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.floor(offset / pageSize) + 1;
  return (
    <>
      <span>
        {lead ? <>{lead} · </> : null}
        {t("admin_fin_settle_pager", {
          total: formatSettlementInt(total),
          from: formatSettlementInt(total ? offset + 1 : 0),
          to: formatSettlementInt(Math.min(total, offset + pageSize)),
        })}
      </span>
      <span className="flex items-center gap-2">
        <AdminActionButton
          variant="secondary"
          size="sm"
          disabled={disabled || offset <= 0}
          onClick={() => onOffset(Math.max(0, offset - pageSize))}
        >
          {t("admin_fin_settle_prev")}
        </AdminActionButton>
        <span className="tabular-nums">{t("admin_fin_settle_page_of", { page: String(page), pages: String(pages) })}</span>
        <AdminActionButton
          variant="secondary"
          size="sm"
          disabled={disabled || offset + pageSize >= total}
          onClick={() => onOffset(offset + pageSize)}
        >
          {t("admin_fin_settle_next")}
        </AdminActionButton>
      </span>
    </>
  );
}

const UNIT_KEYS: Record<SettlementUnit, MessageKey> = {
  day: "admin_fin_settle_unit_day",
  week: "admin_fin_settle_unit_week",
  month: "admin_fin_settle_unit_month",
};

export function unitLabelKey(unit: SettlementUnit): MessageKey {
  return UNIT_KEYS[unit];
}

export function UnitChips({ unit, onUnit }: { unit: SettlementUnit; onUnit: (u: SettlementUnit) => void }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex flex-wrap gap-1" data-settlement-unit={unit}>
      {(["day", "week", "month"] as const).map((u) => (
        <AdminChipButton key={u} selected={unit === u} onClick={() => onUnit(u)}>
          {t(UNIT_KEYS[u])}
        </AdminChipButton>
      ))}
    </span>
  );
}

const WEEKDAY_KEYS: readonly MessageKey[] = [
  "admin_fin_settle_wd_0",
  "admin_fin_settle_wd_1",
  "admin_fin_settle_wd_2",
  "admin_fin_settle_wd_3",
  "admin_fin_settle_wd_4",
  "admin_fin_settle_wd_5",
  "admin_fin_settle_wd_6",
];

export function useWeekdayNames(): string[] {
  const { t } = useI18n();
  return WEEKDAY_KEYS.map((k) => t(k));
}

const STATUS_KEYS: Record<ReturnType<typeof settlementOrderStatusKind>, MessageKey> = {
  completed: "admin_fin_settle_status_completed",
  cancelled: "admin_fin_settle_status_cancelled",
  refunded: "admin_fin_settle_status_refunded",
  in_progress: "admin_fin_settle_status_in_progress",
};

export function orderStatusKey(status: string): MessageKey {
  return STATUS_KEYS[settlementOrderStatusKind(status)];
}

const PM_KEYS: Record<string, MessageKey> = {
  cod: "admin_fin_settle_pm_cod",
  gcash: "admin_fin_settle_pm_gcash",
  bank_transfer: "admin_fin_settle_pm_bank_transfer",
  cash: "admin_fin_settle_pm_cash",
};

export function paymentMethodKey(method: string | null): MessageKey {
  return PM_KEYS[String(method ?? "").toLowerCase()] ?? "admin_fin_settle_pm_other";
}

/** 기간 이름 — 하루면 그 날, 아니면 「시작 ~ 끝」, 기간 없음 = 「전체 기간」 */
export function periodText(from: string | null, to: string | null, allLabel: string): string {
  if (!from && !to) return allLabel;
  if (from && to && from === to) return from;
  return `${from ?? "…"} ~ ${to ?? "…"}`;
}
