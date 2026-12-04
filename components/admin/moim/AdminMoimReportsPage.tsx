"use client";

/**
 * 모임 신고 큐 (설계 moim §8 「모임 신고 처리」) — M5 읽기 + M6 처리.
 * 상태 탭(접수·검토 중·조치·기각) · 대상 유형 필터 · 같은 모임 묶음 보기 · 상세 서랍(대상 미리보기·사유·신고자·같은 대상 이력·처리 폼).
 * M6: 모임 채팅방 메신저 신고 보기(설계 P11 — 읽기 전용, 처리는 기존 메신저 신고 화면).
 * 정보 공유 단독 운영 2단계: 기간(PHT 날짜 from/to, 접수 시각) 필터(E11) · 상태 탭 서버 건수(E10) ·
 * 행 전체를 누르면 상세 시트가 바로 열린다(§5-4 「행: 상세」 — 로컬 상태로 먼저 열고 주소는 `history.replaceState(null, …)` 로 맞춤).
 * 정보 공유 4단계 C12: 검색(모임 이름 · 신고자 · 신고 ID — 서버 `q`, 목록·묶음·메신저 보기·탭 건수 같은 조건).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  COMMUNITY_TD,
  CommunityFilterBar,
  CommunityFilterField,
  CommunityListBody,
  CommunityListPagination,
  CommunityListShell,
  CommunitySelect,
  CommunityTable,
  CommunityTabs,
  useCommunityListQuery,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { useCommunityAdminJson } from "@/components/admin/community/members/use-community-admin-data";
import { AdminFormSheet, AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { ADMIN_CTA_KEY } from "@/lib/admin/ui-standard/admin-cta";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import {
  MOIM_ADMIN_REPORT_TABS,
  MOIM_ADMIN_REPORT_TARGET_TYPES,
  type MoimAdminPerson,
} from "@/lib/admin/moim/moim-admin-contract";
import { MoimAdminGatedLink, MoimAdminNote, MoimAdminPersonCell, MoimAdminTime, useMoimReasonLabel, moimRoleKey } from "@/components/admin/moim/admin-moim-shared";
import { MoimReportDecisionPanel, type MoimReportDecisionBanner, type MoimReportResultAction } from "@/components/admin/moim/AdminMoimReportDecisionForm";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { adminChatLabel } from "@/lib/admin/status-labels/chat-status-labels";

type MoimRef = { name: string; status: string; platformState: string } | null;
type ReportRow = {
  id: string;
  moim_id: string;
  target_type: string;
  target_id: string;
  reason_code: string;
  detail: string | null;
  status: string;
  created_at: string;
  reporter: MoimAdminPerson | null;
  moim: MoimRef;
};
type GroupRow = { moimId: string; count: number; latestAt: string; types: Record<string, number>; moim: MoimRef };
/** 모임 채팅방(owner_domain='moim')의 메신저 신고 — 읽기 전용 */
type MessengerRow = {
  id: string;
  report_type: string;
  room_id: string | null;
  message_id: string | null;
  reason_type: string;
  reason_detail: string;
  status: string;
  created_at: string;
  moimId: string | null;
  scheduleId: string | null;
  moim: MoimRef;
  reporter: MoimAdminPerson | null;
  reported: MoimAdminPerson | null;
};
type ListResponse = {
  ok?: boolean;
  error?: string;
  total?: number;
  capped?: boolean;
  rows?: (ReportRow | GroupRow | MessengerRow)[];
  /** 상태 탭별 건수 (tabCounts=1) — 실패한 탭은 null */
  tabCounts?: Partial<Record<string, number | null>>;
};

/** 메신저 신고 처리 화면 (기존 메신저 신고 큐 — 방 대상으로 거름) */
function messengerQueueHref(roomId: string): string {
  return `/admin/chats/reported?type=messenger&status=all&target=${encodeURIComponent(roomId)}`;
}

const EXTRAS = ["type", "view", "reportId", "moimId"] as const;

