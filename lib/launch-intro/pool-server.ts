/**
 * 진입 감사 5단계 — 인트로 소재 묶음 서버(service_role). 어드민 라우트·발견 라우트·기록 라우트만 import.
 */
import "server-only";
import { createHash } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sameRevision } from "@/lib/admin/same-revision";
import {
  invalidateAdminSettingSharedCache,
  readAdminSettingShared,
} from "@/lib/admin-settings/admin-setting-shared-cache.server";
import {
  LAUNCH_INTRO_DRAFT_BUCKET,
  LAUNCH_INTRO_PUBLIC_BUCKET,
  inspectLaunchIntroAsset,
  launchIntroPublicAssetPath,
} from "@/lib/launch-intro/document";
import {
  DEFAULT_LAUNCH_INTRO_POOL_POLICY,
  LAUNCH_INTRO_EVENT_TYPES,
  LAUNCH_INTRO_POOL_IMAGE_MIMES,
  LAUNCH_INTRO_POOL_MIN_LONG_EDGE,
  LAUNCH_INTRO_POOL_NAME_MAX,
  LAUNCH_INTRO_POOL_POLICY_KEY,
  normalizeLaunchIntroPoolKind,
  normalizeLaunchIntroPoolLocale,
  normalizeLaunchIntroPoolPolicy,
  selectLiveLaunchIntroPoolRows,
  validateLaunchIntroPoolInput,
  type LaunchIntroEventType,
  type LaunchIntroPoolImageMime,
  type LaunchIntroPoolInput,
  type LaunchIntroPoolKind,
  type LaunchIntroPoolLocale,
  type LaunchIntroPoolPayload,
  type LaunchIntroPoolPolicy,
} from "@/lib/launch-intro/pool";

type Sb = SupabaseClient;
type R<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

export type LaunchIntroPoolRow = {
  id: string;
  name: string;
  status: string;
  sort_order: number;
  start_at: string | null;
  end_at: string | null;
  image_path: string;
  image_sha256: string;
  image_mime: string;
  image_bytes: number;
  image_width: number;
  image_height: number;
  background_color: string;
  duration_ms: number;
  cta_href: string | null;
  show_ad_label: boolean;
  /** 마이그레이션 20271117140000 전이면 열이 없어 'ad' 로 채운다 */
  kind: LaunchIntroPoolKind;
  /** 결함 2 — 마이그레이션 20271130100000 전이면 열이 없어 'all' 로 채운다 */
  locale: LaunchIntroPoolLocale;
  created_at: string;
  updated_at: string;
  /** 광고 설계 v4 삭제 표시 (마이그레이션 20271201180000 전이면 열이 없어 undefined) — 있으면 상태는 늘 ended */
  deleted_at?: string | null;
};

/**
 * 앱 진입 어드민 v3: `kind` 열은 운영 DB 에 아직 없을 수 있다 — 열 이름을 고정하지 않고 `*` 로 읽은 뒤
 * `normalizeLaunchIntroPoolRow` 가 `kind` 를 'ad' 로 채운다(열 목록을 고정하면 열이 없을 때 읽기 전체가 실패한다).
 */
const COLS = "*";

export function normalizeLaunchIntroPoolRow(raw: unknown): LaunchIntroPoolRow {
  const r = (raw ?? {}) as Record<string, unknown>;
  const rest = { ...r };
  delete rest.created_by;
  return {
    ...(rest as unknown as LaunchIntroPoolRow),
    kind: normalizeLaunchIntroPoolKind(r.kind),
    locale: normalizeLaunchIntroPoolLocale(r.locale),
  };
}

/** 열 없음 오류(PostgREST 스키마 캐시 PGRST204 · Postgres 42703)가 그 열 때문인가 */
export function isMissingPoolColumnError(
  error: { code?: string | null; message?: string | null } | null | undefined,
  column: string
): boolean {
  if (!error) return false;
  if (error.code !== "PGRST204" && error.code !== "42703") return false;
  return new RegExp(`\\b${column}\\b`).test(String(error.message ?? ""));
}

/** 열 없음 오류가 `kind` 열 때문인가 */
export function isMissingKindColumnError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  return isMissingPoolColumnError(error, "kind");
}

type WriteError = { code?: string; message?: string } | null;

