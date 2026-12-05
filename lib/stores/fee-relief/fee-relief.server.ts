import "server-only";
/**
 * 수수료 감면 — 서버 읽기·쓰기 (service_role 클라이언트만). 계약: ./fee-relief-contract.ts
 * 관리자·사장님 화면은 이 모듈과 원장 로더(`load-store-commission-ledger`)만 읽는다 — 금액 계산 없음.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { translate } from "@/lib/i18n/messages";
import {
  FEE_RELIEF_RPC,
  normalizeFeeReliefPreview,
  normalizeFeeReliefRef,
  normalizeFeeReliefRule,
  normalizeFeeReliefSchedule,
  normalizeFeeReliefSummary,
  type FeeReliefDraft,
  type FeeReliefLogEntry,
  type FeeReliefPreview,
  type FeeReliefRef,
  type FeeReliefRule,
  type FeeReliefSchedule,
  type FeeReliefSummary,
  type FeeReliefUpdateAction,
  feeReliefDraftToRpc,
  manilaEndDayToExclusiveIso,
  formatReliefEndInclusive,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import { activeFreeUntilOrNull } from "@/lib/stores/partner/store-partner-agreement-contract";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type FeeReliefResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isMissingRelation(message: string | undefined): boolean {
  const m = String(message ?? "");
  return /store_fee_reliefs|store_fee_relief_|does not exist|schema cache/i.test(m) && /not exist|schema cache|Could not find/i.test(m);
}

/** 규칙 목록 (최근 시작 순) + 각 규칙이 일찍 끝났는지(중지 기록) */
export async function listFeeReliefRules(
  sb: SupabaseClient,
  opts?: { activeAt?: Date | null }
): Promise<FeeReliefResult<Array<FeeReliefRule & { stoppedAt: string | null }>>> {
  let query = sb.from("store_fee_reliefs").select("*");
  // 최종 감사 0-6: 「진행 중」 거름은 DB 에서 (200개 제한 뒤 화면에서 거르면 진행 중 규칙이 빠질 수 있다).
  // 진행 중 = 취소 안 됨 · 시작 ≤ 지금 < 끝 (`feeReliefStatus` 와 같은 규칙).
  if (opts?.activeAt) {
    const nowIso = opts.activeAt.toISOString();
    query = query.is("cancelled_at", null).lte("starts_at", nowIso).gt("ends_at", nowIso);
  }
  const { data, error } = await query.order("starts_at", { ascending: false }).limit(200);
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  const rules = (data ?? []).map(normalizeFeeReliefRule).filter((r): r is FeeReliefRule => r != null);
  const ids = rules.map((r) => r.id);
  const stopped = new Map<string, string>();
  if (ids.length) {
    const { data: logs } = await sb
      .from("store_fee_relief_logs")
      .select("relief_id, created_at")
      .eq("action", "stop")
      .in("relief_id", ids);
    for (const l of (logs ?? []) as Array<{ relief_id: string; created_at: string }>) stopped.set(String(l.relief_id), String(l.created_at));
  }
  return { ok: true, value: rules.map((r) => ({ ...r, stoppedAt: stopped.get(r.id) ?? null })) };
}

/** 규칙 한 줄만 (변경 기록 없음) — 쓰기 전 감사 기록의 이전 값용 */
export async function getFeeReliefRuleRow(sb: SupabaseClient, id: string): Promise<FeeReliefResult<FeeReliefRule>> {
  const { data, error } = await sb.from("store_fee_reliefs").select("*").eq("id", id).maybeSingle();
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  const rule = normalizeFeeReliefRule(data);
  return rule ? { ok: true, value: rule } : { ok: false, error: "not_found" };
}

export async function getFeeReliefRule(
  sb: SupabaseClient,
  id: string
): Promise<FeeReliefResult<{ rule: FeeReliefRule; logs: FeeReliefLogEntry[]; stoppedAt: string | null }>> {
  const row = await getFeeReliefRuleRow(sb, id);
  if (!row.ok) return row;
  const rule = row.value;
  const { data: logs } = await sb
    .from("store_fee_relief_logs")
    .select("id, action, before_json, after_json, reason, actor, created_at")
    .eq("relief_id", id)
    .order("created_at", { ascending: true });
  const entries: FeeReliefLogEntry[] = ((logs ?? []) as Array<Record<string, unknown>>).map((l) => ({
    id: String(l.id),
    action: String(l.action) as FeeReliefLogEntry["action"],
    beforeEndsAt: (l.before_json as Record<string, unknown> | null)?.ends_at ? String((l.before_json as Record<string, unknown>).ends_at) : null,
    afterEndsAt: (l.after_json as Record<string, unknown> | null)?.ends_at ? String((l.after_json as Record<string, unknown>).ends_at) : null,
    reason: String(l.reason ?? ""),
    actorId: l.actor ? String(l.actor) : null,
    createdAt: String(l.created_at),
  }));
  const stop = entries.find((e) => e.action === "stop");
  return { ok: true, value: { rule, logs: entries, stoppedAt: stop ? stop.createdAt : null } };
}

