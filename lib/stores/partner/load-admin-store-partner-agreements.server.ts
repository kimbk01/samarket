import "server-only";
import { loadLaunchFreeReliefCoverage } from "@/lib/stores/fee-relief/fee-relief.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { normalizeFreeUntil } from "@/lib/delivery/launch/delivery-launch-contract";
import {
  normalizeStorePartnerAgreementRow,
  STORE_LAUNCH_FREE_POLICY_MEMO,
  STORE_PARTNER_AGREEMENT_SELECT,
  type StorePartnerAgreementRow,
} from "@/lib/stores/partner/store-partner-agreement-contract";
import {
  adminPartnerAgreementRowMatches,
  buildAdminPartnerAgreementRow,
  PARTNER_APPROVED_STATUSES,
  PARTNER_PENDING_STATUSES,
  type AdminPartnerAgreementFilter,
  type AdminPartnerAgreementListRow,
} from "@/lib/stores/partner/admin-store-partner-agreements-model";
import { loadCurrentStorePartnerTerms } from "@/lib/stores/partner/store-partner-agreement.server";

/**
 * 어드민 「입점 계약」 목록 — 실매장(store_kind='real')만, 최근 신청 순 · 쪽 나눔 (조회 전용).
 * E-10 (DIPICK 최종 감사): 예전에는 최신 500개를 자른 뒤 화면에서 상태를 걸러 500개 밖 매장이 사라졌다.
 *   - 승인 대기·승인·전체 = 상태 거름을 SQL 에서 먼저 → 그 결과를 쪽으로 자름(전체 건수 count)
 *   - 재동의 필요 = 승인 매장 번호 전부(가벼운 조회) − 현재 버전 동의 매장 → 쪽으로 자름
 *   - 붙이는 조회(동의·무료 종료일·정책·이름·감면 범위)가 실패하면 「없음」 이 아니라 오류
 */

type AnySb = SupabaseClient<any>;

export const ADMIN_PARTNER_PAGE_SIZES = [20, 50, 100] as const;
export const ADMIN_PARTNER_DEFAULT_PAGE_SIZE = 50;
const ID_SCAN_STEP = 1000;
const ID_SCAN_MAX_PAGES = 50;
const STORE_COLS =
  "id, store_name, owner_user_id, approval_status, created_at, store_categories ( name, name_en ), store_topics ( name, name_en )";

export function parseAdminPartnerPaging(sp: { get(name: string): string | null }): { page: number; size: number } {
  const pageNum = Math.floor(Number(sp.get("page")));
  const sizeNum = Math.floor(Number(sp.get("size")));
  return {
    page: Number.isFinite(pageNum) && pageNum >= 1 ? Math.min(pageNum, 10_000) : 1,
    size: (ADMIN_PARTNER_PAGE_SIZES as readonly number[]).includes(sizeNum) ? sizeNum : ADMIN_PARTNER_DEFAULT_PAGE_SIZE,
  };
}

/** 재동의 필요 — 승인 실매장 번호(최신순) 중 현재 버전에 동의하지 않은 것. 실패·상한 초과 = null. */
async function loadReconsentStoreIds(sb: AnySb, currentVersion: string): Promise<string[] | null> {
  const agreed = new Set<string>();
  for (let i = 0; i < ID_SCAN_MAX_PAGES; i += 1) {
    const from = i * ID_SCAN_STEP;
    const { data, error } = await sb
      .from("store_partner_agreements")
      .select("store_id")
      .eq("document_version", currentVersion)
      .order("id", { ascending: true })
      .range(from, from + ID_SCAN_STEP - 1);
    if (error) {
      const m = String(error.message ?? "");
      if (m.includes("store_partner_agreements") && /(does not exist|schema cache)/i.test(m)) break;
      console.error("[admin partner agreements] agreed ids", m);
      return null;
    }
    const batch = (data ?? []) as Array<{ store_id?: unknown }>;
    for (const r of batch) agreed.add(String(r.store_id ?? ""));
    if (batch.length < ID_SCAN_STEP) break;
    if (i === ID_SCAN_MAX_PAGES - 1) return null;
  }
  const out: string[] = [];
  for (let i = 0; i < ID_SCAN_MAX_PAGES; i += 1) {
    const from = i * ID_SCAN_STEP;
    const { data, error } = await sb
      .from("stores")
      .select("id")
      .eq("store_kind", "real")
      .in("approval_status", [...PARTNER_APPROVED_STATUSES])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + ID_SCAN_STEP - 1);
    if (error) {
      console.error("[admin partner agreements] approved ids", error.message);
      return null;
    }
    const batch = (data ?? []) as Array<{ id?: unknown }>;
    for (const r of batch) {
      const id = String(r.id ?? "");
      if (id && !agreed.has(id)) out.push(id);
    }
    if (batch.length < ID_SCAN_STEP) return out;
  }
  return null;
}

