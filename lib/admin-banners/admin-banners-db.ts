import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminBanner, BannerChangeLog, BannerStatus, BannerPlacement } from "@/lib/types/admin-banner";
import {
  ADMIN_BANNER_PUBLISHED_AUDIT_ACTIONS,
  ADMIN_BANNER_PUBLISHED_AUDIT_OR,
  ADMIN_BANNER_PUBLISHED_CHANGE_LOG_ACTION,
  isAdminBannerHardDeletable,
} from "@/lib/admin-banners/admin-banner-remove-policy";

function mapBannerRow(row: Record<string, unknown>): AdminBanner {
  return {
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    imageUrl: String(row.image_url ?? ""),
    mobileImageUrl: String(row.mobile_image_url ?? ""),
    targetUrl: String(row.link_url ?? ""),
    // 재감사 R3 (B-6): 저장은 항상 mypage_top (운영 행 0건 · 옛 기본값 home_top 은 화면에 쓰지 않음)
    placement: "mypage_top" satisfies BannerPlacement,
    status: (String(row.status ?? "active") as BannerStatus),
    priority: Number(row.priority ?? row.sort_order ?? 0),
    startAt: row.start_at ? String(row.start_at) : "",
    endAt: row.end_at ? String(row.end_at) : "",
    clickCount: Number(row.click_count ?? 0),
    impressionCount: Number(row.impression_count ?? 0),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    createdBy: String(row.created_by ?? ""),
    adminMemo: row.admin_memo != null ? String(row.admin_memo) : undefined,
  };
}

function mapLogRow(row: Record<string, unknown>): BannerChangeLog {
  return {
    id: String(row.id ?? ""),
    bannerId: String(row.banner_id ?? ""),
    actionType: String(row.action_type ?? "update") as BannerChangeLog["actionType"],
    adminId: String(row.admin_id ?? ""),
    adminNickname: String(row.admin_nickname ?? ""),
    note: String(row.note ?? ""),
    createdAt: String(row.created_at ?? ""),
  };
}

/**
 * 광고 최종 점검 — 초안 배너의 게시 이력(id 집합). 게시 사실 = 변경 기록 `activate` 또는 관리자 감사 기록
 * (`banner.create`·`banner.update` 의 전후 상태 중 「active」). 조회가 하나라도 실패하면 null(= 모름 → 게시된 것으로 본다).
 */
export async function loadAdminBannerPublishedIds(
  sb: SupabaseClient,
  ids: readonly string[]
): Promise<Set<string> | null> {
  const targets = [...new Set(ids.filter(Boolean))];
  if (targets.length === 0) return new Set();
  const [logsRes, auditRes] = await Promise.all([
    sb
      .from("admin_banner_change_logs")
      .select("banner_id")
      .in("banner_id", targets)
      .eq("action_type", ADMIN_BANNER_PUBLISHED_CHANGE_LOG_ACTION),
    sb
      .from("audit_logs")
      .select("target_id")
      .eq("target_type", "admin_banner")
      .in("target_id", targets)
      .in("action", [...ADMIN_BANNER_PUBLISHED_AUDIT_ACTIONS])
      .or(ADMIN_BANNER_PUBLISHED_AUDIT_OR),
  ]);
  if (logsRes.error || auditRes.error) return null;
  const out = new Set<string>();
  for (const r of (logsRes.data ?? []) as Array<{ banner_id?: unknown }>) out.add(String(r.banner_id ?? ""));
  for (const r of (auditRes.data ?? []) as Array<{ target_id?: unknown }>) out.add(String(r.target_id ?? ""));
  return out;
}

/** 게시 이력 채우기 — 초안이 아닌 배너는 게시 이력 있음(초안에서 바뀐 상태), 초안만 기록을 조회한다. */
async function withPublicationFacts(sb: SupabaseClient, banners: AdminBanner[]): Promise<AdminBanner[]> {
  const draftIds = banners.filter((b) => b.status === "draft").map((b) => b.id);
  const published = draftIds.length > 0 ? await loadAdminBannerPublishedIds(sb, draftIds) : new Set<string>();
  return banners.map((b) => ({
    ...b,
    everPublished: b.status !== "draft" || published == null || published.has(b.id),
  }));
}

export async function listAdminBanners(sb: SupabaseClient): Promise<AdminBanner[]> {
  const { data, error } = await sb
    .from("my_page_banners")
    .select("*")
    .order("priority", { ascending: true })
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return withPublicationFacts(
    sb,
    (data ?? []).map((r) => mapBannerRow(r as Record<string, unknown>))
  );
}

export async function getAdminBannerById(sb: SupabaseClient, id: string): Promise<AdminBanner | null> {
  const { data, error } = await sb.from("my_page_banners").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const [banner] = await withPublicationFacts(sb, [mapBannerRow(data as Record<string, unknown>)]);
  return banner ?? null;
}