/** 운영 DB 에 아직 없을 수 있는 열과 그 기본값 — 기본값이면 열을 빼고 저장해도 결과가 같다 */
const OPTIONAL_POOL_COLUMNS = { kind: "ad", locale: "all" } as const;
type OptionalPoolColumn = keyof typeof OPTIONAL_POOL_COLUMNS;

/**
 * 나중에 생긴 열(`kind` · `locale`)을 쓰는 저장 — 열이 없으면: 열 기본값은 그 열을 빼고 한 번 더,
 * 다른 값은 `missingColumn`(화면은 `${열}_column_missing` 으로 알린다).
 * `write` 는 같은 조건으로 다시 부를 수 있어야 한다(조건부 갱신 · 삽입).
 */
export async function writeLaunchIntroPoolWithKindTolerance<T>(
  row: Record<string, unknown>,
  write: (row: Record<string, unknown>) => PromiseLike<{ data: T | null; error: WriteError }>
): Promise<{ data: T | null; error: WriteError; kindMissing: boolean; missingColumn: OptionalPoolColumn | null }> {
  let cur = row;
  for (let i = 0; i <= Object.keys(OPTIONAL_POOL_COLUMNS).length; i++) {
    const res = await write(cur);
    const col = (Object.keys(OPTIONAL_POOL_COLUMNS) as OptionalPoolColumn[]).find(
      (c) => c in cur && isMissingPoolColumnError(res.error, c)
    );
    if (!col) return { ...res, kindMissing: false, missingColumn: null };
    if (cur[col] !== OPTIONAL_POOL_COLUMNS[col]) {
      return { data: null, error: res.error, kindMissing: col === "kind", missingColumn: col };
    }
    const next = { ...cur };
    delete next[col];
    cur = next;
  }
  return { data: null, error: { code: "retry_exhausted" }, kindMissing: false, missingColumn: null };
}

function interpretLaunchIntroPoolPolicyRead(
  data: { value_json?: unknown; updated_at?: string | null } | null,
  error: unknown
): R<{ policy: LaunchIntroPoolPolicy; revision: string | null }> {
  if (error) return { ok: false, error: "policy_read_failed", status: 503 };
  if (!data?.value_json) return { ok: true, policy: { ...DEFAULT_LAUNCH_INTRO_POOL_POLICY }, revision: null };
  return { ok: true, policy: normalizeLaunchIntroPoolPolicy(data.value_json), revision: data.updated_at ?? null };
}

/** 캐시 없이 — 관리자 화면·저장 직전 판 비교 */
export async function loadLaunchIntroPoolPolicy(
  sb: Sb
): Promise<R<{ policy: LaunchIntroPoolPolicy; revision: string | null }>> {
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json, updated_at")
    .eq("key", LAUNCH_INTRO_POOL_POLICY_KEY)
    .maybeSingle();
  return interpretLaunchIntroPoolPolicyRead(
    data as { value_json?: unknown; updated_at?: string | null } | null,
    error
  );
}

/** 기기 발견 응답 — 인스턴스 공유 캐시(저장 시 즉시 만료). 공유 캐시 실패 시 `sb` 로 직접. */
async function loadLaunchIntroPoolPolicyShared(
  sb: Sb
): Promise<R<{ policy: LaunchIntroPoolPolicy; revision: string | null }>> {
  const { data, error } = await readAdminSettingShared(LAUNCH_INTRO_POOL_POLICY_KEY, sb);
  return interpretLaunchIntroPoolPolicyRead(data, error);
}

/** 저장 — 읽은 판과 다르면 409(다른 관리자 저장 덮어쓰기 금지) */
export async function saveLaunchIntroPoolPolicy(
  sb: Sb,
  policy: LaunchIntroPoolPolicy,
  expectedRevision: string | null
): Promise<R<{ revision: string; before: LaunchIntroPoolPolicy }>> {
  const cur = await loadLaunchIntroPoolPolicy(sb);
  if (!cur.ok) return cur;
  if (!sameRevision(cur.revision, expectedRevision)) return { ok: false, error: "stale_revision", status: 409 };
  const now = new Date().toISOString();
  if (expectedRevision === null) {
    const { error } = await sb
      .from("admin_settings")
      .insert({ key: LAUNCH_INTRO_POOL_POLICY_KEY, value_json: policy, updated_at: now });
    if (error) return { ok: false, error: error.code === "23505" ? "stale_revision" : "save_failed", status: error.code === "23505" ? 409 : 500 };
  } else {
    const { data, error } = await sb
      .from("admin_settings")
      .update({ value_json: policy, updated_at: now })
      .eq("key", LAUNCH_INTRO_POOL_POLICY_KEY)
      .eq("updated_at", cur.revision as string)
      .select("key");
    if (error) return { ok: false, error: "save_failed", status: 500 };
    if (!data?.length) return { ok: false, error: "stale_revision", status: 409 };
  }
  invalidateAdminSettingSharedCache(LAUNCH_INTRO_POOL_POLICY_KEY);
  return { ok: true, revision: now, before: cur.policy };
}