export async function createFeeReliefRule(
  sb: SupabaseClient,
  draft: FeeReliefDraft,
  actorId: string
): Promise<FeeReliefResult<FeeReliefRule>> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.createV2, { p: feeReliefDraftToRpc(draft), p_actor: actorId });
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("save_failed", "[fee-relief.server]", error) };
  const o = (data ?? {}) as Record<string, unknown>;
  if (o.ok !== true) return { ok: false, error: String(o.error ?? "invalid_input") };
  const rule = normalizeFeeReliefRule(o.relief);
  return rule ? { ok: true, value: rule } : { ok: false, error: "invalid_input" };
}

export async function updateFeeReliefRule(
  sb: SupabaseClient,
  input: { id: string; revision: number; action: FeeReliefUpdateAction; newEndsAt: string | null; reason: string; actorId: string }
): Promise<FeeReliefResult<FeeReliefRule> & { signedPromiseEnd?: string | null }> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.update, {
    p_id: input.id,
    p_revision: input.revision,
    p_action: input.action,
    p_new_end: input.newEndsAt,
    p_reason: input.reason,
    p_actor: input.actorId,
  });
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("save_failed", "[fee-relief.server]", error) };
  const o = (data ?? {}) as Record<string, unknown>;
  if (o.ok !== true) {
    return { ok: false, error: String(o.error ?? "invalid_input"), signedPromiseEnd: o.signed_promise_end ? String(o.signed_promise_end) : null };
  }
  const rule = normalizeFeeReliefRule(o.relief);
  return rule ? { ok: true, value: rule } : { ok: false, error: "invalid_input" };
}

export async function previewFeeReliefDraft(
  sb: SupabaseClient,
  draft: FeeReliefDraft
): Promise<FeeReliefResult<FeeReliefPreview>> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.preview, { p: feeReliefDraftToRpc(draft) });
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  return { ok: true, value: normalizeFeeReliefPreview(data) };
}

/** 합계 — 기간은 부과 시각 [fromIso, toIso) (원장과 같은 `resolveStoreCommissionPeriod` 결과를 그대로 넘긴다) */
export async function loadFeeReliefSummary(
  sb: SupabaseClient,
  input: { reliefId: string | null; storeIds: readonly string[] | null; fromIso: string | null; toIso: string | null }
): Promise<FeeReliefResult<FeeReliefSummary>> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.summary, {
    p_relief_id: input.reliefId,
    p_store_ids: input.storeIds ? [...input.storeIds] : null,
    p_from: input.fromIso,
    p_to: input.toIso,
  });
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  return { ok: true, value: normalizeFeeReliefSummary(data) };
}

export async function loadFeeReliefSchedule(sb: SupabaseClient, storeId: string): Promise<FeeReliefResult<FeeReliefSchedule>> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.schedule, { p_store_id: storeId });
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  const v = normalizeFeeReliefSchedule(data);
  return v ? { ok: true, value: v } : { ok: false, error: "not_found" };
}

/** 오픈 기념 무료 약속 규칙 (없거나 끝났으면 null) — 모집 배너·신청서·인트로·서약의 「~까지 무료」 단일 출처 */
export async function loadFeeReliefLaunchPromise(sb: SupabaseClient): Promise<FeeReliefResult<FeeReliefRef | null>> {
  const { data, error } = await sb.rpc(FEE_RELIEF_RPC.launchPromise);
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  return { ok: true, value: normalizeFeeReliefRef(data) };
}

const STORE_LAUNCH_FREE_REASON_PREFIX = "launch_free_store:";

