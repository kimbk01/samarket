/**
 * Admin Event editor — save-time validation shared by the editor (client) and
 * `POST/PATCH /api/admin/platform-events` (server). Pure module.
 *
 * Every CTA (primary + section CTAs) must resolve through the popup CTA validator AND the
 * Scope B destination contract (`parseDestinationHref`), so what the admin saves is exactly
 * what `openDestination` will open.
 */
import { parseDestinationHref } from "@/lib/destination/destination-contract";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import { normalizePlatformEventSections } from "@/lib/platform-events/sections";
import { PLATFORM_EVENT_CATEGORY_MAX } from "@/lib/platform-events/types";
import { PLATFORM_EVENT_ERROR_KEYS } from "@/lib/platform-events/admin-error-keys";
import type { MessageKey } from "@/lib/i18n/messages";

export const PLATFORM_EVENT_SORT_ORDER_MIN = -100000;
export const PLATFORM_EVENT_SORT_ORDER_MAX = 100000;

export type PlatformEventCtaCheck =
  | { ok: true; href: string }
  | { ok: false; error: string };

export function validatePlatformEventCtaDestination(input: {
  ctaType?: string | null;
  ctaTarget?: string | null;
  externalUrl?: string | null;
}): PlatformEventCtaCheck {
  const ctaType = String(input.ctaType ?? "").trim();
  if (!ctaType) return { ok: false, error: "cta_missing" };
  if (ctaType === "event_detail") return { ok: false, error: "event_detail_loop_forbidden" };
  const v = validatePlatformPopupCta({
    ctaType,
    ctaTarget: input.ctaTarget ?? "",
    externalUrl: input.externalUrl ?? null,
  });
  if (!v.ok) return { ok: false, error: v.error };
  const dest = parseDestinationHref(v.value.href);
  if (!dest.ok) return { ok: false, error: dest.error };
  return { ok: true, href: v.value.href };
}

/** First invalid CTA section (sections are normalized first, same as the writer). */
export function validatePlatformEventSectionCtas(
  rawSections: unknown
): { ok: true } | { ok: false; error: string; index: number } {
  const sections = normalizePlatformEventSections(rawSections);
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.type !== "cta") continue;
    const v = validatePlatformEventCtaDestination({
      ctaType: s.ctaType,
      ctaTarget: s.ctaTarget,
      externalUrl: s.externalUrl,
    });
    if (!v.ok) return { ok: false, error: `section_cta_${v.error}`, index: i };
  }
  return { ok: true };
}

export type PlatformEventBoardFieldPatch = {
  thumbnail_url?: string | null;
  sort_order?: number;
  is_pinned?: boolean;
  category?: string | null;
};

function has(body: Record<string, unknown>, camel: string, snake: string): boolean {
  return body[camel] !== undefined || body[snake] !== undefined;
}

function pick(body: Record<string, unknown>, camel: string, snake: string): unknown {
  return body[camel] !== undefined ? body[camel] : body[snake];
}

/** Board columns from an admin body (camelCase or snake_case). Only provided keys are returned. */
export function parsePlatformEventBoardFields(
  body: Record<string, unknown>
): { ok: true; patch: PlatformEventBoardFieldPatch } | { ok: false; error: string } {
  const patch: PlatformEventBoardFieldPatch = {};
  if (has(body, "thumbnailUrl", "thumbnail_url")) {
    const url = String(pick(body, "thumbnailUrl", "thumbnail_url") ?? "").trim();
    if (url && !/^https:\/\//i.test(url)) return { ok: false, error: "thumbnail_url_invalid" };
    patch.thumbnail_url = url || null;
  }
  if (has(body, "sortOrder", "sort_order")) {
    const raw = pick(body, "sortOrder", "sort_order");
    const n = raw === null || raw === "" ? 0 : Number(raw);
    if (
      !Number.isInteger(n) ||
      n < PLATFORM_EVENT_SORT_ORDER_MIN ||
      n > PLATFORM_EVENT_SORT_ORDER_MAX
    ) {
      return { ok: false, error: "sort_order_invalid" };
    }
    patch.sort_order = n;
  }
  if (has(body, "isPinned", "is_pinned")) {
    const raw = pick(body, "isPinned", "is_pinned");
    if (typeof raw !== "boolean") return { ok: false, error: "is_pinned_invalid" };
    patch.is_pinned = raw;
  }
  if (has(body, "category", "category")) {
    const c = String(body.category ?? "").trim();
    if (c.length > PLATFORM_EVENT_CATEGORY_MAX) return { ok: false, error: "category_too_long" };
    patch.category = c || null;
  }
  return { ok: true, patch };
}

/** starts_at must be before ends_at (DB CHECK) — reject early with a readable error. */
export function validatePlatformEventSchedule(
  startsAt: unknown,
  endsAt: unknown
): { ok: true } | { ok: false; error: string } {
  const a = startsAt ? Date.parse(String(startsAt)) : NaN;
  const b = endsAt ? Date.parse(String(endsAt)) : NaN;
  if (startsAt && !Number.isFinite(a)) return { ok: false, error: "starts_at_invalid" };
  if (endsAt && !Number.isFinite(b)) return { ok: false, error: "ends_at_invalid" };
  if (Number.isFinite(a) && Number.isFinite(b) && a >= b) {
    return { ok: false, error: "schedule_range_invalid" };
  }
  return { ok: true };
}

/** Lifecycle actions that require a confirm dialog in the editor. */
export const PLATFORM_EVENT_LIFECYCLE_ACTIONS = ["publish", "unpublish", "archive"] as const;
export type PlatformEventLifecycleAction = (typeof PLATFORM_EVENT_LIFECYCLE_ACTIONS)[number];

/**
 * DB patch for a lifecycle action. Archive also unpublishes so every existing status-only gate
 * (popup, banner, push source) stops distributing it even before `archived_at` exists.
 */
export function platformEventLifecyclePatch(
  action: PlatformEventLifecycleAction,
  nowIso: string
): Record<string, unknown> {
  if (action === "publish") return { status: "published", published_at: nowIso, archived_at: null };
  if (action === "unpublish") return { status: "unpublished" };
  return { status: "unpublished", archived_at: nowIso };
}

export function isPlatformEventLifecycleAction(v: unknown): v is PlatformEventLifecycleAction {
  return (PLATFORM_EVENT_LIFECYCLE_ACTIONS as readonly string[]).includes(String(v));
}

type PlatformEventErrorTranslate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * Operator-facing message for an editor/API error code — 문구는 카탈로그 키(ko·en)로만.
 * 코드 → 키 표는 `lib/admin/ui/admin-error-message.ts` 한 곳 (재감사 v2 §6-13 · 감사 I3: 영어 모드에서 코드 원문이 보였음).
 */
export function platformEventAdminErrorMessage(code: string, t: PlatformEventErrorTranslate): string {
  const isSection = code.startsWith("section_cta_");
  const base = isSection ? code.slice("section_cta_".length) : code;
  const key: MessageKey = Object.prototype.hasOwnProperty.call(PLATFORM_EVENT_ERROR_KEYS, base)
    ? PLATFORM_EVENT_ERROR_KEYS[base as keyof typeof PLATFORM_EVENT_ERROR_KEYS]
    : "admin_platform_event_err_check_input";
  const msg = t(key, { max: PLATFORM_EVENT_CATEGORY_MAX });
  return isSection ? t("admin_err_section_cta_prefix", { message: msg }) : msg;
}