export async function listLaunchIntroPoolRows(sb: Sb): Promise<R<{ rows: LaunchIntroPoolRow[] }>> {
  const { data, error } = await sb
    .from("launch_intro_creatives")
    .select(COLS)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(200);
  // 마이그레이션 전(표 없음) = 묶음 없음 — 기존 인트로는 그대로
  // (PostgREST: 표가 스키마에 없으면 PGRST205 · Postgres 42P01)
  if (error) {
    return error.code === "42P01" || error.code === "PGRST205"
      ? { ok: true, rows: [] }
      : { ok: false, error: "pool_read_failed", status: 500 };
  }
  // 광고 설계 v4: 삭제 표시된 소재는 소재 목록·순서·앱 진입 현황에서 뺀다(광고 목록 「삭제됨」에만 보인다).
  // `*` 로 읽어 열이 없는 DB(마이그레이션 전)에서도 그대로 동작한다(그때는 삭제 표시된 행이 없다).
  return { ok: true, rows: (data ?? []).map(normalizeLaunchIntroPoolRow).filter((r) => !r.deleted_at) };
}

/** 발견 응답이 쓰는 열만 (빌드 전 감사 I2 — `kind` 등 없을 수 있는 열은 넣지 않는다) */
export const LAUNCH_INTRO_POOL_LIVE_COLS =
  "id, status, sort_order, start_at, end_at, image_path, image_sha256, image_mime, background_color, duration_ms, cta_href, show_ad_label, created_at";
/** 결함 2: 언어 열을 더한 발견 조회 — 열이 없으면(마이그레이션 전) 위 열로 다시 읽고 모두 'all' */
export const LAUNCH_INTRO_POOL_LIVE_COLS_WITH_LOCALE = `${LAUNCH_INTRO_POOL_LIVE_COLS}, locale`;

export type LaunchIntroPoolLiveRow = Pick<
  LaunchIntroPoolRow,
  | "id"
  | "status"
  | "sort_order"
  | "start_at"
  | "end_at"
  | "image_path"
  | "image_sha256"
  | "image_mime"
  | "background_color"
  | "duration_ms"
  | "cta_href"
  | "show_ad_label"
  | "created_at"
> & { locale?: LaunchIntroPoolLocale | null };

/**
 * 빌드 전 감사 I2: 앱 시작·복귀마다 부르는 발견 응답 전용 조회 — 켜진(`active`) 행만 · 필요한 열만.
 * 순서·상한은 어드민 목록과 같다. 표가 없으면(마이그레이션 전) 빈 목록.
 */
/**
 * 재감사: 언어 열이 없는 DB(마이그레이션 전)면 이 서버 인스턴스에서는 다음부터 바로 예전 열로 읽는다
 * — 앱 시작마다 조회 2번·Postgres 오류 1건이 쌓이지 않게. 마이그레이션 뒤 새 배포(새 인스턴스)부터 언어 열을 읽는다.
 */
let liveLocaleColumnMissing = false;

/** @internal vitest */
export function __resetLaunchIntroPoolServerForTests(): void {
  liveLocaleColumnMissing = false;
}

