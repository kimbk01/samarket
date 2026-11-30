/**
 * 광고 제한 (회원·매장 단위 광고 구매·신청 막기) — 서버 전용 · service_role 클라이언트만.
 * 설계 plan.html v3 §7 「광고 제한」 · impl-spec §6 · 표 public.ad_advertiser_restrictions (마이그레이션 20271201120000).
 *
 * - 판정은 DB 함수 `ad_advertiser_is_restricted` 하나 (해제 없음 · 시작 지남 · 끝 전/영구).
 * - 판정 실패(함수 없음 = DB 적용 전·롤백 중, 네트워크 오류)는 **제한 없음으로 통과**하고 로그만 남긴다 —
 *   운영 DB 적용 전에 웹이 먼저 나가도 모든 광고 구매가 막히지 않게 한다.
 * - 등록·해제는 감사 1행(appendAuditLog `ad_restriction.create|lift`).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { escapeAdminIlike } from "@/lib/admin/pagination/parse-admin-list-page";
import {
  adRestrictionEndsAt,
  adRestrictionState,
  isAdRestrictionDuration,
  isAdRestrictionSubjectType,
  isAdSanctionReasonCode,
  type AdRestrictionDuration,
  type AdRestrictionListRow,
  type AdRestrictionSubjectType,
  type AdSanctionReasonCode,
} from "@/lib/ads/sanctions/sanction-contract";

export const AD_ADVERTISER_IS_RESTRICTED_RPC = "ad_advertiser_is_restricted" as const;
/** 여러 대상 한 번에 (20271201130000) — 없으면(DB 적용 전) 대상마다 위 함수로 되돌아간다 */
export const AD_ADVERTISER_ANY_RESTRICTED_RPC = "ad_advertiser_any_restricted" as const;
export const AD_ADVERTISER_RESTRICTIONS_TABLE = "ad_advertiser_restrictions" as const;

export type AdRestrictionSubject = { type: AdRestrictionSubjectType; id: string | null | undefined };

/** 한 대상이 지금 광고 제한 중인가 (실패 = false · 로그) */
export async function isAdvertiserRestricted(
  sb: SupabaseClient,
  subjectType: AdRestrictionSubjectType,
  subjectId: string | null | undefined
): Promise<boolean> {
  const id = String(subjectId ?? "").trim();
  if (!id || !isAdRestrictionSubjectType(subjectType)) return false;
  try {
    const { data, error } = await sb.rpc(AD_ADVERTISER_IS_RESTRICTED_RPC, {
      p_subject_type: subjectType,
      p_subject_id: id,
    });
    if (error) {
      console.error("[ad-restriction] check failed (treated as not restricted)", subjectType, error.code ?? error.message);
      return false;
    }
    return data === true;
  } catch (e) {
    console.error("[ad-restriction] check threw (treated as not restricted)", subjectType, e instanceof Error ? e.message : e);
    return false;
  }
}

/** 여러 대상 중 하나라도 제한 중인가 (사장님 = 회원 본인 + 매장) */
export async function isAnyAdvertiserRestricted(
  sb: SupabaseClient,
  subjects: readonly AdRestrictionSubject[]
): Promise<boolean> {
  const list = subjects.filter((s) => String(s.id ?? "").trim() && isAdRestrictionSubjectType(s.type));
  if (list.length === 0) return false;
  if (list.length === 1) return isAdvertiserRestricted(sb, list[0]!.type, list[0]!.id);
  // 사장님 = 회원 + 매장 → DB 한 번에 (uuid 아닌 id 는 제한 표에 있을 수 없다)
  const pairs = list
    .map((s) => ({ type: s.type, id: String(s.id ?? "").trim() }))
    .filter((s) => UUID_RE.test(s.id));
  if (pairs.length === 0) return false;
  try {
    const { data, error } = await sb.rpc(AD_ADVERTISER_ANY_RESTRICTED_RPC, {
      p_subject_types: pairs.map((s) => s.type),
      p_subject_ids: pairs.map((s) => s.id),
    });
    if (!error && typeof data === "boolean") return data;
    if (error && !(error.code === "PGRST202" || error.code === "42883")) {
      console.error("[ad-restriction] batch check failed (per-subject fallback)", error.code ?? error.message);
    }
  } catch (e) {
    console.error("[ad-restriction] batch check threw (per-subject fallback)", e instanceof Error ? e.message : e);
  }
  const results = await Promise.all(pairs.map((s) => isAdvertiserRestricted(sb, s.type, s.id)));
  return results.some(Boolean);
}

export type RestrictAdvertiserInput = {
  subjectType: unknown;
  subjectId: unknown;
  duration: unknown;
  reasonCode: unknown;
  memo?: unknown;
  adminId: string;
  ip?: string | null;
  userAgent?: string | null;
  now?: Date;
};