export async function insertAdminBanner(
  sb: SupabaseClient,
  input: Partial<AdminBanner> & { createdBy: string }
): Promise<AdminBanner> {
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("my_page_banners")
    .insert({
      title: input.title ?? "",
      description: input.description ?? "",
      image_url: input.imageUrl ?? "",
      mobile_image_url: input.mobileImageUrl ?? "",
      link_url: input.targetUrl ?? "",
      // MyPage CMS only — FORCE canonical placement (schema DEFAULT home_top left unchanged).
      placement: "mypage_top",
      status: input.status ?? "draft",
      priority: input.priority ?? 0,
      sort_order: input.priority ?? 0,
      is_active: input.status === "active",
      start_at: input.startAt || null,
      end_at: input.endAt || null,
      admin_memo: input.adminMemo ?? null,
      created_by: input.createdBy || null,
      created_at: now,
      updated_at: now,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return mapBannerRow(data as Record<string, unknown>);
}

export async function updateAdminBanner(
  sb: SupabaseClient,
  id: string,
  patch: Partial<AdminBanner>
): Promise<AdminBanner> {
  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.title != null) payload.title = patch.title;
  if (patch.description != null) payload.description = patch.description;
  if (patch.imageUrl != null) payload.image_url = patch.imageUrl;
  if (patch.mobileImageUrl != null) payload.mobile_image_url = patch.mobileImageUrl;
  if (patch.targetUrl != null) payload.link_url = patch.targetUrl;
  // MyPage CMS only — FORCE canonical placement on every update write.
  payload.placement = "mypage_top";
  if (patch.status != null) {
    payload.status = patch.status;
    payload.is_active = patch.status === "active";
  }
  if (patch.priority != null) {
    payload.priority = patch.priority;
    payload.sort_order = patch.priority;
  }
  if (patch.startAt != null) payload.start_at = patch.startAt || null;
  if (patch.endAt != null) payload.end_at = patch.endAt || null;
  if (patch.adminMemo != null) payload.admin_memo = patch.adminMemo;

  const { data, error } = await sb.from("my_page_banners").update(payload).eq("id", id).select("*").single();
  if (error) throw new Error(error.message);
  return mapBannerRow(data as Record<string, unknown>);
}

export async function listBannerChangeLogs(
  sb: SupabaseClient,
  bannerId?: string,
  limit = 100
): Promise<BannerChangeLog[]> {
  let q = sb.from("admin_banner_change_logs").select("*").order("created_at", { ascending: false }).limit(limit);
  if (bannerId?.trim()) q = q.eq("banner_id", bannerId.trim());
  const { data, error } = await q;
  if (error) {
    if (error.message?.includes("admin_banner_change_logs")) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map((r) => mapLogRow(r as Record<string, unknown>));
}

export async function insertBannerChangeLog(
  sb: SupabaseClient,
  input: Omit<BannerChangeLog, "id" | "createdAt">
): Promise<void> {
  const { error } = await sb.from("admin_banner_change_logs").insert({
    banner_id: input.bannerId,
    action_type: input.actionType,
    admin_id: input.adminId || null,
    admin_nickname: input.adminNickname,
    note: input.note,
  });
  if (error && !error.message?.includes("admin_banner_change_logs")) {
    throw new Error(error.message);
  }
  // 어드민 감사 9단계 SY8: 변경 기록 표가 없어 못 남긴 경우도 로그로 남긴다
  if (error) console.warn("[insertBannerChangeLog] change log not recorded", input.actionType, error.message);
}

/**
 * 마이페이지 배너 삭제 (감사 AD-01 · Owner J-4) — 다른 배너와 같은 정책.
 * - 게시한 적 없는 초안(`draft` · 게시 이력 없음 · 노출 0)만 실제 삭제한다 (광고 최종 점검: 노출 수가 아닌 게시 사실로 판정).
 * - 그 외(게시 이력 있음)는 지우지 않고 숨김(`hidden`)으로 보관해 이력을 남긴다.
 * 실제 삭제 시 변경 로그는 FK `ON DELETE CASCADE` 로 함께 지워지므로 호출부가 감사 기록을 남긴다.
 */
export type AdminBannerRemoveResult =
  | { kind: "deleted"; before: AdminBanner }
  | { kind: "archived"; before: AdminBanner; banner: AdminBanner };

export async function removeAdminBanner(
  sb: SupabaseClient,
  id: string
): Promise<AdminBannerRemoveResult | null> {
  const before = await getAdminBannerById(sb, id);
  if (!before) return null;
  if (isAdminBannerHardDeletable(before)) {
    // 동시 수정으로 그 사이 게시됐으면 지우지 않는다 (조건부 삭제).
    const { data, error } = await sb
      .from("my_page_banners")
      .delete()
      .eq("id", id)
      .eq("status", "draft")
      .eq("impression_count", 0)
      .select("id");
    if (error) throw new Error(error.message);
    if ((data ?? []).length > 0) return { kind: "deleted", before };
  }
  const banner = await updateAdminBanner(sb, id, { status: "hidden" });
  return { kind: "archived", before, banner };
}
