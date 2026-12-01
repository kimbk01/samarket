/**
 * 광고·배너 › 광고 이력 — 「누가 언제 무엇을 했나」 표 (광고 설계 v4 6-11 · Owner 「권장안대로 승인」 2026-12-01).
 * 칸: 시각 · 관리자 · 광고 · 한 일(등록 / 수정 전→후 / 승인 / 반려 / 일시중지·재개 / 종료 / 삭제 / 되살리기) · 사유.
 * 원천 = 감사 기록(audit_logs) 중 광고 기록 이름(`ADS_CONSOLE_AUDIT_TARGET_TYPES` — 광고 상세 이력과 같은 목록)만.
 * 순수 함수 (서버 읽기 `load-admin-action-history.ts` · 화면 · 시험 공용). 옛 캠페인 단위 이력 화면을 대신한다.
 */
import { adsConsoleHistoryVerb, type AdsConsoleHistoryVerb } from "@/lib/admin/ads-console/display";
import { ADS_CONSOLE_KIND_GROUP } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind, AdsConsoleKindGroup } from "@/lib/admin/ads-console/types";

/** 감사 기록 이름(target_type) → 광고 종류. 한 이름이 여러 종류일 수 있으면(피드 캠페인·팝업 캠페인) 원장 행으로 다시 푼다. */
export const AD_HISTORY_TARGET_KIND: Readonly<Record<string, AdsConsoleKind>> = {
  "ad:trade_promotion": "trade_promotion",
  trade_promotion_order: "trade_promotion",
  "advertising:boost_trade": "trade_promotion",
  "ad:community_promotion": "community_promotion",
  community_promotion_order: "community_promotion",
  "advertising:boost_community": "community_promotion",
  "ad:feed_request": "feed_member",
  "ad:feed_member": "feed_member",
  feed_ad_request: "feed_member",
  "ad:feed_campaign": "feed_admin",
  "ad:feed_admin": "feed_admin",
  feed_ad_campaign: "feed_admin",
  "advertising:feed_banner": "feed_admin",
  "ad:feed_event": "feed_event",
  "ad:popup_campaign": "popup_admin",
  "ad:popup_admin": "popup_admin",
  platform_popup_campaign: "popup_admin",
  "advertising:platform_popup_campaign": "popup_admin",
  "ad:popup_owner": "popup_owner",
  "ad:popup_owner_request": "popup_owner",
  platform_popup_owner_request: "popup_owner",
  "advertising:platform_popup_request": "popup_owner",
  "ad:ptr": "ptr",
  "ad:delivery_banner": "delivery_banner",
  delivery_ad_banner: "delivery_banner",
  "advertising:delivery_banner": "delivery_banner",
  "ad:delivery_sponsored": "delivery_sponsored",
  delivery_ad_store_sponsored: "delivery_sponsored",
  "advertising:delivery_sponsored": "delivery_sponsored",
  "ad:event_distribution": "event_hero",
  "ad:event_hero": "event_hero",
  "ad:my_banner": "my_banner",
  admin_banner: "my_banner",
  "ad:intro": "intro",
  launch_intro_creative: "intro",
  launch_intro: "intro",
  "ad:home_banner": "home_banner",
};

export function adHistoryKindOfTarget(targetType: string | null | undefined): AdsConsoleKind | null {
  return AD_HISTORY_TARGET_KIND[String(targetType ?? "")] ?? null;
}

/** 종류 거름 → 감사 기록 이름 목록 (전체 = null — 서버가 광고 기록 이름 전부를 쓴다) */
export function adHistoryTargetTypesOfGroup(group: AdsConsoleKindGroup | null, all: readonly string[]): string[] {
  if (!group) return [...all];
  return all.filter((tt) => {
    const k = adHistoryKindOfTarget(tt);
    return k != null && ADS_CONSOLE_KIND_GROUP[k] === group;
  });
}

/** 「한 일」 묶음 (거름 칩 · 표 칸) */
export type AdHistoryDid = "create" | "update" | "approve" | "reject" | "pause" | "end" | "delete" | "undelete" | "other";
export const AD_HISTORY_DID_FILTERS: readonly Exclude<AdHistoryDid, "other">[] = [
  "create",
  "update",
  "approve",
  "reject",
  "pause",
  "end",
  "delete",
  "undelete",
] as const;

export function isAdHistoryDidFilter(v: unknown): v is Exclude<AdHistoryDid, "other"> {
  return typeof v === "string" && (AD_HISTORY_DID_FILTERS as readonly string[]).includes(v);
}

/** 처리 이름(광고 상세 이력과 같은 규칙) → 한 일 묶음 */
export function adHistoryDidOfVerb(verb: AdsConsoleHistoryVerb): AdHistoryDid {
  switch (verb) {
    case "create":
    case "submit":
    case "copy":
    case "publish":
    case "start":
      return "create";
    case "update":
    case "status_change":
    case "extend":
      return "update";
    case "approve":
    case "request_changes":
    case "review":
      return "approve";
    case "reject":
      return "reject";
    case "pause":
    case "resume":
      return "pause";
    case "end":
    case "sanction_end":
    case "cancel":
      return "end";
    case "delete":
      return "delete";
    case "undelete":
      return "undelete";
    default:
      return "other";
  }
}