export async function listLiveLaunchIntroPoolRows(sb: Sb): Promise<R<{ rows: LaunchIntroPoolLiveRow[] }>> {
  // 광고 설계 v4: 삭제 표시된 소재는 상태가 늘 ended 다 — DB 검사 `launch_intro_creatives_deleted_not_active_check`
  // (20271201180000 · deleted_at 이 있으면 status <> 'active')와 삭제 함수(상태 ended + 표시를 한 문장으로)가 보장한다.
  // 그래서 켜진(active) 행만 읽는 이 조회는 삭제 표시 행을 내보내지 않는다(열이 없는 DB 에서도 같은 조회).
  const read = (cols: string) =>
    sb
      .from("launch_intro_creatives")
      .select(cols)
      .eq("status", "active")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(200);
  let { data, error } = await read(liveLocaleColumnMissing ? LAUNCH_INTRO_POOL_LIVE_COLS : LAUNCH_INTRO_POOL_LIVE_COLS_WITH_LOCALE);
  if (!liveLocaleColumnMissing && isMissingPoolColumnError(error, "locale")) {
    liveLocaleColumnMissing = true;
    ({ data, error } = await read(LAUNCH_INTRO_POOL_LIVE_COLS));
  }
  if (error) {
    return error.code === "42P01" || error.code === "PGRST205"
      ? { ok: true, rows: [] }
      : { ok: false, error: "pool_read_failed", status: 500 };
  }
  return { ok: true, rows: (data ?? []) as unknown as LaunchIntroPoolLiveRow[] };
}

/** 발견 응답의 `pool` — 읽기 실패면 null(기기는 이전 저장을 유지) */
export async function buildLaunchIntroPoolPayload(sb: Sb): Promise<LaunchIntroPoolPayload | null> {
  const [policy, rows] = await Promise.all([loadLaunchIntroPoolPolicyShared(sb), listLiveLaunchIntroPoolRows(sb)]);
  if (!policy.ok || !rows.ok) return null;
  const live = policy.policy.enabled ? selectLiveLaunchIntroPoolRows(rows.rows) : [];
  const entries = live.map((r) => ({
    id: r.id,
    url: sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).getPublicUrl(r.image_path).data.publicUrl,
    sha256: r.image_sha256,
    mime: r.image_mime as LaunchIntroPoolImageMime,
    bgColor: r.background_color,
    durationMs: r.duration_ms,
    ctaHref: r.cta_href,
    showAdLabel: r.show_ad_label,
    startAtMs: r.start_at ? Date.parse(r.start_at) : 0,
    endAtMs: r.end_at ? Date.parse(r.end_at) : 0,
    sortOrder: r.sort_order,
    locale: normalizeLaunchIntroPoolLocale(r.locale),
  }));
  const revision = createHash("sha256")
    .update(JSON.stringify([policy.policy, entries.map((e) => ({ ...e, url: undefined }))]))
    .digest("hex")
    .slice(0, 16);
  return { enabled: policy.policy.enabled && entries.length > 0, showOnOsRestore: policy.policy.showOnOsRestore, revision, entries };
}

/** 어드민 새 소재 — 초안 업로드(검사 끝난 그림)를 공개 저장소로 옮긴 뒤 행 생성 */
export async function createLaunchIntroPoolCreative(
  sb: Sb,
  input: LaunchIntroPoolInput & { draftPath?: unknown },
  actor: string | null
): Promise<R<{ row: LaunchIntroPoolRow }>> {
  const draftPath = input.draftPath;
  const validDraft = typeof draftPath === "string" && /^draft\/[0-9a-f-]{36}\.(png|jpg|webp|gif|mp4)$/.test(draftPath);
  // 재감사 M1: 거절해도 방금 올린 초안 파일은 지운다(초안 저장소 누수)
  const rejectWithDraftCleanup = async (error: string, status = 400) => {
    if (validDraft) await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove([draftPath as string]);
    return { ok: false as const, error, status };
  };
  const v = validateLaunchIntroPoolInput(input, { partial: false });
  if (!v.ok) return rejectWithDraftCleanup(v.error);
  // 종류를 안 보내면 열 기본값 'ad' — 「광고」 표기를 끈 채 만들 수 없다
  if ((v.row.kind ?? "ad") === "ad" && v.row.show_ad_label === false) return rejectWithDraftCleanup("ad_label_required");
  if (!validDraft || !/\.(png|jpg|webp)$/.test(draftPath as string)) return rejectWithDraftCleanup("image_type_invalid");
  const dl = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).download(draftPath as string);
  if (dl.error || !dl.data) return { ok: false, error: "draft_image_missing", status: 400 };
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  const info = inspectLaunchIntroAsset(bytes);
  if (!info.ok || info.kind !== "image" || !(LAUNCH_INTRO_POOL_IMAGE_MIMES as readonly string[]).includes(info.mime)) {
    return rejectWithDraftCleanup("image_type_invalid");
  }
  if (Math.max(info.width, info.height) < LAUNCH_INTRO_POOL_MIN_LONG_EDGE) {
    return rejectWithDraftCleanup("fullscreen_image_too_small");
  }
  const mime = info.mime as LaunchIntroPoolImageMime;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = launchIntroPublicAssetPath(sha256, mime);
  const up = await sb.storage
    .from(LAUNCH_INTRO_PUBLIC_BUCKET)
    .upload(path, bytes, { contentType: mime, cacheControl: "31536000", upsert: false });
  if (up.error && !/exists|duplicate/i.test(up.error.message)) return rejectWithDraftCleanup("asset_copy_failed", 500);
  const { data, error, missingColumn } = await writeLaunchIntroPoolWithKindTolerance(
    {
      ...v.row,
      status: v.row.status ?? "paused",
      image_path: path,
      image_sha256: sha256,
      image_mime: mime,
      image_bytes: bytes.length,
      image_width: info.width,
      image_height: info.height,
      created_by: actor,
    },
    (row) => sb.from("launch_intro_creatives").insert(row).select(COLS).single()
  );
  if (error || !data) {
    await removeUnreferencedLaunchIntroImage(sb, path, sha256);
    if (missingColumn) return rejectWithDraftCleanup(`${missingColumn}_column_missing`, 409);
    // 인트로 최종 점검 결함 1 (2026-11-30 · docs/audit/intro-final-defects-fix-design-2026-11-30.md): 저장 실패에도 초안을 지운다
    return rejectWithDraftCleanup("save_failed", 500);
  }
  await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove([draftPath as string]);
  return { ok: true, row: normalizeLaunchIntroPoolRow(data) };
}

