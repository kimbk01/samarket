"use client";

import { AdminStoreDeliveryMenusRow } from "@/components/admin/stores/AdminStoreDeliveryMenusRow";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink, type AdminActionVariant } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner, AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { confirmAdminAction, type AdminConfirmLevel } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminStoreVisibilityLockConfirmCopy } from "@/lib/admin-business/admin-store-visibility-lock-copy";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import {
  allowedStoreApprovalActions,
  type AdminStoreApprovalAction,
} from "@/lib/admin-business/admin-store-decision-rules";
import { splitStoreDescriptionAndKakao } from "@/lib/stores/split-store-description-kakao";
import { formatPhMobileDisplay, parsePhMobileInput } from "@/lib/utils/ph-mobile";
import {
  type AdminStoreReviewRow,
  buildAdminStoreDateRows,
  type TaxonomyRelation,
} from "@/components/admin/stores/admin-store-review-model";
import {
  ReviewBlock,
  ReviewRow,
} from "@/components/admin/stores/admin-store-review-ui";
import { StoreOpsOnOffSwitch } from "@/components/business/admin/StoreOpsOnOffSwitch";
import {
  resolveStoreTaxonomyPrimaryDisplayName,
  resolveStoreTaxonomyTopicDisplayName,
} from "@/lib/stores/resolve-store-taxonomy-display-name";
import { AdminStoreDiscoverySnapshotPanel } from "@/components/admin/stores/AdminStoreDiscoverySnapshotPanel";
import { AdminStoreApplicationBlocks } from "@/components/admin/stores/AdminStoreApplicationBlocks";
import { isStoreCoreInfoPendingReverification } from "@/lib/stores/store-core-info-reverification";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { translateBy } from "@/lib/i18n/translate-by";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import {
  AdminStorePartnerAgreementBlock,
  type AdminStorePartnerSummary,
} from "@/components/admin/stores/AdminStorePartnerAgreementBlock";

function embedRelation(v: TaxonomyRelation | TaxonomyRelation[] | null | undefined): TaxonomyRelation | null {
  if (v == null) return null;
  if (Array.isArray(v)) return v[0] ?? null;
  return v;
}

function embedRelationName(v: TaxonomyRelation | TaxonomyRelation[] | null | undefined): string {
  const rel = embedRelation(v);
  return String(rel?.name ?? "").trim();
}

function newNoticeRequestId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : "";
}

function dash(v: string | null | undefined): string {
  const t = (v ?? "").trim();
  return t || "—";
}


/** 표준 CTA 이름 · 확인 등급 (R2 동작 표 `adminActionLevel`) — 입점 심사 화면과 매장 상세가 같은 표를 쓴다. */
type StoreActionCopy = {
  level: AdminConfirmLevel;
  ko: string;
  en: string;
  titleKo: string;
  titleEn: string;
  descKo?: string;
  descEn?: string;
  destructive?: boolean;
  successKo: string;
  successEn: string;
};

/** 문구는 카탈로그 키로만 (7단계 S7) — 읽을 때 번역해 기존 `ko`·`titleKo` 등 모양을 그대로 돌려준다. */
function storeActionCopy(
  level: AdminConfirmLevel,
  keys: { cta: MessageKey; title: MessageKey; desc?: MessageKey; success: MessageKey },
  destructive?: boolean
): StoreActionCopy {
  const desc = keys.desc;
  return {
    level,
    ...(destructive ? { destructive } : {}),
    get ko() {
      return translate("ko", keys.cta);
    },
    get en() {
      return translate("en", keys.cta);
    },
    get titleKo() {
      return translate("ko", keys.title);
    },
    get titleEn() {
      return translate("en", keys.title);
    },
    get descKo() {
      return desc ? translate("ko", desc) : undefined;
    },
    get descEn() {
      return desc ? translate("en", desc) : undefined;
    },
    get successKo() {
      return translate("ko", keys.success);
    },
    get successEn() {
      return translate("en", keys.success);
    },
  };
}