export function adHistoryDidOfAction(action: string | null | undefined): AdHistoryDid {
  return adHistoryDidOfVerb(adsConsoleHistoryVerb(action));
}

/**
 * 한 일 거름 → 감사 기록 `action` 거름 (PostgREST `or` 문자열 + 빼는 패턴).
 * `adsConsoleHistoryVerb` 와 같은 낱말로 거른다 — 서버에서 걸러야 쪽·건수가 맞는다.
 */
export function adHistoryActionFilter(did: Exclude<AdHistoryDid, "other">): { or: string; notIlike: string[] } {
  const p = (...xs: string[]) => xs.map((x) => `action.ilike.*${x}*`).join(",");
  switch (did) {
    case "create":
      return { or: `${p("create", "submit", "copy", "publish", "activate")},action.ilike.*.start,action.eq.start`, notIlike: ["%review%"] };
    case "update":
      return { or: p("update", "change", "replace", "reorder", "upload", "extend", "transition"), notIlike: ["%request_change%"] };
    case "approve":
      return { or: p("approve", "review", "revision_required", "request_change"), notIlike: [] };
    case "reject":
      return { or: p("reject"), notIlike: [] };
    case "pause":
      return { or: p("pause", "resume"), notIlike: [] };
    case "end":
      return { or: `${p("terminate", "force_end", "sanction", "cancel", "end_")},action.ilike.*.end,action.eq.end`, notIlike: ["%extend%", "%pending%"] };
    case "delete":
      return { or: p("delete"), notIlike: ["%undelete%"] };
    case "undelete":
      return { or: p("undelete", "restore"), notIlike: [] };
  }
}

/** 수정 전→후 — 알아보기 쉬운 칸만 이름을 붙이고, 나머지는 「그 밖 n칸」으로 센다 */
const FIELD_LABEL: Readonly<Record<string, AdHistoryField>> = {
  title: "name",
  name: "name",
  title_ko: "name",
  start_at: "start",
  starts_at: "start",
  start_date: "start",
  end_at: "end",
  ends_at: "end",
  end_date: "end",
  image_url: "image",
  image_path: "image",
  creative_url: "image",
  status: "status",
  priority: "order",
  sort_order: "order",
  display_order: "order",
  link_url: "link",
  destination: "link",
  destination_url: "link",
  target_url: "link",
};
export type AdHistoryField = "name" | "start" | "end" | "image" | "status" | "order" | "link";

/** 비교에서 빼는 칸 (시각 기록·사유·식별 값) */
const NOISE = new Set(["updated_at", "created_at", "reason", "id", "actor_id", "admin_id", "revision", "version"]);

export type AdHistoryChange = { field: AdHistoryField; before: string | null; after: string | null };

function scalar(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v.length > 60 ? `${v.slice(0, 57)}…` : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null;
}

export function adHistoryChanges(
  before: unknown,
  after: unknown
): { changes: AdHistoryChange[]; otherCount: number } {
  const b = before && typeof before === "object" && !Array.isArray(before) ? (before as Record<string, unknown>) : null;
  const a = after && typeof after === "object" && !Array.isArray(after) ? (after as Record<string, unknown>) : null;
  if (!b || !a) return { changes: [], otherCount: 0 };
  const changes: AdHistoryChange[] = [];
  let otherCount = 0;
  const seen = new Set<AdHistoryField>();
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (NOISE.has(key)) continue;
    const bv = b[key];
    const av = a[key];
    if (JSON.stringify(bv) === JSON.stringify(av)) continue;
    const field = FIELD_LABEL[key];
    if (field && !seen.has(field)) {
      seen.add(field);
      changes.push({ field, before: scalar(bv), after: scalar(av) });
    } else {
      otherCount += 1;
    }
  }
  return { changes, otherCount };
}

/** 사유 — 감사 기록 after_json.reason (없으면 before_json.reason) */
export function adHistoryReason(before: unknown, after: unknown): string | null {
  for (const j of [after, before]) {
    if (j && typeof j === "object" && !Array.isArray(j)) {
      const r = (j as Record<string, unknown>).reason;
      if (typeof r === "string" && r.trim()) return r.trim();
    }
  }
  return null;
}

/** 표 한 행 (API 응답 · 화면) */
export type AdHistoryRow = {
  id: string;
  at: string;
  actorId: string | null;
  /** 관리자 닉네임 — 없으면 null → 화면 「확인 못 함」 */
  actorName: string | null;
  kind: AdsConsoleKind | null;
  /** 광고 상세 id (원장 행을 찾았을 때) */
  adId: string | null;
  /** 광고 이름 (원장 행 제목) — 못 찾으면 null */
  adName: string | null;
  action: string;
  did: AdHistoryDid;
  verb: AdsConsoleHistoryVerb;
  changes: AdHistoryChange[];
  otherChangeCount: number;
  reason: string | null;
};

/** 깊은 쪽 막기 (한 번에 세는 감사 기록 창) */
export const AD_HISTORY_MAX_WINDOW = 2000;
export const AD_HISTORY_PAGE_SIZES = [20, 50, 100] as const;