/** 수정 — 읽은 updated_at 과 다르면 409 */
export async function updateLaunchIntroPoolCreative(
  sb: Sb,
  id: string,
  input: LaunchIntroPoolInput,
  expectedUpdatedAt: string | null
): Promise<R<{ row: LaunchIntroPoolRow; before: LaunchIntroPoolRow }>> {
  const v = validateLaunchIntroPoolInput(input, { partial: true });
  if (!v.ok) return { ok: false, error: v.error, status: 400 };
  const cur = await sb.from("launch_intro_creatives").select(COLS).eq("id", id).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "not_found", status: 404 };
  const before = normalizeLaunchIntroPoolRow(cur.data);
  if (!expectedUpdatedAt || !sameRevision(before.updated_at, expectedUpdatedAt)) return { ok: false, error: "stale_revision", status: 409 };
  const next = { ...before, ...v.row } as LaunchIntroPoolRow;
  // 빌드 전 감사 I6: DB 값(+00:00)과 입력 값(Z)은 형식이 달라 문자열 비교가 틀린다 — 시각(ms)으로 비교
  if (next.start_at && next.end_at && Date.parse(next.start_at) >= Date.parse(next.end_at)) {
    return { ok: false, error: "window_invalid", status: 400 };
  }
  // 종류·표기를 바꾸는 저장만 검사(표기를 끈 예전 소재의 순서·켜기 저장은 막지 않는다)
  if (("kind" in v.row || "show_ad_label" in v.row) && next.kind === "ad" && next.show_ad_label === false) {
    return { ok: false, error: "ad_label_required", status: 400 };
  }
  const { data, error, missingColumn } = await writeLaunchIntroPoolWithKindTolerance<unknown[]>(
    { ...v.row, updated_at: new Date().toISOString() },
    (row) => sb.from("launch_intro_creatives").update(row).eq("id", id).eq("updated_at", before.updated_at).select(COLS)
  );
  if (missingColumn) return { ok: false, error: `${missingColumn}_column_missing`, status: 409 };
  if (error) return { ok: false, error: "save_failed", status: 500 };
  if (!data?.length) return { ok: false, error: "stale_revision", status: 409 };
  return { ok: true, row: normalizeLaunchIntroPoolRow(data[0]), before };
}

/**
 * 삭제 — 켜진 소재는 거절(먼저 끄기). 그림은 다른 소재·게시본이 안 쓰면 지운다(저장 누수 방지).
 * `onlyDeleted` = 광고 목록 「영구 삭제」: 삭제 표시된 행일 때만 지운다(그 사이 되살렸으면 아무것도 안 지우고 409).
 */