/**
 * 입점 서약·매장별 무료 종료일(오픈 기념 무료)을 감면 규칙으로 보장한다 (승인 게이트 · 「이 매장 무료 종료일」 공용).
 * - 오픈 기념 감면 규칙(전체·무료)이 그 날짜까지 이미 덮으면 아무것도 만들지 않는다 (covered_by_promise).
 * - 아니면 그 매장 전용 무료 규칙을 [지금, 종료일 다음날 00:00 PHT) 로 만들거나, 있으면 끝 시각만 옮긴다.
 * 결과 모양은 예전 `admin_upsert_store_launch_free_policy` 와 같다 (created | updated | skipped).
 */
export async function ensureStoreLaunchFreeRelief(
  sb: SupabaseClient,
  input: { storeId: string; freeUntil: string; actorId: string; now?: Date }
): Promise<{ ok: true; result: "created" | "updated" | "skipped"; raw: Record<string, unknown> } | { ok: false; error: string }> {
  const now = input.now ?? new Date();
  const target = manilaEndDayToExclusiveIso(input.freeUntil);
  if (!target) return { ok: false, error: "invalid_free_until" };
  if (Date.parse(target) <= now.getTime()) {
    return { ok: true, result: "skipped", raw: { reason: "free_until_past", free_until: input.freeUntil } };
  }
  // 오픈 기념 약속 규칙(전체 매장 무료)의 끝 — 매장 무료는 실제로 max(목표, 약속 끝)까지다.
  const promise = await loadFeeReliefLaunchPromise(sb);
  if (!promise.ok) return { ok: false, error: promise.error };
  const promiseEndMs = promise.value ? Date.parse(promise.value.endsAt) : NaN;
  // 이미 시작한 약속만 「덮는다」 — 시작 전 약속을 믿고 매장 규칙을 끝내면 그 사이 무료 공백이 생긴다 (재감사 3회차)
  const promiseStarted = promise.value != null && Date.parse(promise.value.startsAt) <= now.getTime();
  const promiseCovers = promiseStarted && Number.isFinite(promiseEndMs) && promiseEndMs >= Date.parse(target);

  // 이 매장 전용 무료 규칙
  const { data: existing, error } = await sb
    .from("store_fee_reliefs")
    .select("*")
    .eq("scope", "store")
    .eq("relief_kind", "free")
    .eq("reason", STORE_LAUNCH_FREE_REASON_PREFIX + input.storeId)
    .is("cancelled_at", null)
    .gt("ends_at", now.toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  const cur = normalizeFeeReliefRule((existing ?? [])[0]);

  if (promiseCovers) {
    // 약속 규칙이 목표 날짜까지 덮는다 → 매장 전용 규칙은 필요 없다. 남아 있으면 지금 끝내 화면·실제를 약속 끝 하나로 맞춘다.
    if (cur && Date.parse(cur.endsAt) > promiseEndMs) {
      const stop = await updateFeeReliefRule(sb, {
        id: cur.id,
        revision: cur.revision,
        action: Date.parse(cur.startsAt) > now.getTime() ? "cancel" : "stop",
        newEndsAt: null,
        reason: "covered by launch promise until " + (promise.value?.endsAt ?? ""),
        actorId: input.actorId,
      });
      if (!stop.ok) return { ok: false, error: stop.error };
      return {
        ok: true,
        result: "updated",
        raw: { reason: "covered_by_promise_store_rule_stopped", relief_id: cur.id, ends_at: promise.value?.endsAt ?? null },
      };
    }
    return { ok: true, result: "skipped", raw: { reason: "covered_by_promise", relief_id: promise.value?.id ?? null, ends_at: promise.value?.endsAt ?? null } };
  }

  if (cur) {
    if (Date.parse(cur.endsAt) === Date.parse(target)) {
      return { ok: true, result: "skipped", raw: { reason: "unchanged", relief_id: cur.id } };
    }
    const up = await updateFeeReliefRule(sb, {
      id: cur.id,
      revision: cur.revision,
      action: "change_end",
      newEndsAt: target,
      reason: "store free until " + input.freeUntil,
      actorId: input.actorId,
    });
    if (!up.ok) return { ok: false, error: up.error };
    return { ok: true, result: "updated", raw: { relief_id: cur.id, before_ends_at: cur.endsAt, ends_at: target } };
  }
  const { data, error: rpcErr } = await sb.rpc(FEE_RELIEF_RPC.create, {
    p: {
      name_ko: translate("ko", "fee_relief_launch_store_rule_name"),
      name_en: translate("en", "fee_relief_launch_store_rule_name"),
      kind: "free",
      scope: "store",
      store_ids: [input.storeId],
      starts_at: now.toISOString(),
      ends_at: target,
      reason: STORE_LAUNCH_FREE_REASON_PREFIX + input.storeId,
    },
    p_actor: input.actorId,
  });
  if (rpcErr) return { ok: false, error: dbErrorCode("save_failed", "[fee-relief.server]", rpcErr) };
  const o = (data ?? {}) as Record<string, unknown>;
  if (o.ok !== true) return { ok: false, error: String(o.error ?? "invalid_input") };
  const rule = normalizeFeeReliefRule(o.relief);
  return { ok: true, result: "created", raw: { relief_id: rule?.id ?? null, ends_at: target } };
}

/** 무료 덮개 — source promise = 오픈 기념 약속 규칙(전체 매장), store = 그 매장 전용 무료 규칙 (P1·P12) */
export type LaunchFreeCoverage = { id: string; endsAt: string; source: "promise" | "store" };

/**
 * 오픈 기념 무료가 지금 매장들을 어디까지 덮는지 (관리자 입점 계약 목록·상세의 「현재 무료」 칸).
 * 매장 전용 무료 규칙(`launch_free_store:<id>`)이 있으면 그 끝, 없으면 오픈 기념 약속 규칙의 끝(승인된 매장만).
 * 감면 기능이 운영 DB 에 없으면 빈 지도 (호출부가 예전 0% 정책 행으로 대신).
 */
export async function loadLaunchFreeReliefCoverage(
  sb: SupabaseClient,
  stores: ReadonlyArray<{ id: string; approved: boolean }>,
  now: Date = new Date()
): Promise<
  | {
      ok: true;
      byStore: Map<string, LaunchFreeCoverage>;
      /** 오픈 기념 약속 규칙 읽기 실패 코드 (성공·건너뜀이면 null) — 목록 화면은 무시, 재동의 조건은 fail-closed (P1) */
      promiseError: string | null;
    }
  | { ok: false; error: string }
> {
  const byStore = new Map<string, LaunchFreeCoverage>();
  if (stores.length === 0) return { ok: true, byStore, promiseError: null };
  // 매장 전용 무료 규칙은 진행 중인 것만 (보통 몇 개) — 매장 id 목록을 주소에 싣지 않고 접두어로 한 번에 읽어 고른다
  // (목록 최대 500곳이면 `.in(reason, …)` 주소가 30KB 가까이 된다 — 마무리 감사)
  // 매장 1곳(사장님 재동의 화면 `resolveStoreOfferFreeUntil`)은 그 매장 규칙만 읽는다 (D5 — `ensureStoreLaunchFreeRelief` 와 같은 방식).
  const wanted = new Set(stores.map((s) => s.id));
  const base = sb
    .from("store_fee_reliefs")
    .select("id, reason, ends_at")
    .eq("scope", "store")
    .eq("relief_kind", "free");
  const { data, error } = await (stores.length === 1
    ? base
        .eq("reason", STORE_LAUNCH_FREE_REASON_PREFIX + stores[0]!.id)
        .is("cancelled_at", null)
        .gt("ends_at", now.toISOString())
    : base
        .like("reason", `${STORE_LAUNCH_FREE_REASON_PREFIX}%`)
        .is("cancelled_at", null)
        .gt("ends_at", now.toISOString())
        .limit(5000));
  if (error) return { ok: false, error: isMissingRelation(error.message) ? "migration_missing" : dbErrorCode("load_failed", "[fee-relief.server]", error) };
  for (const r of (data ?? []) as Array<{ id: string; reason: string; ends_at: string }>) {
    const sid = String(r.reason).slice(STORE_LAUNCH_FREE_REASON_PREFIX.length);
    if (!wanted.has(sid)) continue;
    const prev = byStore.get(sid);
    if (!prev || Date.parse(r.ends_at) > Date.parse(prev.endsAt)) {
      byStore.set(sid, { id: String(r.id), endsAt: String(r.ends_at), source: "store" });
    }
  }
  const promise = await loadFeeReliefLaunchPromise(sb);
  if (promise.ok && promise.value) {
    for (const s of stores) {
      if (!s.approved) continue;
      const prev = byStore.get(s.id);
      if (!prev || Date.parse(promise.value.endsAt) > Date.parse(prev.endsAt)) {
        byStore.set(s.id, { id: promise.value.id, endsAt: promise.value.endsAt, source: "promise" });
      }
    }
  }
  return { ok: true, byStore, promiseError: promise.ok ? null : promise.error };
}

/**
 * 사장님 재동의 화면의 무료 종료일 — 신청서와 같은 출처 (P1, 2026-12-05).
 * 후보 = [어드민 수정값, 처음 서명값, 오픈 기념 무료 덮개 끝(승인 기준 — 약관 제4조 1) 「승인 시점부터」)] 중 가장 늦은 날짜,
 * 진행 중일 때만 값. 감면 기능 미적용 DB(migration_missing)면 예전 값(수정값 ?? 서명값). 그 밖의 읽기 실패 = ok:false.
 */
export async function resolveStoreOfferFreeUntil(
  sb: SupabaseClient,
  input: { storeId: string; overrideFreeUntil: string | null; signedFreeUntil: string | null; now?: Date }
): Promise<{ ok: true; freeUntil: string | null } | { ok: false }> {
  const now = input.now ?? new Date();
  const cov = await loadLaunchFreeReliefCoverage(sb, [{ id: input.storeId, approved: true }], now);
  const covError = !cov.ok ? cov.error : cov.promiseError;
  if (covError === "migration_missing") {
    return { ok: true, freeUntil: activeFreeUntilOrNull(input.overrideFreeUntil ?? input.signedFreeUntil ?? null, now) };
  }
  if (!cov.ok || covError) return { ok: false };
  const hit = cov.byStore.get(input.storeId);
  const coverageDay = hit ? formatReliefEndInclusive(hit.endsAt).slice(0, 10) : null;
  const candidates = [input.overrideFreeUntil, input.signedFreeUntil, coverageDay]
    .map((d) => activeFreeUntilOrNull(d ?? null, now))
    .filter((d): d is string => d != null)
    .sort();
  return { ok: true, freeUntil: candidates.at(-1) ?? null };
}

/**
 * 승인 게이트가 만든/바꾼 매장 전용 무료 규칙을 되돌린다 — 승인 상태 UPDATE 가 실패했을 때만 (P16 보상 취소).
 * created → 시작 전이면 cancel, 아니면 stop · updated(before_ends_at) → change_end 로 이전 끝(이미 지났으면 stop)
 * · 약속이 덮어 만든 것 없음(skipped·covered_by_promise_store_rule_stopped) → 아무것도 안 함. 실패는 로그 + 결과 반환.
 */
export async function revertStoreLaunchFreeRelief(
  sb: SupabaseClient,
  input: {
    gateResult: { ok: true; result: "created" | "updated" | "skipped"; raw: Record<string, unknown> } | { ok: false; error: string } | null;
    actorId: string;
    now?: Date;
  }
): Promise<{ reverted: boolean; action: FeeReliefUpdateAction | null; error: string | null }> {
  const g = input.gateResult;
  if (!g || !g.ok || g.result === "skipped") return { reverted: false, action: null, error: null };
  const reliefId = typeof g.raw.relief_id === "string" ? g.raw.relief_id : "";
  if (!reliefId || g.raw.reason === "covered_by_promise_store_rule_stopped") return { reverted: false, action: null, error: null };
  const nowMs = (input.now ?? new Date()).getTime();
  const row = await getFeeReliefRuleRow(sb, reliefId);
  if (!row.ok) {
    console.error("[fee-relief.server] approve rollback read failed", row.error);
    return { reverted: false, action: null, error: row.error };
  }
  const rule = row.value;
  let action: FeeReliefUpdateAction;
  let newEndsAt: string | null = null;
  if (g.result === "created") {
    action = Date.parse(rule.startsAt) > nowMs ? "cancel" : "stop";
  } else {
    const before = typeof g.raw.before_ends_at === "string" ? g.raw.before_ends_at : "";
    if (!before) return { reverted: false, action: null, error: null };
    if (Date.parse(before) > nowMs) {
      action = "change_end";
      newEndsAt = before;
    } else {
      action = Date.parse(rule.startsAt) > nowMs ? "cancel" : "stop";
    }
  }
  const up = await updateFeeReliefRule(sb, {
    id: rule.id,
    revision: rule.revision,
    action,
    newEndsAt,
    reason: "approve rollback: status_changed",
    actorId: input.actorId,
  });
  if (!up.ok) {
    console.error("[fee-relief.server] approve rollback failed", up.error);
    return { reverted: false, action, error: up.error };
  }
  return { reverted: true, action, error: null };
}