export const ADMIN_STORE_ACTION_COPY: Record<string, StoreActionCopy> = {
  start_review: storeActionCopy(adminActionLevel("save"), { cta: "admin_s7sa_store_act_start_review_cta", title: "admin_s7sa_store_act_start_review_title", success: "admin_s7sa_store_act_start_review_ok" }),
  approve_store: storeActionCopy(adminActionLevel("approve"), { cta: "admin_s7sa_store_act_approve_store_cta", title: "admin_s7sa_store_act_approve_store_title", desc: "admin_s7sa_store_act_approve_store_desc", success: "admin_s7sa_store_act_approve_store_ok" }),
  reject_store: storeActionCopy(adminActionLevel("reject"), { cta: "admin_s7sa_store_act_reject_store_cta", title: "admin_s7sa_store_act_reject_store_title", desc: "admin_s7sa_store_act_reject_store_desc", success: "admin_s7sa_store_act_reject_store_ok" }, true),
  request_revision: storeActionCopy(adminActionLevel("reject"), { cta: "admin_s7sa_store_act_request_revision_cta", title: "admin_s7sa_store_act_request_revision_title", desc: "admin_s7sa_store_act_request_revision_desc", success: "admin_s7sa_store_act_request_revision_ok" }),
  reopen_application: storeActionCopy(adminActionLevel("approve"), { cta: "admin_s7sa_store_act_reopen_application_cta", title: "admin_s7sa_store_act_reopen_application_title", desc: "admin_s7sa_store_act_reopen_application_desc", success: "admin_s7sa_store_act_reopen_application_ok" }),
  confirm_core_info_reverified: storeActionCopy(adminActionLevel("save"), { cta: "admin_s7sa_store_act_confirm_core_info_reverified_cta", title: "admin_s7sa_store_act_confirm_core_info_reverified_title", desc: "admin_s7sa_store_act_confirm_core_info_reverified_desc", success: "admin_s7sa_store_act_confirm_core_info_reverified_ok" }),
  suspend_store: storeActionCopy(adminActionLevel("sanction"), { cta: "admin_s7sa_store_act_suspend_store_cta", title: "admin_s7sa_store_act_suspend_store_title", desc: "admin_s7sa_store_act_suspend_store_desc", success: "admin_s7sa_store_act_suspend_store_ok" }, true),
  resume_store: storeActionCopy(adminActionLevel("resume"), { cta: "admin_s7sa_store_act_resume_store_cta", title: "admin_s7sa_store_act_resume_store_title", desc: "admin_s7sa_store_act_resume_store_desc", success: "admin_s7sa_store_act_resume_store_ok" }),
  approve_sales: storeActionCopy(adminActionLevel("approve"), { cta: "admin_s7sa_store_act_approve_sales_cta", title: "admin_s7sa_store_act_approve_sales_title", success: "admin_s7sa_store_act_approve_sales_ok" }),
  reject_sales: storeActionCopy(adminActionLevel("reject"), { cta: "admin_s7sa_store_act_reject_sales_cta", title: "admin_s7sa_store_act_reject_sales_title", success: "admin_s7sa_store_act_reject_sales_ok" }, true),
  suspend_sales: storeActionCopy(adminActionLevel("sanction"), { cta: "admin_s7sa_store_act_suspend_sales_cta", title: "admin_s7sa_store_act_suspend_sales_title", desc: "admin_s7sa_store_act_suspend_sales_desc", success: "admin_s7sa_store_act_suspend_sales_ok" }, true),
};

/** 처리 성공 문구 — 표에 없는 조치는 일반 문구. */
export function adminStoreActionSuccessMessage(action: string, ko: boolean, enabled?: boolean): string {
  if (action === "set_store_visible") {
    return enabled ? translateBy(ko ? "ko" : "en", "admin_stores_visibility_turned_on") : translateBy(ko ? "ko" : "en", "admin_stores_visibility_turned_off");
  }
  const c = ADMIN_STORE_ACTION_COPY[action];
  if (c) return ko ? c.successKo : c.successEn;
  return translateBy(ko ? "ko" : "en", "admin_stores_saved");
}