export async function deleteLaunchIntroPoolCreative(
  sb: Sb,
  id: string,
  opts?: { onlyDeleted?: boolean }
): Promise<R<{ before: LaunchIntroPoolRow }>> {
  const cur = await sb.from("launch_intro_creatives").select(COLS).eq("id", id).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "not_found", status: 404 };
  const row = normalizeLaunchIntroPoolRow(cur.data);
  if (row.status === "active") return { ok: false, error: "active_cannot_delete", status: 409 };
  if (opts?.onlyDeleted && !row.deleted_at) return { ok: false, error: "not_deleted", status: 409 };
  let q = sb.from("launch_intro_creatives").delete().eq("id", id);
  if (opts?.onlyDeleted) q = q.not("deleted_at", "is", null);
  const del = await q.select("id");
  if (del.error) return { ok: false, error: "delete_failed", status: 500 };
  if (opts?.onlyDeleted && !del.data?.length) return { ok: false, error: "not_deleted", status: 409 };
  await removeUnreferencedLaunchIntroImage(sb, row.image_path, row.image_sha256);
  return { ok: true, before: row };
}

/**
 * 광고 목록 삭제(설계 v4 5-1) — 삭제 표시 + 종료(상태 ended). 읽은 판(updated_at)일 때만 한 문장으로 바꾼다(다르면 409).
 * 그림·기록은 남긴다(되살리기 · 영구 삭제 전). 열이 없는 DB(마이그레이션 전)면 `deleted_column_missing`(아무것도 안 바꿈).
 */
export async function softDeleteLaunchIntroPoolCreative(
  sb: Sb,
  id: string,
  expectedUpdatedAt: string
): Promise<R<{ before: LaunchIntroPoolRow; row: LaunchIntroPoolRow }>> {
  const cur = await sb.from("launch_intro_creatives").select(COLS).eq("id", id).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "not_found", status: 404 };
  const before = normalizeLaunchIntroPoolRow(cur.data);
  if (!("deleted_at" in (cur.data as Record<string, unknown>))) return { ok: false, error: "deleted_column_missing", status: 503 };
  if (before.deleted_at) return { ok: false, error: "already_deleted", status: 409 };
  if (!sameRevision(before.updated_at, expectedUpdatedAt)) return { ok: false, error: "stale_revision", status: 409 };
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("launch_intro_creatives")
    .update({ status: "ended", deleted_at: now, updated_at: now })
    .eq("id", id)
    .eq("updated_at", before.updated_at)
    .is("deleted_at", null)
    .select(COLS);
  if (error) return { ok: false, error: "delete_failed", status: 500 };
  if (!data?.length) return { ok: false, error: "stale_revision", status: 409 };
  return { ok: true, before, row: normalizeLaunchIntroPoolRow(data[0]) };
}

/** 되살리기 — 삭제 표시만 지운다(종료는 그대로 · 다른 광고의 되살리기와 같다). 삭제 표시가 없으면 409 */
export async function restoreLaunchIntroPoolCreative(
  sb: Sb,
  id: string
): Promise<R<{ before: LaunchIntroPoolRow; row: LaunchIntroPoolRow }>> {
  const cur = await sb.from("launch_intro_creatives").select(COLS).eq("id", id).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "not_found", status: 404 };
  const before = normalizeLaunchIntroPoolRow(cur.data);
  if (!before.deleted_at) return { ok: false, error: "not_deleted", status: 409 };
  const { data, error } = await sb
    .from("launch_intro_creatives")
    .update({ deleted_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .not("deleted_at", "is", null)
    .select(COLS);
  if (error) return { ok: false, error: "undelete_failed", status: 500 };
  if (!data?.length) return { ok: false, error: "not_deleted", status: 409 };
  return { ok: true, before, row: normalizeLaunchIntroPoolRow(data[0]) };
}

/**
 * 복제 — 같은 그림(같은 공개 파일)을 쓰는 새 행 · 꺼짐 · 맨 뒤 순서. 이름은 화면이 화면 언어로 만든다(서버 문구 금지).
 * 그림 파일은 공유한다 — 삭제할 때 `removeUnreferencedLaunchIntroImage` 가 다른 행이 쓰면 남긴다.
 */
export async function duplicateLaunchIntroPoolCreative(
  sb: Sb,
  sourceId: string,
  nameIn: unknown,
  actor: string | null
): Promise<R<{ row: LaunchIntroPoolRow }>> {
  const name = typeof nameIn === "string" ? nameIn.trim().slice(0, LAUNCH_INTRO_POOL_NAME_MAX).trim() : "";
  if (!name) return { ok: false, error: "name_invalid", status: 400 };
  const cur = await sb.from("launch_intro_creatives").select(COLS).eq("id", sourceId).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "not_found", status: 404 };
  const raw = cur.data as Record<string, unknown>;
  const src = normalizeLaunchIntroPoolRow(raw);
  const last = await sb
    .from("launch_intro_creatives")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (last.error) return { ok: false, error: "read_failed", status: 500 };
  const maxOrder = Number((last.data?.[0] as { sort_order?: number } | undefined)?.sort_order ?? 0);
  const ended = Boolean(src.end_at && Date.parse(src.end_at) <= Date.now());
  const row: Record<string, unknown> = {
    name,
    status: "paused",
    sort_order: Math.min(100000, (Number.isFinite(maxOrder) ? maxOrder : 0) + 10),
    // 기간이 이미 끝난 원본을 복제하면 기간을 비운다(그대로 두면 만들자마자 「기간 끝남」)
    start_at: ended ? null : src.start_at,
    end_at: ended ? null : src.end_at,
    image_path: src.image_path,
    image_sha256: src.image_sha256,
    image_mime: src.image_mime,
    image_bytes: src.image_bytes,
    image_width: src.image_width,
    image_height: src.image_height,
    background_color: src.background_color,
    duration_ms: src.duration_ms,
    cta_href: src.cta_href,
    show_ad_label: src.show_ad_label,
    created_by: actor,
  };
  // 열이 있을 때만 종류를 옮긴다(없으면 기본 'ad' — 원본도 'ad' 로 읽힌 상태)
  if ("kind" in raw) row.kind = src.kind;
  if ("locale" in raw) row.locale = src.locale;
  const { data, error } = await sb.from("launch_intro_creatives").insert(row).select(COLS).single();
  if (error || !data) return { ok: false, error: "save_failed", status: 500 };
  return { ok: true, row: normalizeLaunchIntroPoolRow(data) };
}

