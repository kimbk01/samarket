"use client";

import Link from "next/link";
import { resolvePublicCityName } from "@/lib/addresses/address-display-levels";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { buildAdminCampaignNotificationPresentation } from "@/lib/admin/notification-campaigns/campaign-notification-presentation";
import type { CampaignSendMode } from "@/lib/admin/notification-campaigns/campaign-occurrence-types";
import { BOARD_LABEL, parseCustomerCenterContentType } from "@/lib/notices/customer-center-content";
import { buildCustomerCenterBoardDetailPath } from "@/lib/notices/customer-center-content-paths";
import { isPlatformEventPubliclyAvailable } from "@/lib/platform-events/publication";
import { buildPlatformEventDetailPath } from "@/lib/platform-events/types";
import { DibayOverlayButton, DibayOverlayRoot } from "@/components/ui/dibay-overlay";
import { formatCampaignTime } from "@/lib/admin/notification-campaigns/campaign-action-confirm-copy";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { campaignStatusLabel } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import { readSelectedUserIdsFromPayload } from "@/lib/admin/notification-campaigns/selected-user-ids";
import {
  CAMPAIGN_APP_SCREEN_PRESETS,
  campaignCreateErrorMessage,
  campaignCreateMissingForSend,
  campaignCreateMissingForTest,
  campaignDestinationPayload,
  isCampaignSourcePickable,
  parseCampaignUserIds,
  type CampaignCreateFormState,
  type CampaignDestination,
} from "@/lib/admin/notification-campaigns/campaign-create-form";
import {
  adminIsoToManilaInput,
  adminManilaInputToIso,
} from "@/lib/admin/operator-ux/admin-manila-datetime-input";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { useAdminShell } from "@/components/admin/AdminShellContext";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminSafeErrorCode, type AdminLoadFailure } from "@/lib/admin/admin-load-failure";
import { AdminActionLabel } from "@/components/admin/ui/AdminActionButton";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { CAMPAIGN_IMAGE_MAX_BYTES } from "@/lib/admin/notification-campaigns/validate-campaign-image";
import {
  campaignListKindOf,
  campaignTypeForNoticeCategory,
  type CampaignNoticeCategory,
} from "@/lib/admin/notification-campaigns/campaign-list-kind";
import { useCategorySoundLabel } from "@/components/admin/notifications/AdminSentNotificationPanels";
import { translateBy } from "@/lib/i18n/translate-by";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  CommunityPostAuthorPicker,
  loadCommunityAuthorPost,
  type CommunityAuthorPost,
} from "@/components/admin/community/notifications/CommunityPostAuthorPicker";

type Channel = "push_only" | "in_app_only" | "push_and_in_app" | "test_only";
type RecurrenceKind = "daily" | "weekly" | "monthly";

type PickedPost = {
  id: string;
  title: string;
  content_type: string;
  is_active?: boolean | null;
  hero_image_url?: string | null;
};
type PickedEvent = { id: string; title: string; imageUrl?: string | null };

type PostRow = {
  id: string;
  title: string;
  hero_image_url?: string | null;
  content_type?: string | null;
  is_active?: boolean | null;
  starts_at?: string | null;
  ends_at?: string | null;
  archived_at?: string | null;
  deleted_at?: string | null;
  created_at?: string | null;
};

type EventRow = {
  id: string;
  title: string;
  heroImageUrl?: string | null;
  thumbnailUrl?: string | null;
  status?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  archivedAt?: string | null;
};

const TITLE_GUIDE_MAX = 50;
const BODY_GUIDE_MAX = 120;

async function uploadCampaignImage(file: File): Promise<string | null> {
  const fd = new FormData();
  fd.set("kind", "push");
  fd.set("file", file);
  const res = await fetch("/api/admin/notification-campaigns/upload-image", {
    method: "POST",
    credentials: "include",
    body: fd,
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string };
  return res.ok && j.ok && j.url ? j.url : null;
}

function payloadString(payload: unknown, ...keys: string[]): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
  const p = payload as Record<string, unknown>;
  for (const k of keys) {
    if (typeof p[k] === "string" && (p[k] as string).trim()) return (p[k] as string).trim();
  }
  return "";
}

function newClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const fieldClass = "mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-app px-2 py-2 text-sm";

/** 분류별로 고를 수 있는 목적지 · 고객센터 게시판 — 서버 `validateOfficialCampaignSource` 와 같은 조합. */
/**
 * 분류 4개 = 고객센터 게시판 4개 = 회원 앱 알림 설정 (알림 감사 2026-12-02 1단계).
 * 혜택·이벤트 = 옛 이벤트·마케팅(저장 유형 marketing · 직접 동의 회원만).
 */
const CATEGORY_ORDER: readonly CampaignNoticeCategory[] = ["notice", "system", "update", "benefit"];
const CATEGORY_DESTINATIONS: Record<CampaignNoticeCategory, readonly CampaignDestination[]> = {
  notice: ["post", "app"],
  system: ["post"],
  update: ["post"],
  benefit: ["event", "post", "app"],
};
const CATEGORY_BOARDS: Record<CampaignNoticeCategory, readonly string[]> = {
  notice: ["notice"],
  system: ["system"],
  update: ["update"],
  benefit: ["marketing"],
};
const CATEGORY_NEW_POST_TYPE: Record<CampaignNoticeCategory, "notice" | "system" | "update" | "marketing"> = {
  notice: "notice",
  system: "system",
  update: "update",
  benefit: "marketing",
};
const CATEGORY_LABEL: Record<CampaignNoticeCategory, MessageKey> = {
  notice: "admin_notif_s1_cat_notice",
  system: "admin_notif_s1_cat_system",
  update: "admin_notif_s1_cat_update",
  benefit: "admin_notif_s1_cat_benefit",
};
const CATEGORY_HINT: Record<CampaignNoticeCategory, MessageKey> = {
  notice: "admin_notif_s1_cat_hint_notice",
  system: "admin_notif_s1_cat_hint_system",
  update: "admin_notif_s1_cat_hint_update",
  benefit: "admin_notif_s1_cat_hint_benefit",
};
const CHANNEL_LABEL: Record<Channel, MessageKey> = {
  push_and_in_app: "admin_notif_s1_channel_push_and_in_app",
  in_app_only: "admin_notif_s1_channel_in_app_only",
  push_only: "admin_notif_s1_channel_push_only",
  test_only: "admin_notif_s1_channel_test_only",
};
const DESTINATION_LABEL: Record<"post" | "event" | "app", MessageKey> = {
  post: "admin_notif_s1_dest_post",
  event: "admin_notif_s1_dest_event",
  app: "admin_notif_s1_dest_app",
};
const TARGET_LABEL: Record<string, MessageKey> = {
  all: "admin_notif_s1_target_all",
  selected_users: "admin_notif_s1_target_selected",
  active_users: "admin_notif_s1_target_active",
  region: "admin_notif_s1_target_region",
  marketing_opt_in: "admin_notif_s1_target_opt_in",
  community_members: "admin_info_share_scope_n_target_members",
  community_active: "admin_info_share_scope_n_target_active",
  post_author: "admin_info_share_scope_n_target_post_author",
};

/** 정보 공유 「이 글 작성자」 — 화면 선택값만. 저장은 회원 지정(selected_users) + 서버가 정한 작성자 1명 */
const POST_AUTHOR_TARGET = "post_author";

const WEEKDAY_KEYS: readonly MessageKey[] = [
  "admin_notifications_weekday_sun",
  "admin_notifications_weekday_mon",
  "admin_notifications_weekday_tue",
  "admin_notifications_weekday_wed",
  "admin_notifications_weekday_thu",
  "admin_notifications_weekday_fri",
  "admin_notifications_weekday_sat",
];

export type CampaignComposeDone = { id: string; tab: "completed" | "in_progress"; message: string };

/**
 * 범위판(예: 정보 공유 `/admin/community/notifications/new`) — 같은 폼·같은 API, 받는 사람 종류만 좁히고 돌아갈 목록을 바꾼다.
 * 없으면(공통 `/admin/notifications/create`) 지금 동작 그대로.
 */
export type AdminNotificationComposeScope = {
  /** 고를 수 있는 받는 사람 종류 (`CAMPAIGN_INPUT_TARGETS` 중) — 첫 값이 기본 */
  allowedTargets: readonly string[];
  /** 받는 사람 칸 위 안내 한 줄 (없는 대상 등) */
  targetNotice?: ReactNode;
  /** 「목록으로」 주소 — 알림 상세 주소 앞부분으로도 쓴다 (`${listHref}/<id>` · 보낸 뒤·수정 뒤 이동) */
  listHref: string;
  /** 범위판 구분 — 만들 때 `service_domain` 으로 저장, 보낸 알림 목록도 이 값으로 거른다 */
  serviceDomain?: "community";
};