/**
 * 입점·판매 결정 확인 팝업 (동작 표 단계 · L2/L3 사유) — 심사 패널과 입점 심사 표의 행 버튼(5-E)이 같은 확인을 쓴다.
 */
export async function confirmAdminStoreAction(
  action: string,
  ko: boolean,
  storeName?: string | null,
  /** 확인창 설명 앞에 붙는 안내 (입점 승인: 입점 계약 상태·오픈 기념 무료 정책) */
  extraDescription?: string | null
): Promise<{ ok: true; reason?: string } | { ok: false }> {
  const c = ADMIN_STORE_ACTION_COPY[action];
  if (!c) return { ok: false };
  const name = (storeName ?? "").trim();
  const baseDescription = ko ? c.descKo : c.descEn;
  const confirmed = await confirmAdminAction({
    level: c.level,
    ko,
    title: name ? `${ko ? c.titleKo : c.titleEn} · ${name}` : ko ? c.titleKo : c.titleEn,
    description: [extraDescription?.trim() || null, baseDescription ?? null].filter(Boolean).join("\n") || undefined,
    confirmLabel: ko ? c.ko : c.en,
    destructive: c.destructive,
    reasonPlaceholder: c.level !== "L1" ? translateBy(ko ? "ko" : "en", "admin_stores_reason_sent_to_owner") : undefined,
  });
  if (!confirmed.ok) return { ok: false };
  return confirmed.reason ? { ok: true, reason: confirmed.reason } : { ok: true };
}

const APPROVAL_BUTTON_ORDER: AdminStoreApprovalAction[] = [
  "start_review",
  "approve_store",
  "request_revision",
  "reject_store",
  "reopen_application",
  "suspend_store",
  "resume_store",
];

/**
 * 버튼 표준 (R7 3번) — 패널의 primary 는 입점 결정(승인·재개) 1개뿐.
 * 반려·중지는 다시 승인·재개로 되돌릴 수 있어 danger 가 아니라 secondary (확인 단계는 그대로 L2 사유).
 */
function approvalButtonVariant(action: string): AdminActionVariant {
  if (action === "approve_store" || action === "resume_store") return "primary";
  return "secondary";
}

function salesButtonVariant(_action: string): AdminActionVariant {
  return "secondary";
}

/** 판매 상태별 노출 버튼 (서버 전이표 없음 — 의미 없는 버튼만 숨긴다). */
function salesActionsFor(salesStatus: string | null | undefined): string[] {
  if (salesStatus === undefined) return ["approve_sales", "reject_sales", "suspend_sales"];
  const s = String(salesStatus ?? "").trim();
  if (s === "approved") return ["suspend_sales"];
  if (s === "suspended" || s === "rejected") return ["approve_sales"];
  return ["approve_sales", "reject_sales"];
}

export type AdminStoreReviewPanelProps = {
  store: AdminStoreReviewRow | null;
  onClose?: () => void;
  onRunAction?: (
    action: string,
    payload?: { reason?: string; enabled?: boolean; store_name?: string } & Record<string, unknown>
  ) => void | boolean | Promise<void | boolean>;
  actionBusy?: boolean;
  onSetOwnerIdentityEditable?: (enabled: boolean) => void;
  identityActionBusy?: boolean;
  /** 판매 권한 상태 (store_sales_permissions.sales_status). undefined = 모름 → 판매 버튼 모두 표시 */
  salesStatus?: string | null;
  /** 입점 승인·운영 중지 매장의 「매장 상세」 링크 (입점 심사 화면에서만 전달) */
  detailHref?: string;
};