export type LaunchIntroPoolOrderItem = { id: string; expectedUpdatedAt: string; sortOrder: number };

const POOL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateLaunchIntroPoolOrder(
  raw: unknown
): { ok: true; items: LaunchIntroPoolOrderItem[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) return { ok: false, error: "order_invalid" };
  const seen = new Set<string>();
  const items: LaunchIntroPoolOrderItem[] = [];
  for (const it of raw) {
    const o = (it ?? {}) as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    if (!POOL_UUID_RE.test(id) || seen.has(id)) return { ok: false, error: "order_invalid" };
    if (typeof o.expectedUpdatedAt !== "string" || !o.expectedUpdatedAt) return { ok: false, error: "order_invalid" };
    if (typeof o.sortOrder !== "number" || !Number.isInteger(o.sortOrder) || Math.abs(o.sortOrder) > 100000) {
      return { ok: false, error: "sort_order_invalid" };
    }
    seen.add(id);
    items.push({ id, expectedUpdatedAt: o.expectedUpdatedAt, sortOrder: o.sortOrder });
  }
  return { ok: true, items };
}

/**
 * 순서 저장(한 요청) — DB 함수 `admin_launch_intro_reorder`(20271201180000) 한 트랜잭션:
 * 모든 행을 잠그고 판(updated_at · ms 단위)을 먼저 확인해 하나라도 다르면 아무것도 쓰지 않고 409, 같으면 전부 쓴다.
 * (예전 TS 의 한 줄씩 조건부 갱신은 중간 409 에 앞 행만 바뀐 채 남았다 — 독립 감사 결함.)
 * 함수가 아직 없는 DB 면 쓰지 않고 503 `order_function_missing` (한 줄씩 쓰는 경로로 돌아가지 않는다).
 */
export async function reorderLaunchIntroPoolCreatives(
  sb: Sb,
  items: readonly LaunchIntroPoolOrderItem[]
): Promise<R<{ before: Record<string, number>; after: Record<string, number> }>> {
  const { data, error } = await sb.rpc("admin_launch_intro_reorder", {
    p_items: items.map((i) => ({ id: i.id, expected_updated_at: i.expectedUpdatedAt, sort_order: i.sortOrder })),
  });
  if (error) {
    if (isMissingRpcError(error)) return { ok: false, error: "order_function_missing", status: 503 };
    return { ok: false, error: "save_failed", status: 500 };
  }
  const out = (data ?? {}) as Record<string, unknown>;
  if (out.ok !== true) {
    const code = typeof out.error === "string" ? out.error : "save_failed";
    const status = code === "stale_revision" ? 409 : code === "not_found" ? 404 : code === "forbidden" ? 403 : 400;
    return { ok: false, error: code, status };
  }
  return { ok: true, before: numberMap(out.before), after: numberMap(out.after) };
}