type TaxRel = { name?: string | null; name_en?: string | null } | { name?: string | null; name_en?: string | null }[] | null;

function relName(v: TaxRel, en: boolean): string {
  const r = Array.isArray(v) ? v[0] : v;
  if (!r) return "";
  const ko = String(r.name ?? "").trim();
  const e = String(r.name_en ?? "").trim();
  return en ? e || ko : ko;
}

export async function loadAdminStorePartnerAgreementList(
  sb: AnySb,
  input: { filter: AdminPartnerAgreementFilter; en: boolean; page: number; size: number }
): Promise<
  | {
      ok: true;
      rows: AdminPartnerAgreementListRow[];
      currentVersion: string | null;
      total: number;
      page: number;
      size: number;
    }
  | { ok: false; error: string }
> {
  const terms = await loadCurrentStorePartnerTerms(sb, "ko");
  if (!terms.ok) return { ok: false, error: terms.error };
  const currentVersion = terms.terms?.version ?? null;

  const from = (input.page - 1) * input.size;
  const to = from + input.size - 1;
  let stores: Record<string, unknown>[] = [];
  let total = 0;
  if (input.filter === "reconsent") {
    // 게시본이 없으면 모두 동의한 것으로 본다 (storeHasAgreedToVersion 과 같음)
    if (currentVersion) {
      const ids = await loadReconsentStoreIds(sb, currentVersion);
      if (!ids) return { ok: false, error: "stores_load_failed" };
      total = ids.length;
      const pageIds = ids.slice(from, to + 1);
      if (pageIds.length > 0) {
        const { data, error } = await sb.from("stores").select(STORE_COLS).in("id", pageIds);
        if (error) return { ok: false, error: "stores_load_failed" };
        const byId = new Map(((data ?? []) as Record<string, unknown>[]).map((r) => [String(r.id ?? ""), r]));
        stores = pageIds.map((id) => byId.get(id)).filter((r): r is Record<string, unknown> => Boolean(r));
      }
    }
  } else {
    let q = sb.from("stores").select(STORE_COLS, { count: "exact" }).eq("store_kind", "real");
    if (input.filter === "pending") q = q.in("approval_status", [...PARTNER_PENDING_STATUSES]);
    if (input.filter === "approved") q = q.in("approval_status", [...PARTNER_APPROVED_STATUSES]);
    const { data, error, count } = await q
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (error) return { ok: false, error: "stores_load_failed" };
    stores = (data ?? []) as Record<string, unknown>[];
    total = typeof count === "number" ? count : stores.length;
  }
  const ids = stores.map((s) => String(s.id ?? "")).filter(Boolean);
  const ownerIds = [...new Set(stores.map((s) => String(s.owner_user_id ?? "")).filter(Boolean))];

  const [agRes, ovRes, polRes, profRes] = await Promise.all([
    ids.length
      ? sb.from("store_partner_agreements").select(STORE_PARTNER_AGREEMENT_SELECT).in("store_id", ids)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? sb.from("store_launch_free_overrides").select("store_id, free_until").in("store_id", ids)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? sb
          .from("store_fee_policies")
          .select("store_id, ends_at, created_at")
          .in("store_id", ids)
          .eq("memo", STORE_LAUNCH_FREE_POLICY_MEMO)
          .eq("is_archived", false)
      : Promise.resolve({ data: [], error: null }),
    ownerIds.length
      ? sb.from("profiles").select("id, display_name, nickname, username").in("id", ownerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (agRes.error) {
    const m = String(agRes.error.message ?? "");
    if (!(m.includes("store_partner_agreements") && /(does not exist|schema cache)/i.test(m))) {
      return { ok: false, error: "agreements_load_failed" };
    }
  }
  // E-10: 무료 종료일·정책·이름 조회 실패를 「없음」 으로 보이지 않는다
  if (ovRes.error) return { ok: false, error: "overrides_load_failed" };
  if (polRes.error) return { ok: false, error: "policies_load_failed" };
  if (profRes.error) return { ok: false, error: "owners_load_failed" };

  const agreementsByStore = new Map<string, StorePartnerAgreementRow[]>();
  for (const raw of (agRes.error ? [] : agRes.data) ?? []) {
    const row = normalizeStorePartnerAgreementRow(raw as Record<string, unknown>);
    if (!row) continue;
    const list = agreementsByStore.get(row.storeId) ?? [];
    list.push(row);
    agreementsByStore.set(row.storeId, list);
  }
  const overrideByStore = new Map<string, string>();
  for (const raw of (ovRes.error ? [] : ovRes.data) ?? []) {
    const r = raw as Record<string, unknown>;
    const fu = normalizeFreeUntil(r.free_until);
    if (fu) overrideByStore.set(String(r.store_id ?? ""), fu);
  }
  const policyByStore = new Map<string, { endsAt: string | null; createdAt: string; source: "promise" | "store" }>();
  for (const raw of (polRes.error ? [] : polRes.data) ?? []) {
    const r = raw as Record<string, unknown>;
    const sid = String(r.store_id ?? "");
    const createdAt = String(r.created_at ?? "");
    const prev = policyByStore.get(sid);
    if (!prev || prev.createdAt < createdAt) {
      policyByStore.set(sid, { endsAt: typeof r.ends_at === "string" ? r.ends_at : null, createdAt, source: "store" });
    }
  }
  // 2026-11-30 부터 오픈 기념 무료 = 감면 규칙 — 0% 정책 행이 없는 매장은 감면 규칙이 덮는 끝을 보여 준다.
  // 승인 전 매장도 승인 기준으로 넘겨 「승인하면 받을 무료」를 구한다 — 승인 여부는 모델이 구분 (P12, 2026-12-05)
  const coverage = await loadLaunchFreeReliefCoverage(
    sb as SupabaseClient,
    stores.map((st) => ({ id: String(st.id ?? ""), approved: true }))
  );
  // 실제 무료 끝 = 예전 0% 정책 행(지난 것 제외, 끝 없음 = 계속)과 감면 규칙 중 더 늦은 쪽 — 상세와 같은 규칙
  const nowMs = Date.now();
  for (const [sid, p] of [...policyByStore]) {
    if (p.endsAt && Date.parse(p.endsAt) <= nowMs) policyByStore.delete(sid);
  }
  if (!coverage.ok) return { ok: false, error: "relief_coverage_failed" };
  {
    for (const [sid, c] of coverage.byStore) {
      const prev = policyByStore.get(sid);
      if (!prev || (prev.endsAt != null && Date.parse(c.endsAt) > Date.parse(prev.endsAt))) {
        policyByStore.set(sid, { endsAt: c.endsAt, createdAt: prev?.createdAt ?? "", source: c.source });
      }
    }
  }
  const ownerLabel = new Map<string, string>();
  for (const raw of (profRes.error ? [] : profRes.data) ?? []) {
    const p = raw as Record<string, unknown>;
    const display = String(p.display_name ?? "").trim() || String(p.nickname ?? "").trim();
    ownerLabel.set(String(p.id ?? ""), labelFromDisplayAndUsername(display, String(p.username ?? "").trim()).trim());
  }

  const rows = stores
    .map((s) => {
      const id = String(s.id ?? "");
      return buildAdminPartnerAgreementRow({
        store: {
          id,
          storeName: String(s.store_name ?? "").trim(),
          ownerLabel: ownerLabel.get(String(s.owner_user_id ?? "")) ?? "",
          approvalStatus: String(s.approval_status ?? "").trim(),
          categoryName: relName(s.store_categories as TaxRel, input.en),
          topicName: relName(s.store_topics as TaxRel, input.en),
        },
        agreements: agreementsByStore.get(id) ?? [],
        overrideFreeUntil: overrideByStore.get(id) ?? null,
        launchPolicy: policyByStore.get(id) ?? null,
        currentVersion,
      });
    })
    // SQL 거름과 같은 판정으로 한 번 더 (이중 확인 — 사이에 상태가 바뀐 행은 뺀다)
    .filter((r) => adminPartnerAgreementRowMatches(r, input.filter));

  return { ok: true, rows, currentVersion, total, page: input.page, size: input.size };
}