export function AdminStoreReviewPanel({
  store,
  onClose,
  onRunAction,
  actionBusy,
  onSetOwnerIdentityEditable,
  identityActionBusy,
  salesStatus,
  detailHref,
}: AdminStoreReviewPanelProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [adminStoreName, setAdminStoreName] = useState(store?.store_name ?? "");
  const [visibleBusy, setVisibleBusy] = useState(false);
  const [notifyBusy, setNotifyBusy] = useState(false);
  /** N-14 — 같은 작성분의 연타·재시도는 서버 dedupe 로 1회만 발송 */
  const noticeRequestIdRef = useRef<string>(newNoticeRequestId());
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeBody, setNoticeBody] = useState("");
  const [notifyResult, setNotifyResult] = useState<
    { ok: true; message: string } | { ok: false; code: string } | null
  >(null);
  /** 입점 계약 요약 — 입점 승인 확인창 안내 (계약 없음 · 오픈 기념 무료 정책 생성) */
  const [partnerSummary, setPartnerSummary] = useState<AdminStorePartnerSummary | null>(null);

  useEffect(() => {
    setAdminStoreName(store?.store_name ?? "");
    setNotifyResult(null);
    setNoticeOpen(false);
    setNoticeTitle("");
    setNoticeBody("");
  }, [store?.id, store?.store_name]);

  if (!store) return null;

  const approval = adminStatusLabel("store_approval", store.approval_status, ko);
  /** C-6 — 보완 요청 후 사장님 재제출로 심사 대기 복귀한 신청 (보완 요청 내용이 남아 있음). */
  const resubmitted = store.approval_status === "pending" && Boolean((store.revision_note ?? "").trim());
  const sales = salesStatus === undefined ? null : adminStatusLabel("store_sales", salesStatus, ko);
  const storeNameForCopy = (store.store_name ?? "").trim();
  const { intro: storeIntro } = splitStoreDescriptionAndKakao(store.description, store.kakao_id);
  const dateRows = buildAdminStoreDateRows(store, language);
  /** 「고객 화면으로 보기」 — 고객 매장 화면 주소. slug 없으면 버튼 비활성 */
  const customerSlug = String(store.slug ?? "").trim();
  const customerPreviewHref = customerSlug ? `/stores/${encodeURIComponent(customerSlug)}` : "";

  const gcashNoDigits = parsePhMobileInput(store.email ?? "");
  const gcashNoDisplay =
    gcashNoDigits.length === 11 ? formatPhMobileDisplay(gcashNoDigits) : dash(store.email);

  const catRel = embedRelation(store.store_categories);
  const topicRel = embedRelation(store.store_topics);
  const catDb = catRel?.slug
    ? resolveStoreTaxonomyPrimaryDisplayName(language, catRel.slug, String(catRel.name ?? ""), catRel.name_en)
    : embedRelationName(store.store_categories);
  const topicDb = topicRel?.slug
    ? resolveStoreTaxonomyTopicDisplayName(language, topicRel.slug, String(topicRel.name ?? ""), topicRel.name_en)
    : embedRelationName(store.store_topics);

  const profileUrl = store.profile_image_url?.trim();
  const busy = Boolean(actionBusy || identityActionBusy || visibleBusy || notifyBusy);

  const sendOwnerNotice = async () => {
    const title = noticeTitle.trim();
    const body = noticeBody.trim();
    if (!title || !body) return;
    setNotifyBusy(true);
    setNotifyResult(null);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(store.id)}/notify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, request_id: noticeRequestIdRef.current }),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        setNotifyResult({ ok: false, code: res.status === 403 ? "forbidden" : "notification_failed" });
        return;
      }
      setNotifyResult({ ok: true, message: t("admin_stores_notify_sent") });
      setNoticeOpen(false);
      setNoticeTitle("");
      setNoticeBody("");
      noticeRequestIdRef.current = newNoticeRequestId();
    } catch {
      setNotifyResult({ ok: false, code: "network_error" });
    } finally {
      setNotifyBusy(false);
    }
  };

  /** 모든 결정은 확인 팝업(동작 표 단계)을 거친다. L2·L3 사유는 API `reason` 으로 전송. */
  const runConfirmedAction = async (action: string, extra?: Record<string, unknown>): Promise<void> => {
    if (!ADMIN_STORE_ACTION_COPY[action] || !onRunAction) return;
    const lang = ko ? "ko" : "en";
    const partnerNote =
      action === "approve_store" && partnerSummary
        ? partnerSummary.approvalBlocked
          ? translateBy(lang, "admin_partner_approve_needs_agreement")
          : partnerSummary.launchFreeUntil
            ? translateBy(lang, "admin_partner_approve_free_note", { date: partnerSummary.launchFreeUntil })
            : null
        : null;
    const confirmed = await confirmAdminStoreAction(action, ko, storeNameForCopy, partnerNote);
    if (!confirmed.ok) return;
    const payload = { ...(extra ?? {}), ...(confirmed.reason ? { reason: confirmed.reason } : {}) };
    await onRunAction(action, Object.keys(payload).length > 0 ? payload : undefined);
  };

  const coreInfoPending =
    store.approval_status === "approved" && isStoreCoreInfoPendingReverification(store.core_info_review_status);

  const approvalActions = APPROVAL_BUTTON_ORDER.filter((a) =>
    allowedStoreApprovalActions(store.approval_status).includes(a)
  );
  const salesActions = store.approval_status === "approved" ? salesActionsFor(salesStatus) : [];
  const salesApproved = String(salesStatus ?? "").trim() === "approved";

  const visibilityValue =
    store.approval_status === "approved" && onRunAction ? (
      <div className="flex items-center gap-2">
        <StoreOpsOnOffSwitch
          checked={store.is_visible}
          disabled={busy}
          onCheckedChange={async (next) => {
            // 노출 켜기 = 노출 시작(L2 · 사유 전송), 노출 끄기 = 노출 중지(L1).
            const confirmed = await confirmAdminAction({
              level: adminActionLevel(next ? "exposeStart" : "exposeStop"),
              ko,
              title: next
                ? t("admin_stores_show_this_store_to_customers")
                : t("admin_stores_hide_this_store_from_customers"),
              // v4 UI-04 — 관리자 숨김 = 오너 재노출 잠금 (O-04)
              description: adminStoreVisibilityLockConfirmCopy(next, ko),
              confirmLabel: next ? t("admin_stores_turn_on") : t("admin_stores_turn_off"),
              destructive: !next,
            });
            if (!confirmed.ok) return false;
            setVisibleBusy(true);
            try {
              const result = await Promise.resolve(
                onRunAction("set_store_visible", {
                  enabled: next,
                  ...(confirmed.reason ? { reason: confirmed.reason } : {}),
                })
              );
              return result !== false;
            } finally {
              setVisibleBusy(false);
            }
          }}
          ariaLabel={
            store.is_visible ? t("admin_stores_visible_toggle_aria_off") : t("admin_stores_visible_toggle_aria_on")
          }
        />
        <span className="text-[13px] text-sam-muted">
          {store.is_visible ? t("admin_stores_visible_y") : t("admin_stores_visible_n")}
        </span>
      </div>
    ) : store.is_visible ? (
      t("admin_stores_visible_y")
    ) : (
      t("admin_stores_visible_n")
    );

  return (
    <div>
      <ReviewBlock title={t("admin_stores_home_shelves_col_status")}>
        <ReviewRow
          label={t("admin_stores_review")}
          value={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <AdminToneBadge tone={approval.tone}>{approval.label}</AdminToneBadge>
              {resubmitted ? <AdminToneBadge tone="warning">{t("admin_r4a_resubmitted_badge")}</AdminToneBadge> : null}
            </span>
          }
        />
        {resubmitted ? (
          <p className="py-1 text-[12px] text-sam-muted" data-admin-store-resubmitted="1">
            {t("admin_r4a_resubmitted_hint")}
          </p>
        ) : null}
        {sales && store.approval_status === "approved" ? (
          <ReviewRow
            label={t("admin_stores_sales")}
            value={<AdminToneBadge tone={sales.tone}>{sales.label}</AdminToneBadge>}
          />
        ) : null}
        <ReviewRow label={t("admin_stores_visibility_2")} value={visibilityValue} />
        {/* 안전장치 S2 — 노출 메뉴 (승인·노출 전 지정, 미지정이면 업종 기본 메뉴 미리 선택) */}
        {onRunAction && store.approval_status !== "rejected" ? (
          <ReviewRow
            label={t("admin_stores_delivery_menus_2")}
            value={<AdminStoreDeliveryMenusRow storeId={store.id} ko={ko} />}
          />
        ) : null}
        {dateRows.map((row) => (
          <ReviewRow key={row.label} label={row.label} value={row.value} />
        ))}
        {detailHref && (store.approval_status === "approved" || store.approval_status === "suspended") ? (
          <div className="py-2">
            <AdminActionLink href={detailHref} variant="secondary">
              {t("admin_stores_store_detail")}
            </AdminActionLink>
          </div>
        ) : null}
        {/* 관리자 미리보기 (설계 v3.2 §3-4-3 「어드민에서는 매장을 볼 수 있는 기능」 2026-11-10) — 상태 무관 · 새 탭 · 주문 막힘 */}
        <div className="py-2" data-admin-store-view-as-customer>
          {customerPreviewHref ? (
            <AdminActionLink
              href={customerPreviewHref}
              variant="secondary"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("admin_stores_view_as_customer")}
            </AdminActionLink>
          ) : (
            <AdminActionButton type="button" variant="secondary" disabled>
              {t("admin_stores_view_as_customer")}
            </AdminActionButton>
          )}
          <p className="mt-1 text-[12px] text-sam-muted">{t("admin_stores_view_as_customer_hint")}</p>
        </div>
      </ReviewBlock>

      {/* 매장 입점 계약 (설계 v2 §4-5) — 실매장 심사·운영 화면 */}
      {store.store_kind == null || store.store_kind === "real" ? (
        <AdminStorePartnerAgreementBlock
          storeId={store.id}
          approvalStatus={String(store.approval_status ?? "")}
          storeTopicId={store.store_topic_id ?? null}
          topicLabel={topicDb}
          categoryLabel={catDb}
          onRunAction={onRunAction}
          busy={busy}
          onSummary={setPartnerSummary}
        />
      ) : null}

      {coreInfoPending ? (
        <ReviewBlock title={t("admin_stores_address_re_verification")}>
          <div className="py-2 text-[13px]" data-admin-store-core-info-reverification="1">
            <div className="flex flex-wrap items-center gap-1.5">
              <AdminToneBadge tone="warning">{t("admin_stores_needs_re_verification")}</AdminToneBadge>
              {store.core_info_changed_at ? (
                <span className="text-sam-muted">{formatAdminManilaDateTime(store.core_info_changed_at)}</span>
              ) : null}
            </div>
            <p className="mt-1.5 text-[12px] text-sam-muted">
              {t("admin_stores_owner_changed_store_address_or_location")}
            </p>
            {store.core_info_changed_fields && store.core_info_changed_fields.length > 0 ? (
              <p className="mt-1 text-[12px] text-sam-muted">
                {t("admin_stores_changed")}: {store.core_info_changed_fields.join(", ")}
              </p>
            ) : null}
            {onRunAction ? (
              <div className="mt-2">
                <AdminActionButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void runConfirmedAction("confirm_core_info_reverified", {
                      expected_core_info_changed_at: store.core_info_changed_at ?? null,
                    })
                  }
                >
                  {ko
                    ? ADMIN_STORE_ACTION_COPY.confirm_core_info_reverified.ko
                    : ADMIN_STORE_ACTION_COPY.confirm_core_info_reverified.en}
                </AdminActionButton>
              </div>
            ) : null}
          </div>
        </ReviewBlock>
      ) : null}

      {store.approval_status === "approved" ? (
        <ReviewBlock title={t("admin_stores_go_live_checklist")}>
          <ol className="space-y-1.5 py-2 text-[13px]" data-admin-store-golive-checklist="1">
            <li className="flex items-center gap-2">
              <AdminToneBadge tone="success">✓</AdminToneBadge>
              <span>{t("admin_stores_1_store_approved")}</span>
            </li>
            <li className="flex items-center gap-2">
              <AdminToneBadge tone={salesStatus === undefined ? "neutral" : salesApproved ? "success" : "waiting"}>
                {salesStatus === undefined ? "?" : salesApproved ? "✓" : t("admin_stores_to_do")}
              </AdminToneBadge>
              <span>{t("admin_stores_2_approve_sales")}</span>
            </li>
            <li className="flex items-center gap-2">
              <AdminToneBadge tone={store.is_visible ? "success" : "waiting"}>
                {store.is_visible ? "✓" : t("admin_stores_to_do")}
              </AdminToneBadge>
              <span>{t("admin_stores_3_turn_visibility_on")}</span>
            </li>
          </ol>
          <p className="pb-2 text-[12px] text-sam-muted">
            {t("admin_stores_all_three_steps_are_required_before")}
          </p>
        </ReviewBlock>
      ) : null}

      {onRunAction ? (
        <ReviewBlock title={t("admin_stores_review_block_operations")}>
          <div className="py-2">
            <ReviewRow
              label={t("admin_stores_field_store_name_ph")}
              value={
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={adminStoreName}
                    onChange={(e) => setAdminStoreName(e.target.value)}
                    className="min-w-[12rem] flex-1 rounded-sm border border-sam-border bg-white px-2.5 py-1.5 text-sam-fg outline-none focus:border-sam-primary"
                    placeholder={t("admin_stores_field_store_name_ph")}
                    disabled={busy}
                  />
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    disabled={busy || adminStoreName.trim().length < 2}
                    onClick={async () => {
                      const confirmed = await confirmAdminAction({
                        level: adminActionLevel("save"),
                        ko,
                        title: t("admin_stores_change_store_name"),
                        description: adminStoreName.trim(),
                        confirmLabel: t("admin_stores_composition_save"),
                      });
                      if (!confirmed.ok) return;
                      await onRunAction("set_store_name", { store_name: adminStoreName.trim() });
                    }}
                  >
                    {t("admin_stores_save_store_name")}
                  </AdminActionButton>
                </div>
              }
            />
            {onSetOwnerIdentityEditable ? (
              <ReviewRow
                label={t("admin_stores_owner_name_edit")}
                value={
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    aria-pressed={Boolean(store.owner_can_edit_store_identity)}
                    disabled={identityActionBusy}
                    onClick={async () => {
                      const next = !store.owner_can_edit_store_identity;
                      const confirmed = await confirmAdminAction({
                        level: adminActionLevel("save"),
                        ko,
                        title: next
                          ? t("admin_stores_allow_owner_to_edit_store_name")
                          : t("admin_stores_block_owner_from_editing_store_name"),
                        confirmLabel: t("admin_stores_composition_save"),
                      });
                      if (!confirmed.ok) return;
                      onSetOwnerIdentityEditable(next);
                    }}
                    className={store.owner_can_edit_store_identity ? "text-sam-success" : "text-sam-muted"}
                  >
                    {identityActionBusy
                      ? t("common_processing")
                      : store.owner_can_edit_store_identity
                        ? t("admin_stores_allowed")
                        : t("admin_stores_blocked")}
                  </AdminActionButton>
                }
              />
            ) : null}
          </div>

          <div className="border-t border-sam-border-soft/80 py-3">
            <p className="text-[12px] text-sam-muted">
              {t("admin_stores_owner_is_notified_automatically_of_store")}
            </p>
            {approvalActions.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2" data-admin-store-approval-actions="1">
                {approvalActions.map((a) => (
                  <AdminActionButton
                    key={a}
                    variant={approvalButtonVariant(a)}
                    disabled={busy}
                    onClick={() => void runConfirmedAction(a)}
                  >
                    {ko ? ADMIN_STORE_ACTION_COPY[a].ko : ADMIN_STORE_ACTION_COPY[a].en}
                  </AdminActionButton>
                ))}
              </div>
            ) : null}
            {salesActions.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2" data-admin-store-sales-actions="1">
                {salesActions.map((a) => (
                  <AdminActionButton
                    key={a}
                    variant={salesButtonVariant(a)}
                    disabled={busy}
                    onClick={() => void runConfirmedAction(a)}
                  >
                    {ko ? ADMIN_STORE_ACTION_COPY[a].ko : ADMIN_STORE_ACTION_COPY[a].en}
                  </AdminActionButton>
                ))}
              </div>
            ) : null}
            {noticeOpen ? (
              <div className="mt-2 space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface-muted p-3" data-admin-store-owner-notice-form="1">
                <label className="block text-[13px] font-medium text-sam-fg">
                  {t("admin_stores_notify_title_prompt")}
                  <input
                    value={noticeTitle}
                    onChange={(e) => setNoticeTitle(e.target.value)}
                    disabled={busy}
                    className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[14px] text-sam-fg outline-none focus:border-sam-primary"
                  />
                </label>
                <label className="block text-[13px] font-medium text-sam-fg">
                  {t("admin_stores_notify_body_prompt")}
                  <textarea
                    value={noticeBody}
                    onChange={(e) => setNoticeBody(e.target.value)}
                    disabled={busy}
                    rows={3}
                    className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[14px] text-sam-fg outline-none focus:border-sam-primary"
                  />
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <AdminActionButton variant="secondary" disabled={notifyBusy} onClick={() => setNoticeOpen(false)}>
                    {adminCta("cancel", ko)}
                  </AdminActionButton>
                  <AdminActionButton
                    variant="secondary"
                    disabled={busy || !noticeTitle.trim() || !noticeBody.trim()}
                    onClick={() => void sendOwnerNotice()}
                  >
                    {t("admin_stores_send_notice")}
                  </AdminActionButton>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <AdminActionButton variant="secondary" disabled={busy} onClick={() => setNoticeOpen(true)}>
                  {t("admin_stores_send_owner_notice")}
                </AdminActionButton>
              </div>
            )}
            {notifyResult ? (
              <div className="mt-2">
                <AdminResultBanner ko={ko} result={notifyResult} onClose={() => setNotifyResult(null)} />
              </div>
            ) : null}
          </div>
        </ReviewBlock>
      ) : null}

      {/* 매장 신청 v2 (2026-11-10) — 신청자 · 매장(신청 내용) · 처리 이력 · 운영 정보 */}
      <AdminStoreApplicationBlocks
        store={store}
        catDb={catDb}
        topicDb={topicDb}
        storeIntro={storeIntro}
        gcashNoDisplay={gcashNoDisplay}
        profileUrl={profileUrl}
      />

      <AdminStoreDiscoverySnapshotPanel storeId={store.id} />

      <div className="px-4 pb-2">
        <AdminTechDetails ko={ko}>
          <div>store_id: {store.id}</div>
          <div>slug: {store.slug || "—"}</div>
          <div>owner_user_id: {store.owner_user_id || "—"}</div>
        </AdminTechDetails>
      </div>

      {onClose ? (
        <div className="flex justify-start border-t border-sam-border px-4 py-2">
          <AdminActionButton variant="secondary" onClick={onClose}>
            {adminCta("close", ko)}
          </AdminActionButton>
        </div>
      ) : null}
    </div>
  );
}