export type RestrictionWriteResult =
  | { ok: true; id: string }
  | { ok: false; error: string; httpStatus: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanMemo(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  return s ? s.slice(0, 1000) : null;
}

async function subjectExists(sb: SupabaseClient, type: AdRestrictionSubjectType, id: string): Promise<boolean> {
  const table = type === "member" ? "profiles" : "stores";
  const { data, error } = await sb.from(table).select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean((data as { id?: string } | null)?.id);
}

/** 광고 제한 등록 — 같은 대상에 진행 중 제한이 있으면 409 already_restricted */
export async function restrictAdvertiser(
  sb: SupabaseClient,
  input: RestrictAdvertiserInput
): Promise<RestrictionWriteResult> {
  if (!isAdRestrictionSubjectType(input.subjectType)) return { ok: false, error: "invalid_subject_type", httpStatus: 400 };
  const subjectId = String(input.subjectId ?? "").trim();
  if (!UUID_RE.test(subjectId)) return { ok: false, error: "subject_required", httpStatus: 400 };
  if (!isAdRestrictionDuration(input.duration)) return { ok: false, error: "invalid_duration", httpStatus: 400 };
  if (!isAdSanctionReasonCode(input.reasonCode)) return { ok: false, error: "invalid_reason_code", httpStatus: 400 };
  const subjectType: AdRestrictionSubjectType = input.subjectType;
  const duration: AdRestrictionDuration = input.duration;
  const reasonCode: AdSanctionReasonCode = input.reasonCode;
  const memo = cleanMemo(input.memo);

  try {
    if (!(await subjectExists(sb, subjectType, subjectId))) {
      return { ok: false, error: "subject_not_found", httpStatus: 404 };
    }
  } catch (e) {
    console.error("[ad-restriction] subject lookup", e instanceof Error ? e.message : e);
    return { ok: false, error: "save_failed", httpStatus: 500 };
  }

  if (await isAdvertiserRestricted(sb, subjectType, subjectId)) {
    return { ok: false, error: "already_restricted", httpStatus: 409 };
  }

  const now = input.now ?? new Date();
  const row = {
    subject_type: subjectType,
    subject_id: subjectId,
    starts_at: now.toISOString(),
    ends_at: adRestrictionEndsAt(duration, now),
    reason_code: reasonCode,
    memo,
    created_by: input.adminId,
  };
  const { data, error } = await sb.from(AD_ADVERTISER_RESTRICTIONS_TABLE).insert(row).select("id").single();
  if (error || !(data as { id?: string } | null)?.id) {
    console.error("[ad-restriction] insert", error?.message);
    return { ok: false, error: "save_failed", httpStatus: 500 };
  }
  const id = String((data as { id: string }).id);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminId,
    target_type: `ad_restriction:${subjectType}`,
    target_id: subjectId,
    action: "ad_restriction.create",
    before_json: null,
    after_json: { restriction_id: id, duration, ...row },
    ip: input.ip ?? null,
    user_agent: input.userAgent ?? null,
  });
  return { ok: true, id };
}

/** 광고 제한 해제 — 이미 해제된 행이면 409 already_lifted */
export async function liftRestriction(
  sb: SupabaseClient,
  input: { id: unknown; adminId: string; ip?: string | null; userAgent?: string | null; now?: Date }
): Promise<RestrictionWriteResult> {
  const id = String(input.id ?? "").trim();
  if (!UUID_RE.test(id)) return { ok: false, error: "not_found", httpStatus: 404 };
  const { data: before, error: readErr } = await sb
    .from(AD_ADVERTISER_RESTRICTIONS_TABLE)
    .select("id, subject_type, subject_id, starts_at, ends_at, reason_code, lifted_at")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    console.error("[ad-restriction] lift read", readErr.message);
    return { ok: false, error: "save_failed", httpStatus: 500 };
  }
  if (!before) return { ok: false, error: "not_found", httpStatus: 404 };
  const b = before as { subject_type: string; subject_id: string; lifted_at: string | null };
  if (b.lifted_at) return { ok: false, error: "already_lifted", httpStatus: 409 };

  const liftedAt = (input.now ?? new Date()).toISOString();
  const { data: updated, error } = await sb
    .from(AD_ADVERTISER_RESTRICTIONS_TABLE)
    .update({ lifted_at: liftedAt, lifted_by: input.adminId })
    .eq("id", id)
    .is("lifted_at", null)
    .select("id");
  if (error) {
    console.error("[ad-restriction] lift", error.message);
    return { ok: false, error: "save_failed", httpStatus: 500 };
  }
  if (!updated || (updated as unknown[]).length === 0) return { ok: false, error: "already_lifted", httpStatus: 409 };
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminId,
    target_type: `ad_restriction:${b.subject_type}`,
    target_id: b.subject_id,
    action: "ad_restriction.lift",
    before_json: before as Record<string, unknown>,
    after_json: { restriction_id: id, lifted_at: liftedAt, lifted_by: input.adminId },
    ip: input.ip ?? null,
    user_agent: input.userAgent ?? null,
  });
  return { ok: true, id };
}