/** DB 함수 없음 (PostgREST PGRST202 · Postgres 42883) */
export function isMissingRpcError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

function numberMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = n;
    }
  }
  return out;
}

/** 게시본 `assets` jsonb 포함 검사 값 — PostgREST `cs.[{"sha256":"…"}]` (시험용 export) */
export function launchIntroAssetsContainsValue(sha256: string): string {
  return JSON.stringify([{ sha256 }]);
}

/** 그림 파일을 아무도 안 쓸 때만 지운다. 확인 못 하면 지우지 않는다(실패 시 보존). (시험용 export) */
export async function removeUnreferencedLaunchIntroImage(sb: Sb, path: string, sha256: string): Promise<void> {
  try {
    const pool = await sb.from("launch_intro_creatives").select("id").eq("image_sha256", sha256).limit(1);
    if (pool.error || (pool.data?.length ?? 0) > 0) return;
    // 재감사 L2: 게시본 전체(개수 제한 없이)에서 같은 그림을 쓰는지 — jsonb 포함 검사
    const pubs = await sb
      .from("launch_intro_publications")
      .select("id")
      // 빌드 전 감사 I1: 객체 배열을 그대로 넘기면 `cs.{[object Object]}` 가 된다 — JSON 문자열로 넘긴다
      .contains("assets", launchIntroAssetsContainsValue(sha256))
      .limit(1);
    if (pubs.error || (pubs.data?.length ?? 0) > 0) return;
    await sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).remove([path]);
  } catch {
    /* 보존 */
  }
}

/** 소재별 노출·건너뛰기·누름·완료 수(최근 30일) */
export async function loadLaunchIntroPoolStats(
  sb: Sb,
  idsIn: string[]
): Promise<Record<string, Record<LaunchIntroEventType, number>>> {
  const out: Record<string, Record<LaunchIntroEventType, number>> = {};
  let ids = idsIn;
  if (!ids.length) return out;
  // 재감사 M2: 소재 × 4 개수 조회 — 목록 화면에서 켜짐·꺼짐 소재 최대 20개만(종료 소재는 0 표시)
  ids = ids.slice(0, 20);
  const since = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
  await Promise.all(
    ids.flatMap((id) =>
      LAUNCH_INTRO_EVENT_TYPES.map(async (t) => {
        const { count } = await sb
          .from("launch_intro_events")
          .select("id", { count: "exact", head: true })
          .eq("creative_id", id)
          .eq("event_type", t)
          .gte("created_at", since);
        (out[id] ??= { impression: 0, skip: 0, click: 0, complete: 0 })[t] = count ?? 0;
      })
    )
  );
  return out;
}

export async function recordLaunchIntroEvent(
  sb: Sb,
  input: {
    creativeId: string;
    eventType: LaunchIntroEventType;
    renderer: "native" | "web";
    platform: string | null;
    exposureId: string;
    deviceKey: string | null;
    userId: string | null;
    meta?: Record<string, unknown>;
  }
): Promise<R<object>> {
  // 빌드 전 감사 I3 / 재감사 RA-6: 켜진(active) 소재만 기록한다 — 없거나 꺼진 소재는 저장 생략
  const cur = await sb.from("launch_intro_creatives").select("id, status").eq("id", input.creativeId).maybeSingle();
  if (cur.error) return { ok: false, error: "read_failed", status: 500 };
  if (!cur.data) return { ok: false, error: "creative_not_found", status: 404 };
  if ((cur.data as { status?: string }).status !== "active") return { ok: false, error: "creative_not_active", status: 409 };
  const { error } = await sb.from("launch_intro_events").insert({
    creative_id: input.creativeId,
    event_type: input.eventType,
    renderer: input.renderer,
    platform: input.platform,
    exposure_id: input.exposureId,
    device_key: input.deviceKey,
    user_id: input.userId,
    meta: input.meta ?? {},
  });
  // 같은 노출의 같은 기록 = 이미 저장됨(정상)
  if (error?.code === "23503") return { ok: false, error: "creative_not_found", status: 404 };
  if (error && error.code !== "23505") return { ok: false, error: "save_failed", status: 500 };
  return { ok: true };
}