/**
 * 관리자 알림 보내기 (시안 v3 · Owner 구현 승인 2026-11-02) — 한 폼을 「알림 보내기」 창과 수정 화면이 같이 쓴다.
 * ⓪ 분류(공지사항·시스템 안내·이벤트·마케팅 — Owner 결정 2026-11-02 「보낼 때 고른 분류」) ① 내용 ② 누르면 열 화면
 * ③ 받는 사람(인원) ④ 시점(지금·예약·반복) · 알림음 → [내 폰으로 테스트] · [보내기].
 * 분류가 저장 유형(type)과 고를 수 있는 목적지·게시판을 정한다(서버 같은 조합 검사).
 */
export function AdminNotificationCampaignCreatePage({
  embedded,
  scope,
}: {
  /** 「푸시·알림 발송」 목록의 「알림 보내기」 창 — 페이지 이동 대신 창을 닫고 목록에 새 줄을 보여 준다. */
  embedded?: { onClose: () => void; onDone: (done: CampaignComposeDone) => void };
  /** 범위판 — 없으면 공통 화면 동작 그대로 */
  scope?: AdminNotificationComposeScope;
} = {}) {
  const { t, safeT, language } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { adminMe } = useAdminShell();
  const lang = language === "en" ? "en" : "ko";
  const tx = (key: MessageKey, vars?: Record<string, unknown>) => translateBy(lang, key, vars);

  const [category, setCategory] = useState<CampaignNoticeCategory>("notice");
  /** ③ 받는 사람 — 알림함(전원) · 푸시(기기 있고 동의·설정 통과) 인원 */
  const [audienceCount, setAudienceCount] = useState<{ inbox: number; push: number; pushFailed: boolean } | null>(null);
  const [audienceRetry, setAudienceRetry] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  // 알림 최종 설계 D1 (Owner 승인 2026-11-01): 기본 목적지 = 고객센터 글 (「알림 내용 보기」 폐지).
  const [destination, setDestination] = useState<CampaignDestination>("post");
  /** 「새 글 쓰기」 — 고객센터 글을 먼저 만들고 그 글로 보낸다 */
  const [newPostOpen, setNewPostOpen] = useState(false);
  const [newPostBusy, setNewPostBusy] = useState(false);
  const [newPostError, setNewPostError] = useState<string | null>(null);
  /** 「새 글 쓰기」로 숨김 상태로 만든 글 id — 보낼 때 게시, 보내기 실패 시 다시 숨김 (감사 A-3). */
  const [hiddenNewPostId, setHiddenNewPostId] = useState<string | null>(null);
  /** 이번 보내기에서 알림은 만들어졌는데 발송 요청만 실패했는지 (dispatch 안에서 바로 읽기 위해 ref) */
  const createdUnsentRef = useRef<string | null>(null);
  const [post, setPost] = useState<PickedPost | null>(null);
  const [event, setEvent] = useState<PickedEvent | null>(null);
  const [appPath, setAppPath] = useState("");
  const [targetType, setTargetType] = useState<string>(() => scope?.allowedTargets[0] ?? "all");
  const [regionCode, setRegionCode] = useState("");
  const [selectedIds, setSelectedIds] = useState("");
  /** 「이 글 작성자」로 고른 글 (범위판이 이 선택을 열 때만) */
  const [authorPost, setAuthorPost] = useState<CommunityAuthorPost | null>(null);
  const isPostAuthor = targetType === POST_AUTHOR_TARGET;
  /** 서버에 보내는 대상 — 「이 글 작성자」는 회원 지정 */
  const sendTargetType = isPostAuthor ? "selected_users" : targetType;
  const sendSelectedIds = isPostAuthor ? authorPost?.userId ?? "" : selectedIds;
  const [sendMode, setSendMode] = useState<CampaignSendMode>("immediate");
  /** datetime-local 값 = PHT (`adminManilaInputToIso` 로 저장). */
  const [scheduledAt, setScheduledAt] = useState("");
  const [channel, setChannel] = useState<Channel>("push_and_in_app");
  const [imageUrl, setImageUrl] = useState("");
  /** 수정 모드에서 푸시·알림함 이미지가 달랐으면 알림함 이미지를 보존한다. */
  const [inAppImageOverride, setInAppImageOverride] = useState<string | null>(null);
  const [extraTestIds, setExtraTestIds] = useState("");
  // 반복 발송은 기존 반복 캠페인 수정에서만 보인다 (새 알림은 지금 · 예약).
  const [recurrenceKind, setRecurrenceKind] = useState<RecurrenceKind>("weekly");
  const [recurrenceTime, setRecurrenceTime] = useState("09:00");
  const [recurrenceWeekday, setRecurrenceWeekday] = useState(1);
  const [recurrenceStartAt, setRecurrenceStartAt] = useState("");
  const [recurrenceEndAt, setRecurrenceEndAt] = useState("");
  const [recurrenceTimezone, setRecurrenceTimezone] = useState("Asia/Manila");

  const [picker, setPicker] = useState<"post" | "event" | null>(null);
  const [pickerQ, setPickerQ] = useState("");
  const [postRows, setPostRows] = useState<PostRow[]>([]);
  const [eventRows, setEventRows] = useState<EventRow[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  /** 생성은 됐지만 발송 요청이 실패한 캠페인 — 중복 생성을 막고 상세로 안내한다. */
  const [createdUnsentId, setCreatedUnsentId] = useState<string | null>(null);
  // ADM-04: the create form doubles as the edit form (`?edit=<campaignId>`).
  // 범위판도 `?edit=` 를 받는다(상세 「수정」·복제 → 범위판 주소 · 독립 재감사 2026-12-02). 고른 대상이 범위판에서
  // 고를 수 없는 종류면 수정을 막고 안내한다(아래 불러오기).
  const editId = embedded ? "" : searchParams.get("edit")?.trim() ?? "";
  /** 알림 상세 주소 앞부분 — 범위판이면 범위판 주소 */
  const detailBase = scope ? scope.listHref : "/admin/notifications";
  const [editStatus, setEditStatus] = useState<string | null>(null);
  const [editBlocked, setEditBlocked] = useState<string | null>(null);
  const [editLoading, setEditLoading] = useState(!embedded && Boolean(searchParams.get("edit")?.trim()));
  const [editLoadErr, setEditLoadErr] = useState<AdminLoadFailure | null>(null);
  const [editReloadKey, setEditReloadKey] = useState(0);
  // IA-01: 실제 수신자 발송·예약 = `manage` 키. 본인 테스트 발송은 그대로. 서버 가드가 최종 판정.
  const sendAction = useAdminRouteAction("/admin/notifications");

  const loadPost = async (id: string, opts?: { categoryFromPost?: boolean }) => {
    const res = await fetch(`/api/admin/app-notices/${encodeURIComponent(id)}`, { credentials: "include" });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; notice?: PickedPost };
    if (res.ok && j.ok && j.notice) {
      setPost(j.notice);
      // 고객센터 글 상세의 「알림 보내기」로 열면 분류 = 그 글의 게시판
      if (opts?.categoryFromPost) {
        const ct = String(j.notice.content_type ?? "");
        setCategory(ct === "system" ? "system" : ct === "update" ? "update" : ct === "marketing" ? "benefit" : "notice");
      }
    } else setPost({ id, title: id, content_type: "notice" });
  };

  const loadEvent = async (id: string) => {
    setEvent({ id, title: id });
    const res = await fetch(`/api/admin/platform-events/${encodeURIComponent(id)}`, { credentials: "include" });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; event?: EventRow };
    if (res.ok && j.ok && j.event) {
      setEvent({ id, title: j.event.title || id, imageUrl: j.event.heroImageUrl || j.event.thumbnailUrl || null });
    }
  };

  // 공지 상세 「알림 보내기」 등에서 열 때 — 목적지만 채운다 (내용은 운영자가 쓴다).
  useEffect(() => {
    if (embedded || searchParams.get("edit")) return;
    const qTitle = searchParams.get("title");
    if (qTitle) setTitle(qTitle);
    const qBody = searchParams.get("body");
    if (qBody) setBody(qBody);
    const qNotice = searchParams.get("appNoticeId")?.trim();
    if (qNotice) {
      setDestination("post");
      void loadPost(qNotice, { categoryFromPost: true });
    }
    const qCategory = searchParams.get("category")?.trim();
    if (qCategory === "notice" || qCategory === "system" || qCategory === "update" || qCategory === "benefit") {
      setCategory(qCategory);
    } else if (qCategory === "event" || qCategory === "marketing") {
      // 옛 주소의 분류(이벤트·마케팅) = 혜택·이벤트
      setCategory("benefit");
    }
    // 쿠폰 운영 「홍보 알림 만들기」 — 앱 안 주소로 바로 이동 (플랫폼 감사 v3 §3-3)
    const qDeeplink = searchParams.get("deeplink")?.trim();
    if (qDeeplink && qDeeplink.startsWith("/") && !qNotice) {
      setDestination("app");
      setAppPath(qDeeplink);
    }
    // 정보 공유 회원 상세 「알림 보내기」 (설계 §5-3 S12 · 4단계) — 받는 사람 「회원 지정」 + 회원 id 를 미리 채운다.
    // 범위판이면 그 범위가 「회원 지정」을 열 때만 채운다.
    const qUserIds = parseCampaignUserIds(searchParams.get("userIds") ?? "");
    if (qUserIds.length > 0 && (!scope || scope.allowedTargets.includes("selected_users"))) {
      setTargetType("selected_users");
      setSelectedIds(qUserIds.join("\n"));
    }
    // 정보 공유 게시글 상세 「작성자에게 알림」 — 「이 글 작성자」 + 그 글을 미리 고른다 (시안 §4-9).
    const qPostId = searchParams.get("postId")?.trim();
    if (qPostId && scope?.allowedTargets.includes(POST_AUTHOR_TARGET)) {
      setTargetType(POST_AUTHOR_TARGET);
      void loadCommunityAuthorPost(qPostId)
        .then((p) => setAuthorPost(p))
        .catch(() => setAuthorPost(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 창(embedded)은 주소 값을 쓰지 않는다
  }, [searchParams]);

  // ADM-04 edit mode: hydrate the form from the stored campaign (draft · scheduled · paused only).
  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    void (async () => {
      setBusy(true);
      setEditLoading(true);
      try {
        const res = await fetch(`/api/admin/notification-campaigns/${encodeURIComponent(editId)}`, {
          credentials: "include",
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          campaign?: Record<string, unknown>;
          allowed_actions?: string[];
          effective_status?: string;
        };
        if (cancelled) return;
        if (!res.ok || !j.ok || !j.campaign) {
          setEditBlocked(t("admin_notif_not_found"));
          if (res.status !== 404) {
            setEditLoadErr({ code: adminSafeErrorCode(j.error), httpStatus: res.status });
          }
          return;
        }
        setEditLoadErr(null);
        setEditBlocked(null);
        const c = j.campaign;
        const status = typeof j.effective_status === "string" ? j.effective_status : String(c.status ?? "");
        setEditStatus(status);
        if (!Array.isArray(j.allowed_actions) || !j.allowed_actions.includes("edit")) {
          setEditBlocked(
            safeT("admin_campaign_cms_edit_blocked")
          );
        }
        const str = (v: unknown) => (typeof v === "string" ? v : "");
        setCategory(campaignListKindOf({ type: c.type, target_payload: c.target_payload }));
        setTitle(str(c.title));
        setBody(str(c.body));
        const ch = str(c.channel);
        if (ch === "push_only" || ch === "in_app_only" || ch === "push_and_in_app" || ch === "test_only") {
          setChannel(ch);
        }
        setTargetType(str(c.target_type) || "all");
        if (scope && !scope.allowedTargets.includes(str(c.target_type) || "all")) {
          setEditBlocked(t("admin_info_share_scope_notif_edit_target_blocked"));
        }
        const pushImg = str(c.push_image_url);
        const inAppImg = str(c.in_app_image_url);
        setImageUrl(pushImg || inAppImg);
        setInAppImageOverride(inAppImg && inAppImg !== pushImg ? inAppImg : null);
        setRegionCode(str(c.segment_region_code));
        setSelectedIds(readSelectedUserIdsFromPayload(c.target_payload).join("\n"));
        // 목적지 복원 — 글 · 이벤트 · 알림 상세 · 앱 화면(이전 방식 랜딩 포함)
        const contentId = payloadString(c.target_payload, "appNoticeId", "content_id");
        const eventId = payloadString(c.target_payload, "platform_event_id", "event_id");
        if (contentId) {
          setDestination("post");
          void loadPost(contentId);
        } else if (eventId) {
          setDestination("event");
          void loadEvent(eventId);
        } else if (payloadString(c.target_payload, "destination") === "inbox_detail") {
          setDestination("inbox");
        } else if (str(c.deeplink_url) || str(c.target_url)) {
          setDestination("app");
          setAppPath(str(c.deeplink_url) || str(c.target_url));
        } else {
          setDestination("inbox");
        }
        const mode = str(c.send_mode);
        setSendMode(mode === "scheduled" || mode === "recurring" ? mode : "immediate");
        setScheduledAt(adminIsoToManilaInput(str(c.scheduled_at)));
        const rk = str(c.recurrence_kind);
        if (rk === "daily" || rk === "weekly" || rk === "monthly") setRecurrenceKind(rk);
        if (str(c.recurrence_time)) setRecurrenceTime(str(c.recurrence_time).slice(0, 5));
        if (typeof c.recurrence_weekday === "number") setRecurrenceWeekday(c.recurrence_weekday);
        if (str(c.recurrence_timezone)) setRecurrenceTimezone(str(c.recurrence_timezone));
        setRecurrenceStartAt(adminIsoToManilaInput(str(c.recurrence_start_at)));
        setRecurrenceEndAt(adminIsoToManilaInput(str(c.recurrence_end_at)));
      } catch {
        if (!cancelled) setEditLoadErr({ code: "network_error" });
      } finally {
        if (!cancelled) {
          setBusy(false);
          setEditLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `t`/`lang` omitted on purpose: hydrate once per campaign id (i18n boot recreates `t`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, editReloadKey]);

  const editingLive = Boolean(editId) && editStatus !== null && editStatus !== "draft";
  /** ADM-04: scheduled keeps `scheduled`, paused keeps `recurring`. */
  const sendModeAllowed = (mode: CampaignSendMode) => {
    if (editStatus === "scheduled") return mode === "scheduled";
    if (editStatus === "paused") return mode === "recurring";
    return true;
  };
  // Owner 2026-11-02 (푸시·알림 발송 시안 v3 구현 승인): 새 알림도 반복 발송 가능 (v3 의 「새 알림 반복 제거」를 되돌림).
  const sendModes: CampaignSendMode[] = ["immediate", "scheduled", "recurring"];

  const type = campaignTypeForNoticeCategory(category);
  const allowedDestinations = CATEGORY_DESTINATIONS[category];
  const postFitsCategory = !post || CATEGORY_BOARDS[category].includes(String(post.content_type ?? ""));
  const newPostType = CATEGORY_NEW_POST_TYPE[category];
  /** 분류를 바꾸면 그 분류에서 고를 수 없는 목적지·글을 비운다(서버가 거부하는 조합을 만들지 않는다). */
  // 숨김 새 글이 아닌 글로 바꾸거나 목적지를 바꾸면 그 숨김 글은 이 알림과 상관없어진다 — 게시 대상에서 뺀다(숨김 유지).
  useEffect(() => {
    if (hiddenNewPostId && (destination !== "post" || post?.id !== hiddenNewPostId)) setHiddenNewPostId(null);
  }, [hiddenNewPostId, destination, post?.id]);

  const chooseCategory = (next: CampaignNoticeCategory) => {
    setCategory(next);
    if (!CATEGORY_DESTINATIONS[next].includes(destination)) setDestination(CATEGORY_DESTINATIONS[next][0]);
    if (post && !CATEGORY_BOARDS[next].includes(String(post.content_type ?? ""))) setPost(null);
    if (next !== "benefit") setEvent(null);
  };

  // ③ 받는 사람 인원 — 발송과 같은 대상 계산(audience-preview). 입력이 멈춘 뒤 1번 읽는다.
  const audienceUserIdsKey = sendTargetType === "selected_users" ? parseCampaignUserIds(sendSelectedIds).join(",") : "";
  useEffect(() => {
    let cancelled = false;
    setAudienceCount(null);
    const timer = window.setTimeout(() => {
      void fetch("/api/admin/notification-campaigns/audience-preview", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          target_type: sendTargetType,
          channel,
          segment_region_code: targetType === "region" ? regionCode : null,
          target_user_ids: audienceUserIdsKey ? audienceUserIdsKey.split(",") : [],
        }),
      })
        .then((r) => r.json())
        .then(
          (j: {
            ok?: boolean;
            audience?: { inAppEligibleUsers?: number; pushEligibleUsers?: number; pushPreviewFailed?: boolean };
          }) => {
            if (!cancelled && j.ok && typeof j.audience?.inAppEligibleUsers === "number") {
              setAudienceCount({
                inbox: j.audience.inAppEligibleUsers,
                push: j.audience.pushEligibleUsers ?? 0,
                // 확정 설계 B-4 — 설정을 못 읽으면 0·추정치 대신 「계산 실패」
                pushFailed: j.audience.pushPreviewFailed === true,
              });
            }
          }
        )
        .catch(() => undefined);
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [type, targetType, sendTargetType, channel, regionCode, audienceUserIdsKey, audienceRetry]);
  const soundLabel = useCategorySoundLabel(category, lang === "ko");
  const deeplink =
    destination === "post" && post
      ? buildCustomerCenterBoardDetailPath(parseCustomerCenterContentType(post.content_type, "notice"), post.id)
      : destination === "event" && event
        ? buildPlatformEventDetailPath(event.id)
        : destination === "app"
          ? appPath.trim()
          : "";
  const inAppImage = inAppImageOverride ?? imageUrl;

  const presentation = useMemo(
    () =>
      buildAdminCampaignNotificationPresentation({
        title: title.trim() || "DIBAY",
        body: body.trim() || "-",
        type,
        channel,
        deeplink_url: deeplink || null,
        web_url: null,
        push_image_url: imageUrl || null,
        in_app_image_url: inAppImage || null,
        target_type: sendTargetType,
        appNoticeId: destination === "post" ? post?.id ?? null : null,
      }),
    [title, body, type, channel, deeplink, imageUrl, inAppImage, sendTargetType, destination, post]
  );

  const formState: CampaignCreateFormState = {
    destination,
    title,
    body,
    postId: post?.id ?? "",
    eventId: event?.id ?? "",
    appPath,
    targetType: sendTargetType,
    regionCode,
    selectedIds: sendSelectedIds,
    sendMode,
    scheduledAt,
  };
  const categoryMissing = !postFitsCategory
    ? [{ id: "post" as const, ko: translateBy("ko", "admin_notif_s1_missing_board"), en: translateBy("en", "admin_notif_s1_missing_board") }]
    : [];
  const missingTest = [...categoryMissing, ...campaignCreateMissingForTest(formState)];
  const postAuthorMissing =
    isPostAuthor && !authorPost
      ? [
          {
            id: "selected_users" as const,
            ko: translateBy("ko", "admin_info_share_scope_n_author_missing"),
            en: translateBy("en", "admin_info_share_scope_n_author_missing"),
          },
        ]
      : [];
  const missingSend = [
    ...categoryMissing,
    ...postAuthorMissing,
    ...campaignCreateMissingForSend(formState).filter((m) => !(isPostAuthor && m.id === "selected_users")),
  ];
  const sendReady = missingSend.length === 0;

  const errorFrom = (j: { error?: unknown }) => campaignCreateErrorMessage(j.error, lang);
  const toIsoOrNull = (local: string) => (local ? (adminManilaInputToIso(local) ?? null) : null);

  /** 생성·수정·테스트가 같은 본문을 쓴다 (서버 `parseCampaignWriteInput` 한 곳에서 검사). */
  const buildPayload = () => {
    const destinationPayload = {
      ...(destination === "event" && event
        ? { platform_event_id: event.id }
        : destination === "post" && post?.content_type === "update"
          ? // S7 — 업데이트 소식 글: 시스템 알림 + 글 종류를 함께 보내 목적지가 업데이트 소식 글이 되게 한다
            { content_type: "update" }
          : campaignDestinationPayload(destination) ?? {}),
      // 보낼 때 고른 분류 — 보낸 알림 목록의 분류 탭(서버가 저장 때 남긴다)
      notice_category: category,
    };
    return {
      title,
      body,
      type,
      channel,
      target_type: sendTargetType,
      deeplink_url: deeplink || null,
      web_url: null,
      push_image_url: imageUrl || null,
      in_app_image_url: inAppImage || null,
      segment_region_code: targetType === "region" ? regionCode : null,
      target_user_ids: sendTargetType === "selected_users" ? parseCampaignUserIds(sendSelectedIds) : undefined,
      // 「이 글 작성자」 — 서버가 이 글의 작성자로 받는 사람을 다시 정하고 정보 공유 글인지 확인한다
      ...(isPostAuthor && authorPost ? { author_post_id: authorPost.postId } : {}),
      app_notice_id: destination === "post" ? post?.id ?? null : null,
      ...(destinationPayload ? { target_payload: destinationPayload } : {}),
      ...(scope?.serviceDomain ? { service_domain: scope.serviceDomain } : {}),
      send_mode: sendMode,
      scheduled_at: sendMode === "scheduled" ? toIsoOrNull(scheduledAt) : null,
      recurrence_kind: sendMode === "recurring" ? recurrenceKind : undefined,
      recurrence_time: sendMode === "recurring" ? recurrenceTime : null,
      recurrence_timezone: recurrenceTimezone,
      recurrence_start_at:
        sendMode === "recurring" ? (toIsoOrNull(recurrenceStartAt) ?? new Date().toISOString()) : null,
      recurrence_end_at: sendMode === "recurring" ? toIsoOrNull(recurrenceEndAt) : null,
      recurrence_weekday: sendMode === "recurring" && recurrenceKind === "weekly" ? recurrenceWeekday : null,
    };
  };

  const patchCampaign = async (campaignId: string): Promise<boolean> => {
    const res = await fetch(`/api/admin/notification-campaigns/${encodeURIComponent(campaignId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !j.ok) {
      setErr(errorFrom(j));
      return false;
    }
    return true;
  };

  /** occurrence 가 없으면(멱등 재요청 · 초안) 서버가 활성 회차를 찾거나 만든다. */
  const runCampaignSend = async (campaignId: string, occurrenceId: string | null, reason: string | null) => {
    const sendKey = newClientIdempotencyKey();
    const sr = await fetch(`/api/admin/notification-campaigns/${encodeURIComponent(campaignId)}/send`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "Idempotency-Key": sendKey },
      body: JSON.stringify({
        ...(occurrenceId ? { occurrence_id: occurrenceId } : {}),
        idempotency_key: sendKey,
        reason,
      }),
    });
    const sj = (await sr.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!sr.ok || !sj?.ok) {
      setErr(errorFrom(sj));
      return false;
    }
    return true;
  };

  const timeLabel = () => {
    if (sendMode === "scheduled") return `${formatCampaignTime(toIsoOrNull(scheduledAt))} ${tx("admin_notifications_scheduled_2")}`;
    if (sendMode === "recurring") return `${t(`admin_notif_recurrence_${recurrenceKind}`)} ${recurrenceTime}`;
    return tx("admin_notifications_immediately");
  };

  /** 「새 글 쓰기」로 숨겨 둔 글을 게시/다시 숨김 — 실제 보내기·예약은 게시된 글만 받는다(서버 발송 검사). */
  const setHiddenPostActive = async (active: boolean): Promise<boolean> => {
    if (!hiddenNewPostId) return true;
    const res = await fetch(`/api/admin/app-notices/${encodeURIComponent(hiddenNewPostId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: active }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean };
    return res.ok && j.ok !== false;
  };

  /** 확인창 이후 실행 — 숨긴 새 글은 보내기 직전 게시, 실패하면 다시 숨긴다(취소·실패 시 공개 글이 남지 않음). */
  const dispatch = async (reason: string | null) => {
    // 지금 고른 글이 「새 글 쓰기」로 숨겨 둔 그 글일 때만 게시한다 (재감사: 다른 글로 바꾼 뒤 보내면 상관없는 숨김 글이 공개되던 것)
    if (hiddenNewPostId && destination === "post" && post?.id === hiddenNewPostId) {
      if (!(await setHiddenPostActive(true))) {
        setErr(tx("admin_notif_s1_publish_failed"));
        return;
      }
      const ok = await dispatchInner(reason);
      if (ok) {
        setHiddenNewPostId(null);
        setPost((p) => (p ? { ...p, is_active: true } : p));
      } else if (!createdUnsentRef.current) {
        // 알림이 만들어지지 않았을 때만 다시 숨긴다. 이미 만들어졌으면(발송 요청만 실패) 상세에서 다시 보낼 수 있게 게시 상태로 둔다.
        await setHiddenPostActive(false);
      } else {
        setHiddenNewPostId(null);
      }
      return;
    }
    await dispatchInner(reason);
  };

  /** 새 알림: 생성 → (지금이면) 발송 · 수정: 저장 → (초안이면) 발송·예약. 성공하면 true. */
  const dispatchInner = async (reason: string | null): Promise<boolean> => {
    if (editId) {
      if (!(await patchCampaign(editId))) return false;
      if (!editingLive) {
        if (sendMode === "immediate") {
          if (!(await runCampaignSend(editId, null, reason))) return false;
        } else {
          const ar = await fetch(`/api/admin/notification-campaigns/${encodeURIComponent(editId)}/actions`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "schedule" }),
          });
          const aj = (await ar.json().catch(() => ({}))) as { ok?: boolean; error?: string };
          if (!ar.ok || !aj?.ok) {
            setErr(errorFrom(aj));
            return false;
          }
        }
      }
      router.push(`${detailBase}/${editId}`);
      return true;
    }
    const createKey = newClientIdempotencyKey();
    const res = await fetch("/api/admin/notification-campaigns", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "Idempotency-Key": createKey },
      body: JSON.stringify({ ...buildPayload(), save_as_draft: false, create_request_id: createKey }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; occurrence_id?: string | null; error?: string };
    if (!res.ok || !j.ok || !j.id) {
      setErr(errorFrom(j));
      return false;
    }
    if (sendMode === "immediate" && !(await runCampaignSend(j.id, j.occurrence_id ?? null, reason))) {
      // 캠페인은 만들어졌다 — 같은 버튼으로 다시 만들지 않도록 막고 상세로 안내한다.
      setCreatedUnsentId(j.id);
      createdUnsentRef.current = j.id;
      return false;
    }
    if (embedded) {
      embedded.onDone({
        id: j.id,
        tab: sendMode === "immediate" ? "completed" : "in_progress",
        message:
          sendMode === "immediate"
            ? tx("admin_notifications_sent_see_recipients_for_results")
            : sendMode === "scheduled"
              ? tx("admin_notifications_scheduled")
              : tx("admin_notifications_repeat_started"),
      });
      return true;
    }
    router.push(`${detailBase}/${j.id}`);
    return true;
  };

  /**
   * [발송] = 「전송하시겠습니까?」 확인 1회 → 실행 (Owner 2026-10-30: 대상 수 재입력·사유 입력 삭제).
   * 받는 사람 수는 발송 결과(상세 화면)에서 확인한다.
   */
  const onSend = async () => {
    setErr(null);
    setInfo(null);
    if (!sendReady || busy) return;
    const ko = lang === "ko";
    const who = targetOption ? targetOption.label : targetType;
    // Owner 2026-10-30: 발송 확인은 「전송하시겠습니까?」 1회 (대상 수 재입력·사유 없음) = 저장 등급.
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: editingLive
        ? tx("admin_notifications_save_changes")
        : sendMode === "immediate"
          ? tx("admin_notifications_send_now")
          : tx("admin_notifications_schedule_2"),
      description: `${who} · ${timeLabel()}`,
      confirmLabel: editingLive ? tx("admin_notifications_save") : sendMode === "immediate" ? tx("admin_notifications_send") : tx("admin_notifications_schedule"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      await dispatch(null);
    } finally {
      setBusy(false);
    }
  };

  /** 초안 수정 — 발송하지 않고 저장만. */
  const onSaveDraftEdit = async () => {
    if (!editId) return;
    setErr(null);
    setBusy(true);
    try {
      if (await patchCampaign(editId)) router.push(`${detailBase}/${editId}`);
    } finally {
      setBusy(false);
    }
  };

  const myUserId = adminMe?.userId ?? "";
  const testIds = [...new Set([myUserId, ...parseCampaignUserIds(extraTestIds)].filter(Boolean))].slice(0, 20);

  /** 테스트 = 작성 중인 내용 그대로 내 계정(+추가 ID)에만. 캠페인 목록은 늘지 않는다 (관리자별 sandbox 1건). */
  const onTestSend = async () => {
    setErr(null);
    setInfo(null);
    setBusy(true);
    try {
      const key = newClientIdempotencyKey();
      const res = await fetch("/api/admin/notification-campaigns/test-send", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ ...buildPayload(), send_mode: "immediate", user_ids: testIds }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sent?: number;
        skipped?: number;
        failed?: number;
      };
      if (!res.ok || !j.ok) {
        setErr(errorFrom(j));
        return;
      }
      setInfo(
        tx("admin_notifications_test_sent_summary", { sent: j.sent ?? 0, skipped: j.skipped ?? 0, failed: j.failed ?? 0 })
      );
    } finally {
      setBusy(false);
    }
  };

  const onUpload = async (file: File | null) => {
    if (!file) return;
    setErr(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErr(tx("admin_notifications_only_jpg_png_or_webp_images"));
      return;
    }
    if (file.size > CAMPAIGN_IMAGE_MAX_BYTES) {
      setErr(tx("admin_notifications_images_must_2_mb_or_smaller"));
      return;
    }
    setBusy(true);
    try {
      const url = await uploadCampaignImage(file);
      if (!url) {
        setErr(campaignCreateErrorMessage("upload_failed", lang));
        return;
      }
      setImageUrl(url);
      setInAppImageOverride(null);
    } finally {
      setBusy(false);
    }
  };

  const openPicker = async (kind: "post" | "event") => {
    setPicker(kind);
    setPickerQ("");
    setPickerLoading(true);
    try {
      if (kind === "post") {
        const res = await fetch("/api/admin/app-notices", { credentials: "include" });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; notices?: PostRow[] };
        setPostRows(
          res.ok && j.ok && Array.isArray(j.notices)
            ? j.notices.filter((r) => isCampaignSourcePickable(r) && CATEGORY_BOARDS[category].includes(String(r.content_type ?? "")))
            : []
        );
      } else {
        const res = await fetch("/api/admin/platform-events", { credentials: "include" });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; events?: EventRow[] };
        setEventRows(
          res.ok && j.ok && Array.isArray(j.events)
            ? j.events.filter((e) =>
                isPlatformEventPubliclyAvailable({
                  status: e.status,
                  startsAt: e.startsAt,
                  endsAt: e.endsAt,
                  archivedAt: e.archivedAt,
                })
              )
            : []
        );
      }
    } finally {
      setPickerLoading(false);
    }
  };

  /** 연결한 글·이벤트의 대표 이미지 — 「이 이미지 쓰기」 · 처음 고를 때 이미지가 비어 있으면 자동으로 채운다. */
  const sourceImage =
    destination === "post" ? (post?.hero_image_url ?? "").trim() : destination === "event" ? (event?.imageUrl ?? "").trim() : "";
  const applyImage = (url: string) => {
    setImageUrl(url);
    setInAppImageOverride(null);
  };

  // 보내기 버튼 = 실제 받는 인원(알림함 기준). 혜택·이벤트는 「동의한 회원 N명」 (감사 A-1).
  const sendLabel = editingLive
    ? safeT("admin_campaign_cms_btn_save_changes")
    : sendMode === "scheduled"
      ? tx("admin_notif_s1_schedule_confirm")
      : sendMode === "recurring"
        ? tx("admin_notif_s1_start_repeat")
        : audienceCount && !audienceCount.pushFailed
          ? tx(type === "marketing" ? "admin_notif_s1_send_to_n_consent" : "admin_notif_s1_send_to_n", {
              // 옛 「푸시만」 알림은 알림함이 없으니 푸시 인원 (재감사)
              n: formatAdminNumber(channel === "push_only" ? audienceCount.push : audienceCount.inbox),
            })
          : tx("admin_notif_s1_send_now");

  const destinationOptions: { id: CampaignDestination; label: string }[] = (["post", "event", "app"] as const).map((id) => ({
    id,
    label: tx(DESTINATION_LABEL[id]),
  }));
  const allTargetValues = ["all", "selected_users", "active_users", "region", "community_members", "community_active"];
  // 「이 글 작성자」는 그 선택을 연 범위판(정보 공유)에서만, 범위판이 정한 순서대로
  const targetValues = scope
    ? scope.allowedTargets.filter((v) => allTargetValues.includes(v) || v === POST_AUTHOR_TARGET)
    : [...allTargetValues];
  // 「광고 수신 동의 회원」 대상은 새 작성에서 뺐다 (동의는 발송 판정에서 · Owner 2026-11-03). 예전 알림 수정 때만 보인다.
  if (targetType === "marketing_opt_in") targetValues.push("marketing_opt_in");
  const targetOptions = targetValues.map((value) => ({ value, label: TARGET_LABEL[value] ? tx(TARGET_LABEL[value]) : value }));
  const targetOption = targetOptions.find((o) => o.value === targetType);
  const weekdays = WEEKDAY_KEYS.map((key) => tx(key));
  const blocked = busy || Boolean(createdUnsentId) || Boolean(editBlocked);
  const q = pickerQ.trim().toLowerCase();
  const pickerPosts = postRows.filter((r) => !q || r.title.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
  const pickerEvents = eventRows.filter((r) => !q || r.title.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));

  return (
    <div className={embedded ? "space-y-4" : "mx-auto max-w-5xl space-y-4 p-4"}>
      {embedded ? null : (
        <>
          <Link href={scope?.listHref ?? "/admin/notifications"} className="text-sm text-signature hover:underline">
            ← {t("admin_back_to_list")}
          </Link>
          <AdminPageHeader
            title={
              editId
                ? `${safeT("admin_campaign_cms_edit_title")}${editStatus ? ` · ${campaignStatusLabel(editStatus, lang)}` : ""}`
                : tx("admin_notifications_send_notification")
            }
          />
        </>
      )}
      {editId && editLoading ? <AdminLoadingState ko={lang === "ko"} label={t("common_loading")} /> : null}
      {editId && !editLoading && editLoadErr ? (
        <AdminErrorState
          ko={lang === "ko"}
          code={editLoadErr.code}
          httpStatus={editLoadErr.httpStatus}
          onRetry={() => {
            setEditLoadErr(null);
            setEditBlocked(null);
            setEditReloadKey((k) => k + 1);
          }}
        />
      ) : null}
      {editBlocked && !editLoadErr ? (
        <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-sm text-sam-fg">{editBlocked}</p>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0 space-y-6 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          {/* ① 분류 — 고객센터 게시판·회원 앱 알림 설정과 같은 4개 (알림 감사 2026-12-02 1단계) */}
          <div className="space-y-2" data-admin-notif-category={category}>
            <h2 className="text-sm font-semibold text-sam-fg">{tx("admin_notif_s1_step_category")}</h2>
            <div className="flex flex-wrap gap-2">
              {CATEGORY_ORDER.map((c) => (
                <AdminChipButton key={c} selected={category === c} disabled={editingLive} onClick={() => chooseCategory(c)}>
                  {tx(CATEGORY_LABEL[c])}
                </AdminChipButton>
              ))}
            </div>
            <p className="text-xs text-sam-muted" data-admin-notif-category-hint>
              {tx(CATEGORY_HINT[category])}
            </p>
          </div>

          {/* ② 누르면 열 화면 */}
          <div className="space-y-3" data-admin-notif-destination={destination}>
            <h2 className="text-sm font-semibold text-sam-fg">{tx("admin_notif_s1_step_destination")}</h2>
            <div className="flex flex-wrap gap-2">
              {destinationOptions.filter((o) => allowedDestinations.includes(o.id)).map((o) => (
                <AdminChipButton
                  key={o.id}
                  selected={destination === o.id}
                  disabled={editingLive}
                  onClick={() => setDestination(o.id)}
                >
                  {o.label}
                </AdminChipButton>
              ))}
            </div>
            {destination === "inbox" ? (
              <p className="text-xs text-sam-warning" data-admin-notif-inbox-retired>
                {tx("admin_notifications_notification_detail_retired_choose_or_write")}
              </p>
            ) : null}
            {destination === "post" ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {post ? (
                  <span className="text-sam-fg">
                    {BOARD_LABEL[parseCustomerCenterContentType(post.content_type, "notice")][lang]} · {post.title}
                    {post.is_active === false ? (
                      <span className="text-sam-warning">
                        {" "}
                        · {hiddenNewPostId === post.id ? tx("admin_notif_s1_post_hidden_badge") : tx("admin_notifications_hidden")}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {!editingLive ? (
                  <AdminActionButton variant="secondary" size="sm" onClick={() => void openPicker("post")}>
                    {post ? tx("admin_notifications_change") : tx("admin_notifications_choose_post")}
                  </AdminActionButton>
                ) : null}
                {!editingLive ? (
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setNewPostError(null);
                      setNewPostOpen((v) => !v);
                    }}
                    data-admin-notif-new-post
                  >
                    {tx("admin_notifications_write_new_post")}
                  </AdminActionButton>
                ) : null}
              </div>
            ) : null}
            {destination === "post" && newPostOpen && !editingLive ? (
              <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface-muted p-3 text-sm" data-admin-notif-new-post-panel>
                <p className="text-xs text-sam-muted">
                  {tx("admin_notifications_creates_customer_center_post_from_title")}
                </p>
                <p className="text-xs text-sam-muted" data-admin-notif-new-post-hidden-note>
                  {tx("admin_notif_s1_new_post_hidden")}
                </p>
                <p className="text-xs text-sam-fg">
                  {tx("admin_notifications_board")}: <b>{BOARD_LABEL[newPostType][lang]}</b>
                </p>
                {newPostError ? <p className="text-xs text-sam-danger">{newPostError}</p> : null}
                <AdminActionButton
                  size="sm"
                  disabled={newPostBusy || !title.trim() || !body.trim()}
                  onClick={async () => {
                    setNewPostBusy(true);
                    setNewPostError(null);
                    try {
                      const hero = (inAppImageOverride ?? imageUrl).trim();
                      const res = await fetch("/api/admin/app-notices", {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          title: title.trim(),
                          body: body.trim(),
                          content_type: newPostType,
                          hero_image_url: hero.startsWith("https://") ? hero : null,
                          // 감사 A-3 — 숨김으로 만들고 보낼 때 게시(취소·실패 시 공개 글이 남지 않음)
                          is_active: false,
                        }),
                      });
                      const j = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        error?: string;
                        notice?: PickedPost;
                      };
                      if (!res.ok || !j.ok || !j.notice) {
                        setNewPostError(tx("admin_notifications_could_not_create_post") + (j.error ? ` (${j.error})` : ""));
                        return;
                      }
                      setPost({
                        id: String(j.notice.id),
                        title: String(j.notice.title ?? ""),
                        content_type: String(j.notice.content_type ?? newPostType),
                        is_active: j.notice.is_active ?? false,
                        hero_image_url: j.notice.hero_image_url ?? null,
                      });
                      setHiddenNewPostId(String(j.notice.id));
                      setNewPostOpen(false);
                    } finally {
                      setNewPostBusy(false);
                    }
                  }}
                >
                  {newPostBusy ? tx("admin_notifications_creating") : tx("admin_notifications_create_post_and_use_it")}
                </AdminActionButton>
              </div>
            ) : null}
            {destination === "event" ? (
              <div className="space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {event ? <span className="text-sam-fg">{event.title}</span> : null}
                  {!editingLive ? (
                    <AdminActionButton variant="secondary" size="sm" onClick={() => void openPicker("event")}>
                      {event ? tx("admin_notifications_change_2") : tx("admin_notifications_choose_event")}
                    </AdminActionButton>
                  ) : null}
                </div>
              </div>
            ) : null}
            {destination === "app" ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {CAMPAIGN_APP_SCREEN_PRESETS.map((p) => (
                    <AdminChipButton key={p.path} selected={appPath === p.path} disabled={editingLive} onClick={() => setAppPath(p.path)}>
                      {lang === "ko" ? p.ko : p.en}
                    </AdminChipButton>
                  ))}
                </div>
                <input
                  value={appPath}
                  onChange={(e) => setAppPath(e.target.value)}
                  disabled={editingLive}
                  placeholder={tx("admin_notifications_or_type_in_app_path_e")}
                  className={fieldClass}
                />
              </div>
            ) : null}
          </div>


          {/* ③ 내용 */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-sam-fg">{tx("admin_notif_s1_step_content")}</h2>
            <label className="block text-sm">
              <span className="text-sam-muted">{tx("admin_notifications_title")}</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={fieldClass}
                placeholder={tx("admin_notifications_e_g_update_available")}
              />
              <span className={`mt-1 block text-right text-xs ${title.length > TITLE_GUIDE_MAX ? "text-sam-warning" : "text-sam-meta"}`}>
                {title.length}/{TITLE_GUIDE_MAX}
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-sam-muted">{tx("admin_notifications_message_2")}</span>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} className={fieldClass} />
              <span className={`mt-1 block text-right text-xs ${body.length > BODY_GUIDE_MAX ? "text-sam-warning" : "text-sam-meta"}`}>
                {body.length}/{BODY_GUIDE_MAX}
              </span>
            </label>
            <div className="space-y-2 text-sm" data-admin-notif-image={imageUrl ? "1" : "0"}>
              <span className="text-sam-muted">{tx("admin_notifications_image_optional")}</span>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-ui-rect border border-dashed border-sam-border bg-sam-app">
                  {imageUrl ? (
                    <SamarketThumbnail src={imageUrl} alt="" className="h-24 w-24 object-cover" size={96} />
                  ) : (
                    <span className="text-xs text-sam-meta">{tx("admin_notifications_none")}</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <AdminActionLabel variant="secondary" size="sm">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      disabled={busy || editingLive}
                      onChange={(e) => {
                        void onUpload(e.target.files?.[0] ?? null);
                        e.target.value = "";
                      }}
                    />
                    {imageUrl ? tx("admin_notifications_replace_image") : tx("admin_notifications_upload_image")}
                  </AdminActionLabel>
                  {sourceImage && sourceImage !== imageUrl ? (
                    <AdminActionButton variant="secondary" size="sm" disabled={editingLive} onClick={() => applyImage(sourceImage)}>
                      {destination === "event" ? tx("admin_notifications_use_event_image") : tx("admin_notifications_use_post_image")}
                    </AdminActionButton>
                  ) : null}
                  {imageUrl ? (
                    <AdminActionButton variant="secondary" size="sm" disabled={editingLive} onClick={() => applyImage("")}>
                      {tx("admin_notifications_remove_image")}
                    </AdminActionButton>
                  ) : null}
                </div>
              </div>
              <p className="text-xs text-sam-meta">
                {sourceImage && sourceImage === imageUrl
                  ? `${tx("admin_notifications_using_linked_post_event_image")} `
                  : ""}
                {tx("admin_notifications_jpg_png_or_webp_up_2")}
              </p>
            </div>
          </div>

          {/* ④ 받는 사람 */}
          {scope?.targetNotice ? (
            <p className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 text-xs text-sam-fg" data-admin-notif-scope-notice="1">
              {scope.targetNotice}
            </p>
          ) : null}
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="font-semibold text-sam-fg">{tx("admin_notif_s1_step_target")}</span>
              <select value={targetType} onChange={(e) => setTargetType(e.target.value)} className={fieldClass}>
                {targetOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          {targetType === "selected_users" ? (
            <label className="block text-sm">
              <span className="text-sam-muted">
                {tx("admin_notifications_member_ids_newline_or_comma")} · {parseCampaignUserIds(selectedIds).length}
              </span>
              <textarea value={selectedIds} onChange={(e) => setSelectedIds(e.target.value)} rows={3} className={`${fieldClass} font-mono text-xs`} />
            </label>
          ) : null}
          {isPostAuthor ? (
            <CommunityPostAuthorPicker value={authorPost} onChange={setAuthorPost} fieldClass={fieldClass} />
          ) : null}
          {targetType === "region" ? (
            /**
             * 지역 대상 = 대표 주소의 시/군 LGU(PSGC) — 주소 SSOT (2026-11-09).
             * 이전 「region_code」 글자 입력(profiles 예전 값과 일치 비교)을 전국 시/군 검색으로 대체.
             */
            <div className="block text-sm">
              <span className="text-sam-muted">{t("admin_notif_label_region_code")}</span>
              <p className="mt-1 font-medium text-sam-fg" data-admin-campaign-region-selected={regionCode || ""}>
                {regionCode ? resolvePublicCityName({ cityLguId: regionCode, cityText: null }) ?? regionCode : "—"}
              </p>
              <AdminCampaignRegionLguSelect value={regionCode} onChange={setRegionCode} fieldClass={fieldClass} />
            </div>
          ) : null}
          </div>

          {/* ⑤ 전달 방법 — 접힌 고급 설정에서 꺼냄 (감사 A-4) */}
          <div className="space-y-1 text-sm" data-admin-notif-channel={channel}>
            <span className="font-semibold text-sam-fg">{tx("admin_notif_s1_step_channel")}</span>
            <div className="flex flex-wrap gap-2 pt-1">
              {/* 「푸시만」은 새 작성에서 뺐다(재감사 B-2) — 예전 push_only 알림 수정 때만 보인다. */}
              {(channel === "push_only"
                ? (["push_and_in_app", "push_only", "in_app_only"] as const)
                : (["push_and_in_app", "in_app_only"] as const)
              ).map((c) => (
                <AdminChipButton key={c} selected={channel === c} disabled={editingLive} onClick={() => setChannel(c)}>
                  {tx(CHANNEL_LABEL[c])}
                </AdminChipButton>
              ))}
            </div>
          </div>

          {/* ⑥ 보내는 때 */}
          <div className="space-y-3 text-sm">
            <span className="font-semibold text-sam-fg">{tx("admin_notif_s1_step_when")}</span>
            <div className="flex flex-wrap gap-2 pt-1">
              {sendModes.map((mode) => (
                <AdminChipButton key={mode} selected={sendMode === mode} disabled={!sendModeAllowed(mode)} onClick={() => setSendMode(mode)}>
                  {mode === "immediate" ? tx("admin_notifications_now") : mode === "scheduled" ? tx("admin_notifications_schedule") : tx("admin_notifications_repeat_2")}
                </AdminChipButton>
              ))}
            </div>
          {sendMode === "scheduled" ? (
            <label className="block text-sm">
              <span className="text-sam-muted">{tx("admin_notifications_scheduled_time_pht")}</span>
              <input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className={fieldClass} />
            </label>
          ) : null}
          {sendMode === "recurring" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {(["daily", "weekly", "monthly"] as const).map((k) => (
                  <AdminChipButton key={k} selected={recurrenceKind === k} onClick={() => setRecurrenceKind(k)}>
                    {t(`admin_notif_recurrence_${k}`)}
                  </AdminChipButton>
                ))}
              </div>
              {recurrenceKind === "weekly" ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("admin_notif_label_recurrence_weekday")}>
                  {weekdays.map((d, i) => (
                    <AdminChipButton key={d} selected={recurrenceWeekday === i} onClick={() => setRecurrenceWeekday(i)}>
                      {d}
                    </AdminChipButton>
                  ))}
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm">
                  <span className="text-sam-muted">
                    {tx("admin_notifications_send_time")} ({recurrenceTimezone === "Asia/Manila" ? "PHT" : recurrenceTimezone})
                  </span>
                  <input type="time" value={recurrenceTime} onChange={(e) => setRecurrenceTime(e.target.value)} className={fieldClass} />
                </label>
                <label className="block text-sm">
                  <span className="text-sam-muted">{tx("admin_notifications_starts")}</span>
                  <input type="datetime-local" value={recurrenceStartAt} onChange={(e) => setRecurrenceStartAt(e.target.value)} className={fieldClass} />
                </label>
                <label className="block text-sm">
                  <span className="text-sam-muted">{tx("admin_notifications_ends_empty_no_end")}</span>
                  <input type="datetime-local" value={recurrenceEndAt} onChange={(e) => setRecurrenceEndAt(e.target.value)} className={fieldClass} />
                </label>
              </div>
            </div>
          ) : null}
          </div>

          {/* 받는 사람 수 · 알림음 (알림음은 「알림 › 알림음」 한 곳에서만 바꾼다 — 감사 B-3) */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sam-fg" data-admin-notif-kind="1">
            <span>
              {tx("admin_notifications_recipients_2")}:{" "}
              <b data-admin-notif-audience-count>
                {audienceCount == null
                  ? tx("admin_notifications_counting")
                  : audienceCount.pushFailed
                    ? tx("admin_notifications_audience_push_count_failed", { v: formatAdminNumber(audienceCount.inbox) })
                    : tx(
                        type === "marketing"
                          ? "admin_notifications_audience_inbox_push_opted_in"
                          : "admin_notifications_audience_inbox_push",
                        { inbox: formatAdminNumber(audienceCount.inbox), push: formatAdminNumber(audienceCount.push) }
                      )}
              </b>
              {audienceCount?.pushFailed ? (
                <AdminActionButton
                  variant="secondary"
                  size="sm"
                  className="ml-2"
                  onClick={() => setAudienceRetry((n) => n + 1)}
                >
                  {tx("admin_notifications_refresh")}
                </AdminActionButton>
              ) : null}
            </span>
            <span className="flex items-center gap-2" data-admin-notif-sound>
              {tx("admin_notifications_sound")}: <b>{soundLabel ?? "—"}</b>
              <Link href="/admin/notifications/sounds?tab=member" className="text-signature hover:underline" data-admin-notif-sound-link>
                {tx("admin_notif_s1_sound_link")} →
              </Link>
            </span>
          </div>

          <details className="rounded-ui-rect border border-sam-border-soft p-3 text-sm">
            <summary className="cursor-pointer text-sam-muted">{tx("admin_notif_s1_test_extra_summary")}</summary>
            <div className="mt-3 space-y-2">
              <p className="text-xs text-sam-muted">{tx("admin_notif_s1_test_note")}</p>
              <label className="block">
                <span className="text-sam-muted">{tx("admin_notifications_extra_test_recipient_ids_my_account")}</span>
                <textarea value={extraTestIds} onChange={(e) => setExtraTestIds(e.target.value)} rows={2} className={`${fieldClass} font-mono text-xs`} />
              </label>
            </div>
          </details>
        </section>

        {/* 오른쪽 — 미리보기 · 버튼 */}
        <aside className="space-y-4 lg:sticky lg:top-4">
          <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <p className="text-xs text-sam-muted">{tx("admin_notifications_preview_2")}</p>
            <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-app p-3" data-admin-notif-preview="1">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-sam-fg">{presentation.pushPayload.title}</p>
                <p className="line-clamp-3 text-xs text-sam-muted">{presentation.pushPayload.body}</p>
              </div>
              {presentation.pushImageUrl ? (
                <SamarketThumbnail
                  src={presentation.pushImageUrl}
                  alt=""
                  className="h-36 w-full rounded-ui-rect object-cover"
                  size={288}
                />
              ) : null}
            </div>
            {/* 알림 최종 설계 §5-6 — 앱 알림 줄 · 고객센터 목록 줄·상세 미리보기 (쓴 그대로 1:1) */}
            <p className="pt-1 text-xs text-sam-muted">{tx("admin_notifications_app_bell_row")}</p>
            <div className="flex gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-2.5" data-admin-notif-preview-row>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-sam-fg">{presentation.pushPayload.title}</p>
                <p className="truncate text-xs text-sam-muted">{presentation.pushPayload.body}</p>
                <p className="mt-0.5 text-xs font-semibold text-sam-primary">
                  {destination === "post" && post
                    ? tx("admin_notifications_open_in_board", { board: BOARD_LABEL[parseCustomerCenterContentType(post.content_type, "notice")][lang] })
                    : destination === "event"
                      ? tx("admin_notifications_open_event")
                      : destination === "app"
                        ? tx("admin_notifications_open_app_screen")
                        : tx("admin_notifications_choose_destination")}
                </p>
              </div>
              {(inAppImageOverride ?? imageUrl).trim().startsWith("https://") ? (
                <SamarketThumbnail
                  src={(inAppImageOverride ?? imageUrl).trim()}
                  alt=""
                  className="h-12 w-12 shrink-0 rounded-ui-rect object-cover"
                  size={96}
                />
              ) : null}
            </div>
            {destination === "post" && post ? (
              <>
                <p className="pt-1 text-xs text-sam-muted">{tx("admin_notifications_customer_center_row_detail")}</p>
                <div className="space-y-1.5 rounded-ui-rect border border-sam-border bg-sam-surface p-2.5" data-admin-notif-preview-post>
                  <p className="text-xs font-semibold text-sam-primary">
                    {BOARD_LABEL[parseCustomerCenterContentType(post.content_type, "notice")][lang]}
                  </p>
                  <p className="text-sm font-bold text-sam-fg">{post.title}</p>
                  {post.hero_image_url ? (
                    <SamarketThumbnail src={post.hero_image_url} alt="" className="h-24 w-full rounded-ui-rect object-cover" size={240} />
                  ) : null}
                  <p className="text-xs text-sam-muted">
                    {tx("admin_notifications_bottom_button")}{" "}
                    {tx("admin_notifications_board_list", { board: BOARD_LABEL[parseCustomerCenterContentType(post.content_type, "notice")][lang] })}
                  </p>
                </div>
              </>
            ) : null}
            <p className="text-xs text-sam-meta">
              {targetOption ? targetOption.label : targetType} · {tx(CHANNEL_LABEL[channel])} · {timeLabel()}
            </p>
          </div>

          <div className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            {!sendReady ? (
              <ul className="space-y-1 text-sm text-sam-danger" data-admin-notif-missing={missingSend.length}>
                {missingSend.map((m) => (
                  <li key={m.id}>· {lang === "ko" ? m.ko : m.en}</li>
                ))}
              </ul>
            ) : null}
            {err ? (
              <p className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-2 text-sm text-sam-danger" role="alert">
                {err}
              </p>
            ) : null}
            {info ? (
              <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-sm text-sam-fg" role="status">
                {info}
              </p>
            ) : null}
            {createdUnsentId ? (
              <AdminActionLink href={`${detailBase}/${encodeURIComponent(createdUnsentId)}`} className="w-full">
                {tx("admin_notifications_open_created_notification")}
              </AdminActionLink>
            ) : null}

            <AdminActionButton
              variant="primary"
              className="w-full"
              disabled={blocked || !sendAction.allowed || !sendReady}
              title={sendAction.reason ?? undefined}
              onClick={() => void onSend()}
              data-admin-notif-review="1"
            >
              {sendLabel}
            </AdminActionButton>
            <AdminActionButton
              variant="secondary"
              className="w-full"
              disabled={blocked || missingTest.length > 0 || testIds.length === 0}
              onClick={() => void onTestSend()}
              data-admin-notif-test="1"
            >
              {tx("admin_notifications_test_on_my_phone")}
            </AdminActionButton>
            {embedded ? (
              <AdminActionButton variant="ghost" className="w-full" disabled={busy} onClick={embedded.onClose}>
                {t("admin_notif_btn_cancel")}
              </AdminActionButton>
            ) : null}
            {editId ? (
              <div className="flex justify-between gap-2">
                <AdminActionLink href={`${detailBase}/${encodeURIComponent(editId)}`} variant="ghost" size="sm">
                  {t("admin_notif_btn_cancel")}
                </AdminActionLink>
                {editStatus === "draft" ? (
                  <AdminActionButton variant="secondary" size="sm" disabled={blocked || missingTest.length > 0} onClick={() => void onSaveDraftEdit()}>
                    {safeT("admin_campaign_cms_btn_save_changes")}
                  </AdminActionButton>
                ) : null}
              </div>
            ) : null}
            {!sendAction.allowed && sendAction.reason ? (
              <p className="text-xs text-sam-muted" data-admin-action-denied="1">
                {translateBy(lang, "admin_send_disabled_reason", { reason: sendAction.reason }, "en")}
              </p>
            ) : null}
          </div>
        </aside>
      </div>

      {picker ? (
        <DibayOverlayRoot open onClose={() => setPicker(null)} dismissible placement="center" zRole="dialog">
          <div className={`${OverlayUi.dialogPanel} !max-w-lg max-h-[80vh] overflow-hidden !p-0`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b border-[color:var(--overlay-border)] px-4 py-3">
              <h3 className={`${OverlayUi.title} min-w-0 flex-1 !text-left`}>
                {picker === "post" ? tx("admin_notifications_published_posts") : tx("admin_notifications_live_events")}
              </h3>
              <DibayOverlayButton roleTone="text" className="!min-h-9 !w-auto !flex-none !px-2" onClick={() => setPicker(null)}>
                {t("admin_notif_btn_cancel")}
              </DibayOverlayButton>
            </div>
            <div className="space-y-2 p-4">
              <input
                value={pickerQ}
                onChange={(e) => setPickerQ(e.target.value)}
                placeholder={safeT("admin_notif_picker_search_ph")}
                className="w-full rounded-ui-rect border border-sam-border bg-sam-app px-2 py-2 text-sm"
              />
              {pickerLoading ? (
                <p className="text-xs text-sam-muted">{t("common_loading")}</p>
              ) : (
                <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
                  {picker === "post"
                    ? pickerPosts.map((row) => (
                        <li key={row.id}>
                          <AdminListItemButton
                            className="border border-sam-border-soft"
                            onClick={() => {
                              setPost({
                                id: row.id,
                                title: row.title,
                                content_type: String(row.content_type ?? "notice"),
                                is_active: row.is_active,
                                hero_image_url: row.hero_image_url ?? null,
                              });
                              if (!imageUrl && row.hero_image_url) applyImage(row.hero_image_url);
                              setPicker(null);
                            }}
                          >
                            <span className="mr-2 text-xs text-sam-muted">{BOARD_LABEL[parseCustomerCenterContentType(row.content_type, "notice")][lang]}</span>
                            <span className="text-sm font-medium text-sam-fg">{row.title}</span>
                          </AdminListItemButton>
                        </li>
                      ))
                    : pickerEvents.map((row) => (
                        <li key={row.id}>
                          <AdminListItemButton
                            className="border border-sam-border-soft"
                            onClick={() => {
                              const eventImage = row.heroImageUrl || row.thumbnailUrl || null;
                              setEvent({ id: row.id, title: row.title, imageUrl: eventImage });
                              if (!imageUrl && eventImage) applyImage(eventImage);
                              setPicker(null);
                            }}
                          >
                            <span className="text-sm font-medium text-sam-fg">{row.title}</span>
                          </AdminListItemButton>
                        </li>
                      ))}
                  {(picker === "post" ? pickerPosts.length : pickerEvents.length) === 0 ? (
                    <li className="py-6 text-center text-xs text-sam-muted">
                      {picker === "post"
                        ? tx("admin_notif_s1_no_posts", {
                            board: CATEGORY_BOARDS[category]
                              .map((b) => BOARD_LABEL[parseCustomerCenterContentType(b, "notice")][lang])
                              .join("·"),
                          })
                        : tx("admin_notif_s1_no_events")}
                    </li>
                  ) : null}
                </ul>
              )}
            </div>
          </div>
        </DibayOverlayRoot>
      ) : null}
    </div>
  );
}

/**
 * 캠페인 지역 대상 선택 — 전국 시/군 LGU 검색(주소 SSOT, 2026-11-09). 관리자 표준: 검색칸 + 선택 목록(select).
 * 값 = 시/군 PSGC(대표 주소 user_addresses.canonical_lgu_id 와 같은 기준).
 */
function AdminCampaignRegionLguSelect({
  value,
  onChange,
  fieldClass,
}: {
  value: string;
  onChange: (lguId: string) => void;
  fieldClass: string;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Array<{ canonicalId: string; label: string }>>([]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const tmr = window.setTimeout(() => {
      void fetch(`/api/trade/national-lgu?${new URLSearchParams({ q, limit: "30" }).toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { results?: Array<{ canonicalId?: string; displayName?: string; provinceName?: string | null; regionName?: string }> } | null) => {
          if (cancelled || !j) return;
          setHits(
            (j.results ?? [])
              .filter((r) => typeof r.canonicalId === "string" && typeof r.displayName === "string")
              .map((r) => ({
                canonicalId: r.canonicalId as string,
                label: [r.displayName, r.provinceName || r.regionName].filter(Boolean).join(" · "),
              })),
          );
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(tmr);
    };
  }, [query]);
  return (
    <div className="mt-2 space-y-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Quezon City · Bacoor …"
        className={fieldClass}
        data-admin-campaign-region-search=""
      />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={fieldClass}
        data-admin-campaign-region-select=""
      >
        <option value="">—</option>
        {value && !hits.some((h) => h.canonicalId === value) ? (
          <option value={value}>{resolvePublicCityName({ cityLguId: value, cityText: null }) ?? value}</option>
        ) : null}
        {hits.map((h) => (
          <option key={h.canonicalId} value={h.canonicalId}>
            {h.label}
          </option>
        ))}
      </select>
    </div>
  );
}