type RestrictionDbRow = {
  id: string;
  subject_type: string;
  subject_id: string;
  starts_at: string;
  ends_at: string | null;
  reason_code: string;
  memo: string | null;
  created_by: string | null;
  created_at: string;
  lifted_at: string | null;
  lifted_by: string | null;
};

async function loadNames(
  sb: SupabaseClient,
  memberIds: string[],
  storeIds: string[]
): Promise<{ members: Map<string, string>; stores: Map<string, string> }> {
  const members = new Map<string, string>();
  const stores = new Map<string, string>();
  const [p, s] = await Promise.all([
    memberIds.length
      ? sb.from("profiles").select("id, nickname").in("id", [...new Set(memberIds)])
      : Promise.resolve({ data: [] as unknown[] }),
    storeIds.length
      ? sb.from("stores").select("id, store_name").in("id", [...new Set(storeIds)])
      : Promise.resolve({ data: [] as unknown[] }),
  ]);
  for (const r of (p.data ?? []) as { id: string; nickname?: string | null }[]) {
    if (r.nickname) members.set(r.id, r.nickname);
  }
  for (const r of (s.data ?? []) as { id: string; store_name?: string | null }[]) {
    if (r.store_name) stores.set(r.id, r.store_name);
  }
  return { members, stores };
}

/** 광고 제한 목록 — active = 지금 제한 중만 · all = 해제·기간 끝남 포함 */
export async function listRestrictions(
  sb: SupabaseClient,
  input: { scope: "active" | "all"; limit?: number; offset?: number; now?: Date }
): Promise<{ ok: true; rows: AdRestrictionListRow[]; total: number } | { ok: false; error: string }> {
  const limit = Math.min(200, Math.max(1, Math.floor(input.limit ?? 50)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const now = input.now ?? new Date();
  let q = sb
    .from(AD_ADVERTISER_RESTRICTIONS_TABLE)
    .select(
      "id, subject_type, subject_id, starts_at, ends_at, reason_code, memo, created_by, created_at, lifted_at, lifted_by",
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (input.scope === "active") {
    q = q.is("lifted_at", null).or(`ends_at.is.null,ends_at.gt.${now.toISOString()}`);
  }
  const { data, error, count } = await q;
  if (error) {
    console.error("[ad-restriction] list", error.message);
    return { ok: false, error: "load_failed" };
  }
  const rows = (data ?? []) as RestrictionDbRow[];
  const names = await loadNames(
    sb,
    [
      ...rows.filter((r) => r.subject_type === "member").map((r) => r.subject_id),
      ...rows.map((r) => r.created_by).filter((v): v is string => Boolean(v)),
    ],
    rows.filter((r) => r.subject_type === "store").map((r) => r.subject_id)
  );
  return {
    ok: true,
    total: count ?? rows.length,
    rows: rows
      .filter((r) => isAdRestrictionSubjectType(r.subject_type) && isAdSanctionReasonCode(r.reason_code))
      .map((r) => ({
        id: r.id,
        subjectType: r.subject_type as AdRestrictionSubjectType,
        subjectId: r.subject_id,
        subjectName:
          (r.subject_type === "member" ? names.members.get(r.subject_id) : names.stores.get(r.subject_id)) ?? null,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        reasonCode: r.reason_code as AdSanctionReasonCode,
        memo: r.memo,
        createdBy: r.created_by,
        createdByName: r.created_by ? names.members.get(r.created_by) ?? null : null,
        createdAt: r.created_at,
        liftedAt: r.lifted_at,
        liftedBy: r.lifted_by,
        state: adRestrictionState(r, now),
      })),
  };
}

/** 제한 등록 창의 대상 조회 (회원 닉네임 · 매장 이름 · 2자 이상 · 최대 20) */
export async function lookupRestrictionSubjects(
  sb: SupabaseClient,
  input: { type: AdRestrictionSubjectType; q: string }
): Promise<{ ok: true; items: { id: string; name: string }[] } | { ok: false; error: string }> {
  const term = input.q.trim().slice(0, 60);
  if (term.length < 2) return { ok: true, items: [] };
  const like = `%${escapeAdminIlike(term)}%`;
  if (input.type === "member") {
    const { data, error } = await sb.from("profiles").select("id, nickname").ilike("nickname", like).limit(20);
    if (error) return { ok: false, error: "load_failed" };
    return {
      ok: true,
      items: ((data ?? []) as { id: string; nickname?: string | null }[]).map((r) => ({
        id: r.id,
        name: r.nickname ?? r.id,
      })),
    };
  }
  const { data, error } = await sb.from("stores").select("id, store_name").ilike("store_name", like).limit(20);
  if (error) return { ok: false, error: "load_failed" };
  return {
    ok: true,
    items: ((data ?? []) as { id: string; store_name?: string | null }[]).map((r) => ({
      id: r.id,
      name: r.store_name ?? r.id,
    })),
  };
}