export function AdminMoimReportsPage({ scopeTabs = null }: { scopeTabs?: ReactNode } = {}) {
  const router = useRouter();
  const { t, language } = useI18n();
  const { label: reasonLabel } = useMoimReasonLabel();
  const q = useCommunityListQuery({
    extras: EXTRAS,
    statuses: MOIM_ADMIN_REPORT_TABS,
    // 기본 = 처리 대기(접수 + 검토 중) — 종·사이드바·신고함 범위 탭 숫자와 같은 거름 (재감사 v2 1-1)
    defaults: { status: "open" },
    keepOnReset: { status: true },
  });
  const status = q.query.status || "open";
  const view = q.query.extras.view === "group" ? "group" : q.query.extras.view === "messenger" ? "messenger" : "list";
  // 기간(period/from/to) 포함 — 다른 정보 공유 목록과 같은 쿼리 · 탭 건수는 조회할 때마다 같은 조건으로 함께 받는다
  const params = q.apiParams({ omit: ["reportId"] });
  params.set("tabCounts", "1");
  const { state, reload } = useCommunityAdminJson<ListResponse>(`/api/admin/moim/reports?${params.toString()}`);
  const rows = state.data?.rows ?? [];
  const total = state.status === "ok" ? Number(state.data.total ?? 0) : null;
  const tabCounts = state.status === "error" ? null : (state.data?.tabCounts ?? null);
  /** 상세 시트 — 로컬 상태가 먼저(즉시 열림), 주소 `reportId` 는 서버 재조회 없이 맞춘다 */
  const [reportId, setReportIdState] = useState<string>(q.query.extras.reportId);
  const setReportId = (id: string) => {
    setReportIdState(id);
    if (typeof window === "undefined") return;
    const next = new URLSearchParams(window.location.search);
    if (id) next.set("reportId", id);
    else next.delete("reportId");
    const s = next.toString();
    // 첫 인자 null — Next 가 내부 상태를 복사하고 useSearchParams·라우터 주소를 함께 맞춘다(서버 재조회 없음).
    // 현재 state(`__NA`)를 넘기면 라우터 동기화를 건너뛴다 (정보 공유 신고함 `setOpenId` 와 같은 방식).
    window.history.replaceState(null, "", s ? `${window.location.pathname}?${s}` : window.location.pathname);
  };
  /** 행 누름 = 상세 — 행 안의 링크·버튼은 그 링크·버튼으로 동작 */
  const onRowClick = (id: string) => (e: ReactMouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement | null)?.closest("a,button,input,select,textarea,label")) return;
    setReportId(id);
  };
  const moimFilter = q.query.extras.moimId;

  return (
    <CommunityListShell
      title={t(scopeTabs ? "admin_community_reports_inbox_title" : "admin_moim_reports_title")}
      description={t("admin_moim_reports_desc")}
      actions={
        <div className="flex flex-wrap gap-2">
          <AdminActionButton size="sm" variant="secondary" onClick={() => q.patch({ extras: { view: view === "group" ? "" : "group", type: "" } })}>
            {t(view === "group" ? "admin_moim_reports_view_list" : "admin_moim_reports_view_group")}
          </AdminActionButton>
          {/* R5 D16: 메신저 신고 유형과 모임 대상 유형은 1:1 이 아니다 — 보기를 바꿀 때 대상 유형 필터를 비운다 */}
          <AdminActionButton size="sm" variant="secondary" onClick={() => q.patch({ extras: { view: view === "messenger" ? "" : "messenger", type: "" } })}>
            {t(view === "messenger" ? "admin_moim_reports_view_list" : "admin_moim_reports_view_messenger")}
          </AdminActionButton>
        </div>
      }
      banner={
        <div className="space-y-2">
          {scopeTabs}
          {view === "messenger" ? <MoimAdminNote>{t("admin_moim_reports_messenger_note")}</MoimAdminNote> : null}
          {state.data?.capped ? <MoimAdminNote>{t("admin_moim_reports_capped_note")}</MoimAdminNote> : null}
          {moimFilter ? (
            <div className="flex items-center gap-2 text-[13px]">
              <span>{t("admin_moim_reports_moim_filter")}</span>
              <AdminActionButton size="sm" variant="quiet" onClick={() => q.setExtra("moimId", "")}>
                {t("admin_moim_filter_clear")}
              </AdminActionButton>
            </div>
          ) : null}
        </div>
      }
      tabs={
        <CommunityTabs
          value={status}
          onChange={q.setStatus}
          tabs={MOIM_ADMIN_REPORT_TABS.map((s) => ({
            value: s,
            label: t(`admin_moim_report_status_${s}` as MessageKey),
            count: tabCounts?.[s] ?? null,
          }))}
        />
      }
      filterBar={
        <CommunityFilterBar lq={q} searchPlaceholder={t("admin_moim_report_search_placeholder")} pending={state.status === "loading"}>
          {view === "messenger" ? null : (
            <CommunityFilterField label={t("admin_moim_col_target")}>
              <CommunitySelect
                value={q.query.extras.type}
                onChange={(v) => q.setExtra("type", v)}
                options={[{ value: "", label: t("admin_moim_filter_any") }, ...MOIM_ADMIN_REPORT_TARGET_TYPES.map((v) => ({ value: v, label: t(`admin_moim_target_${v}` as MessageKey) }))]}
              />
            </CommunityFilterField>
          )}
        </CommunityFilterBar>
      }
      footer={<CommunityListPagination lq={q} total={total} disabled={state.status === "loading"} />}
    >
      <CommunityListBody state={state} empty={rows.length === 0} lq={q} onRetry={reload} emptyMessage={t("admin_moim_reports_empty")}>
        {view === "messenger" ? (
          <CommunityTable
            head={[t("admin_moim_col_target"), t("admin_moim_col_name"), t("admin_moim_col_reason"), t("admin_moim_col_reporter"), t("admin_moim_col_status"), t("admin_moim_col_created")]}
          >
            {(rows as MessengerRow[]).map((r) => {
              const ko = language === "ko";
              return (
                <tr key={r.id} className="border-b border-sam-border-soft align-top">
                  <td className={COMMUNITY_TD}>
                    <div>{adminChatLabel("report_target", r.report_type, ko).label}</div>
                    {r.room_id ? (
                      <MoimAdminGatedLink href={messengerQueueHref(r.room_id)} className="text-[12px] text-sam-primary hover:underline">
                        {t("admin_moim_reports_messenger_open")}
                      </MoimAdminGatedLink>
                    ) : null}
                  </td>
                  <td className={COMMUNITY_TD}>
                    {r.moimId ? (
                      <Link href={`/admin/community/moims/${encodeURIComponent(r.moimId)}`} className="text-sam-primary hover:underline">
                        {r.moim?.name ?? r.moimId}
                      </Link>
                    ) : (
                      "—"
                    )}
                    {r.scheduleId ? <div className="text-[12px] text-sam-muted">{t("admin_moim_reports_messenger_schedule_room")}</div> : null}
                  </td>
                  <td className={`${COMMUNITY_TD} max-w-[320px]`}>
                    <div>{adminChatLabel("report_reason", r.reason_type, ko).label}</div>
                    {r.reason_detail ? <div className="whitespace-pre-wrap text-[12px] text-sam-muted [overflow-wrap:anywhere]">{r.reason_detail}</div> : null}
                  </td>
                  <td className={COMMUNITY_TD}>
                    <MoimAdminPersonCell person={r.reporter} />
                  </td>
                  <td className={COMMUNITY_TD}>{adminChatLabel("report_status", r.status, ko).label}</td>
                  <td className={COMMUNITY_TD}>
                    <MoimAdminTime iso={r.created_at} />
                  </td>
                </tr>
              );
            })}
          </CommunityTable>
        ) : view === "group" ? (
          <CommunityTable head={[t("admin_moim_col_name"), t("admin_moim_col_reports"), t("admin_moim_col_types"), t("admin_moim_col_latest")]}>
            {(rows as GroupRow[]).map((g) => (
              <tr key={g.moimId} className="border-b border-sam-border-soft align-top">
                <td className={COMMUNITY_TD}>
                  <Link href={`/admin/community/moims/${encodeURIComponent(g.moimId)}?tab=reports`} className="font-medium text-sam-info hover:underline">
                    {g.moim?.name ?? g.moimId}
                  </Link>
                </td>
                <td className={COMMUNITY_TD}>
                  <AdminActionButton variant="ghost" size="sm" className="h-auto! px-0!" onClick={() => q.patch({ extras: { view: "", moimId: g.moimId } })}>
                    {g.count}
                  </AdminActionButton>
                </td>
                <td className={COMMUNITY_TD}>
                  {Object.entries(g.types)
                    .map(([k, n]) => `${t(`admin_moim_target_${k}` as MessageKey)} ${n}`)
                    .join(" · ")}
                </td>
                <td className={COMMUNITY_TD}>
                  <MoimAdminTime iso={g.latestAt} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        ) : (
          <CommunityTable head={[t("admin_moim_col_target"), t("admin_moim_col_name"), t("admin_moim_col_reason"), t("admin_moim_col_reporter"), t("admin_moim_col_created")]}>
            {(rows as ReportRow[]).map((r) => (
              <tr
                key={r.id}
                onClick={onRowClick(r.id)}
                data-moim-report-row={r.id}
                className={`cursor-pointer border-b border-sam-border-soft align-top hover:bg-sam-app ${reportId === r.id ? "bg-sam-warning-soft" : ""}`}
              >
                <td className={COMMUNITY_TD}>
                  <AdminActionButton variant="ghost" size="sm" className="h-auto! px-0!" onClick={() => setReportId(r.id)}>
                    {t(`admin_moim_target_${r.target_type}` as MessageKey)}
                  </AdminActionButton>
                </td>
                <td className={COMMUNITY_TD}>
                  <Link href={`/admin/community/moims/${encodeURIComponent(r.moim_id)}`} className="text-sam-primary hover:underline">
                    {r.moim?.name ?? r.moim_id}
                  </Link>
                </td>
                <td className={`${COMMUNITY_TD} max-w-[320px]`}>
                  <div>{reasonLabel(r.reason_code)}</div>
                  {r.detail ? <div className="whitespace-pre-wrap text-[12px] text-sam-muted [overflow-wrap:anywhere]">{r.detail}</div> : null}
                </td>
                <td className={COMMUNITY_TD}>
                  <MoimAdminPersonCell person={r.reporter} />
                </td>
                <td className={COMMUNITY_TD}>
                  <MoimAdminTime iso={r.created_at} />
                </td>
              </tr>
            ))}
          </CommunityTable>
        )}
      </CommunityListBody>
      {reportId ? (
        <ReportDrawer
          key={reportId}
          reportId={reportId}
          onClose={() => setReportId("")}
          onChanged={() => {
            reload();
            // 신고함 범위 탭 건수(서버에서 셈)도 처리 결과에 맞춘다
            if (scopeTabs) router.refresh();
          }}
        />
      ) : null}
    </CommunityListShell>
  );
}

type DetailResponse = {
  ok?: boolean;
  error?: string;
  report: ReportRow & { handler: MoimAdminPerson | null; handled_at: string | null };
  target: Record<string, unknown> | null;
  history: { id: string; reason_code: string; detail: string | null; status: string; created_at: string; reporter: MoimAdminPerson | null }[];
  openSameTargetCount: number | null;
  warnCount: number | null;
  host: MoimAdminPerson | null;
  resultActions: MoimReportResultAction[];
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/**
 * R5 D17: 대상 상태 문구 — 대상 종류별 기존 문구 (글·댓글·사진 = 콘텐츠 상태, 일정 = 일정 상태, 모임 = 모임 상태, 멤버 = 멤버 상태).
 * 모르는 종류(채팅 메시지 등 상태 열 없음)는 null.
 */
export function moimReportTargetStatusKey(type: string, status: string): MessageKey | null {
  if (type === "post" || type === "comment" || type === "album") return `admin_moim_content_status_${status}` as MessageKey;
  if (type === "schedule") return `moim_schedule_status_${status}_badge` as MessageKey;
  if (type === "moim") return `admin_moim_status_${status}` as MessageKey;
  if (type === "member") return `admin_moim_member_status_${status}` as MessageKey;
  return null;
}

function TargetPreview({ target }: { target: Record<string, unknown> | null }) {
  const { t } = useI18n();
  const statusKey = str(target?.status) ? moimReportTargetStatusKey(String(target?.type), String(target?.status)) : null;
  if (!target) return <p className="text-[13px] text-sam-muted">{t("admin_moim_report_target_missing")}</p>;
  const images = Array.isArray(target.images) ? (target.images as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const url = str(target.url) ?? str(target.cover_image_url);
  const title = str(target.title) ?? str(target.name) ?? str(target.nickname);
  const body = str(target.body) ?? str(target.content) ?? str(target.intro) ?? str(target.description) ?? str(target.bio);
  const history = Array.isArray(target.profileHistory) ? (target.profileHistory as { nickname: string; changed_at: string }[]) : [];
  return (
    <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-app p-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-sam-muted">
        <span>{t(`admin_moim_target_${String(target.type)}` as MessageKey)}</span>
        {statusKey ? <span>· {t(statusKey)}</span> : null}
        {target.is_hidden_by_admin === true ? <span>· {t("admin_moim_message_hidden")}</span> : null}
        {str(target.deleted_at) ? <span>· {t("admin_moim_message_deleted")}</span> : null}
        {str(target.authorNickname) ? <span>· {String(target.authorNickname)}</span> : null}
        {str(target.role) ? <span>· {t(moimRoleKey(String(target.role)))}</span> : null}
      </div>
      {title ? <div className="font-semibold text-sam-fg">{title}</div> : null}
      {body ? <p className="whitespace-pre-wrap text-sam-fg [overflow-wrap:anywhere]">{body}</p> : null}
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- 운영자 확인용 미리보기 (외부 저장소 URL)
        <img src={url} alt="" className="max-h-60 rounded-ui-rect object-contain" />
      ) : null}
      {images.length ? (
        <div className="flex flex-wrap gap-1">
          {images.map((u) => (
            // eslint-disable-next-line @next/next/no-img-element -- 운영자 확인용 미리보기 (외부 저장소 URL)
            <img key={u} src={u} alt="" className="h-20 w-20 rounded-ui-rect object-cover" />
          ))}
        </div>
      ) : null}
      {str(target.starts_at) ? (
        <div className="text-[12px] text-sam-muted">
          <MoimAdminTime iso={String(target.starts_at)} /> {str(target.place_text) ?? ""}
        </div>
      ) : null}
      {target.account ? <MoimAdminPersonCell person={target.account as MoimAdminPerson} /> : null}
      {history.length ? (
        <div className="text-[12px] text-sam-muted">
          {t("admin_moim_profile_history_title")}: {history.map((h) => h.nickname).join(" → ")}
        </div>
      ) : null}
      {str(target.room_id) ? (
        <MoimAdminGatedLink href={`/admin/chats/messenger/${encodeURIComponent(String(target.room_id))}`}>{t("admin_moim_open_chat")}</MoimAdminGatedLink>
      ) : null}
    </div>
  );
}

function ReportDrawer({ reportId, onClose, onChanged }: { reportId: string; onClose: () => void; onChanged: () => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const { label: reasonLabel } = useMoimReasonLabel();
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (서랍 자체 배너 없음) · 409·404 는 안내(경고) */
  const notifyResult = useAdminResultToast(ko);
  const showDecisionResult = useCallback(
    (b: MoimReportDecisionBanner) => {
      if (!b) return;
      notifyResult(b.ok ? { ok: true, message: b.message, tone: b.tone } : { ok: false, code: "action_failed", message: b.message });
    },
    [notifyResult]
  );
  const { state, reload } = useCommunityAdminJson<DetailResponse>(`/api/admin/moim/reports/${encodeURIComponent(reportId)}`);
  const d = state.status === "ok" ? state.data : null;
  return (
    <AdminFormSheet title={t("admin_moim_report_detail_title")} onClose={onClose} footer={<AdminFormSheetSaveBar onCancel={onClose} cancelLabel={t(ADMIN_CTA_KEY.close)} />}>
      {state.status === "loading" && !d ? <AdminLoadingState ko={ko} /> : null}
      {state.status === "error" ? <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={reload} /> : null}
      {d ? (
        <div className="space-y-4 text-[13px]">
          <dl className="grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-sam-muted">{t("admin_moim_col_name")}</dt>
              <dd>
                <Link href={`/admin/community/moims/${encodeURIComponent(d.report.moim_id)}`} className="text-sam-primary hover:underline">
                  {d.report.moim?.name ?? d.report.moim_id}
                </Link>
              </dd>
            </div>
            <div>
              <dt className="text-sam-muted">{t("admin_moim_col_status")}</dt>
              <dd>{t(`admin_moim_report_status_${d.report.status}` as MessageKey)}</dd>
            </div>
            <div>
              <dt className="text-sam-muted">{t("admin_moim_col_reason")}</dt>
              <dd>
                {reasonLabel(d.report.reason_code)}
                {d.report.detail ? <div className="whitespace-pre-wrap text-sam-muted [overflow-wrap:anywhere]">{d.report.detail}</div> : null}
              </dd>
            </div>
            <div>
              <dt className="text-sam-muted">{t("admin_moim_col_reporter")}</dt>
              <dd>
                <MoimAdminPersonCell person={d.report.reporter} />
                <MoimAdminTime iso={d.report.created_at} />
              </dd>
            </div>
          </dl>
          <section className="space-y-1">
            <h3 className="font-semibold text-sam-fg">{t("admin_moim_report_target_preview")}</h3>
            <TargetPreview target={d.target} />
          </section>
          <section className="space-y-1">
            <h3 className="font-semibold text-sam-fg">{t(d.history.length === 1 ? "admin_moim_report_same_target_one" : "admin_moim_report_same_target", { n: d.history.length })}</h3>
            <ul className="space-y-1">
              {d.history.map((h) => (
                <li key={h.id} className="rounded-ui-rect border border-sam-border-soft px-2 py-1.5">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>{reasonLabel(h.reason_code)} · {t(`admin_moim_report_status_${h.status}` as MessageKey)}</span>
                    <MoimAdminTime iso={h.created_at} />
                  </div>
                  <MoimAdminPersonCell person={h.reporter} />
                  {h.detail ? <div className="whitespace-pre-wrap text-sam-muted [overflow-wrap:anywhere]">{h.detail}</div> : null}
                </li>
              ))}
            </ul>
          </section>
          <MoimReportDecisionPanel
            ctx={{
              reportId: d.report.id,
              status: d.report.status,
              targetType: d.report.target_type,
              handledAt: d.report.handled_at ?? null,
              handler: d.report.handler,
              host: d.host ?? null,
              warnCount: d.warnCount ?? null,
              openSameTargetCount: d.openSameTargetCount ?? null,
              resultActions: d.resultActions ?? [],
              moimStatus: d.report.moim?.status ?? null,
            }}
            setBanner={showDecisionResult}
            onChanged={() => {
              reload();
              onChanged();
            }}
          />
        </div>
      ) : null}
    </AdminFormSheet>
  );
}
