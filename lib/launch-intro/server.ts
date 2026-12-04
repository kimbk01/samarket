/**
 * DIBAY Intro — server access (service role). Draft / immutable Publication / single Live pointer.
 * Admin routes and the runtime discovery route only. Never imported by client code.
 */
import "server-only";
import { createHash, randomUUID } from "crypto";
import type { getSupabaseServer } from "@/lib/chat/supabase-server";
import { sameLaunchIntroEligibility, validateLaunchIntroEligibility } from "@/lib/launch-intro/schedule";
import {
  LAUNCH_INTRO_DRAFT_BUCKET,
  LAUNCH_INTRO_IMAGE_MAX_BYTES,
  LAUNCH_INTRO_PUBLIC_BUCKET,
  launchIntroAssetExtension,
  launchIntroPublicAssetPath,
  launchIntroDocumentAssets,
  launchIntroDocumentAllRefs,
  LAUNCH_INTRO_VIDEO_MAX_BYTES,
  inspectLaunchIntroAsset,
  LAUNCH_INTRO_TOTAL_MAX_MS,
  launchIntroLowResFullscreenSceneIds,
  launchIntroTotalDurationMs,
  toPublicationDocument,
  validateLaunchIntroDocument,
  type LaunchIntroAsset,
  type LaunchIntroDocument,
  type LaunchIntroEligibility,
  type LaunchIntroAssetMime,
  type LaunchIntroImageRef,
  type LaunchIntroVideoRef,
  type LaunchIntroLivePayload,
  type LaunchIntroLiveState,
} from "@/lib/launch-intro/document";

import { extractEventIdFromHref } from "@/lib/platform-promotion-lifecycle/content-visit-contract";
import { loadPopupEventDestinationLookups } from "@/lib/platform-popup/popup-event-destination-availability";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type Sb = ReturnType<typeof getSupabaseServer>;

export type LaunchIntroDraftRow = {
  id: string;
  document: LaunchIntroDocument;
  version: number;
  updated_at: string;
};

export type LaunchIntroPublicationRow = {
  id: string;
  source_draft_id: string | null;
  source_draft_version: number | null;
  document: LaunchIntroDocument;
  assets: LaunchIntroAsset[];
  eligibility: LaunchIntroEligibility;
  created_at: string;
};

export type LaunchIntroLiveRow = {
  publication_id: string | null;
  state: LaunchIntroLiveState;
  revision: number;
  updated_at: string;
};

type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

/**
 * Stored documents may be schema v1 (first slice) or v2. Every server reader returns v2 through the
 * one validator; immutable rows are never rewritten. Invalid stored data is surfaced, not repaired.
 */
function normalizeStored<T extends { document: unknown }>(
  row: T,
  mode: "draft" | "publication"
): (Omit<T, "document"> & { document: LaunchIntroDocument }) | null {
  const v = validateLaunchIntroDocument(row.document, mode);
  return v.ok ? { ...row, document: v.document } : null;
}

/**
 * 광고 감사 (인트로): a stored publication whose document no longer validates. The Admin list keeps it
 * as a marked row (id · created_at · validator error) instead of failing the whole list; it is never
 * handed to devices and cannot be reactivated from Admin.
 */
export type LaunchIntroInvalidPublicationRow = {
  id: string;
  source_draft_id: string | null;
  source_draft_version: number | null;
  created_at: string;
  error: string;
};

const PUBLICATION_COLUMNS = "id, source_draft_id, source_draft_version, document, assets, eligibility, created_at";

/** One stored publication row → normalized row, or a marked invalid row (logged, never thrown). */
export function splitStoredLaunchIntroPublication(
  row: LaunchIntroPublicationRow
): { publication: LaunchIntroPublicationRow; invalid: null } | { publication: null; invalid: LaunchIntroInvalidPublicationRow } {
  let error: string;
  try {
    const v = validateLaunchIntroDocument(row.document, "publication");
    if (v.ok) return { publication: { ...row, document: v.document }, invalid: null };
    error = v.error;
  } catch {
    error = "publication_document_unreadable";
  }
  const id = typeof row?.id === "string" ? row.id : "";
  console.warn(JSON.stringify({ tag: "launch_intro_publication_invalid", id, error }));
  return {
    publication: null,
    invalid: {
      id,
      source_draft_id: typeof row?.source_draft_id === "string" ? row.source_draft_id : null,
      source_draft_version: typeof row?.source_draft_version === "number" ? row.source_draft_version : null,
      created_at: typeof row?.created_at === "string" ? row.created_at : "",
      error,
    },
  };
}

export async function loadLaunchIntroLive(sb: Sb): Promise<Result<{ live: LaunchIntroLiveRow }>> {
  const { data, error } = await sb
    .from("launch_intro_live")
    .select("publication_id, state, revision, updated_at")
    .eq("id", "default")
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  if (!data) return { ok: false, error: "live_row_missing" };
  const row = data as LaunchIntroLiveRow;
  return { ok: true, live: { ...row, revision: Number(row.revision) } };
}

export async function loadLaunchIntroPublication(
  sb: Sb,
  id: string
): Promise<Result<{ publication: LaunchIntroPublicationRow | null }>> {
  const { data, error } = await sb
    .from("launch_intro_publications")
    .select("id, source_draft_id, source_draft_version, document, assets, eligibility, created_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  if (!data) return { ok: true, publication: null };
  const pub = normalizeStored(data as LaunchIntroPublicationRow, "publication");
  if (!pub) return { ok: false, error: "publication_document_invalid" };
  return { ok: true, publication: pub };
}

/**
 * 진입 감사 IN-7 (2026-11-17): 어드민에서 삭제한 인트로 게시본 id (삭제 표시 = audit_logs 'ad:intro' 의 최신 행이 ad.delete,
 * DB 함수 `admin_ad_delete_mark_of` 와 같은 판단). 예전에는 이력 목록·다시 게시·같은 초안 재게시가 삭제 표시를 보지 않아
 * 삭제한 게시본이 목록에 남고 다시 Live 가 될 수 있었다.
 */
export async function loadDeletedLaunchIntroPublicationIds(sb: Sb, ids: string[]): Promise<Result<{ ids: Set<string> }>> {
  const out = new Set<string>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return { ok: true, ids: out };
  const { data, error } = await sb
    .from("audit_logs")
    .select("target_id, action, created_at, id")
    .eq("target_type", "ad:intro")
    .in("target_id", uniq)
    .in("action", ["ad.delete", "ad.undelete"])
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  const seen = new Set<string>();
  for (const row of (data ?? []) as { target_id: string; action: string }[]) {
    if (seen.has(row.target_id)) continue;
    seen.add(row.target_id);
    if (row.action === "ad.delete") out.add(row.target_id);
  }
  return { ok: true, ids: out };
}

export async function listLaunchIntroPublications(
  sb: Sb,
  limit = 20
): Promise<
  Result<{ publications: LaunchIntroPublicationRow[]; invalidPublications: LaunchIntroInvalidPublicationRow[]; total: number }>
> {
  const { data, error, count } = await sb
    .from("launch_intro_publications")
    .select(PUBLICATION_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  const rows = ((data as LaunchIntroPublicationRow[]) ?? []);
  const deleted = await loadDeletedLaunchIntroPublicationIds(sb, rows.map((r) => r.id));
  if (!deleted.ok) return deleted;
  // 광고 감사 (인트로): 손상된 게시본 1건 때문에 목록 전체가 500 이 되지 않게 — 그 행만 표시용으로 따로 둔다.
  const publications: LaunchIntroPublicationRow[] = [];
  const invalidPublications: LaunchIntroInvalidPublicationRow[] = [];
  for (const row of rows.filter((r) => !deleted.ids.has(r.id))) {
    const split = splitStoredLaunchIntroPublication(row);
    if (split.publication) publications.push(split.publication);
    else invalidPublications.push(split.invalid);
  }
  const listed = publications.length + invalidPublications.length;
  return {
    ok: true,
    publications,
    invalidPublications,
    total: typeof count === "number" ? Math.max(listed, count - deleted.ids.size) : listed,
  };
}

/**
 * One publication by id, a broken document marked (not an error). Admin and the runtime Live payload
 * (IN-P10: broken Live → unpublished). Resume / reactivate keep loadLaunchIntroPublication (broken = refused).
 */
export async function loadLaunchIntroPublicationForAdmin(
  sb: Sb,
  id: string
): Promise<
  Result<{ publication: LaunchIntroPublicationRow | null; invalid: LaunchIntroInvalidPublicationRow | null }>
> {
  const { data, error } = await sb.from("launch_intro_publications").select(PUBLICATION_COLUMNS).eq("id", id).maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  if (!data) return { ok: true, publication: null, invalid: null };
  return { ok: true, ...splitStoredLaunchIntroPublication(data as LaunchIntroPublicationRow) };
}

export function launchIntroPublicAssetUrl(sb: Sb, path: string): string {
  return sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Runtime discovery payload: Live state + (when it points at one) the immutable publication. */
export async function buildLaunchIntroLivePayload(sb: Sb): Promise<Result<{ payload: LaunchIntroLivePayload }>> {
  const live = await loadLaunchIntroLive(sb);
  if (!live.ok) return live;
  let publication: LaunchIntroLivePayload["publication"] = null;
  let state: LaunchIntroLiveState = live.live.state;
  if (live.live.publication_id) {
    // 광고 ② IN-P10: Live 게시본 문서가 손상됐으면 500 대신 「게시 안 됨」(인트로 없음) — 기기는 인트로를 끈다
    // (실패 시 닫힘 쪽). 500 이면 기기가 이전 state(active 등)를 계속 써서 일시정지·중단이 전달되지 않는다.
    const pub = await loadLaunchIntroPublicationForAdmin(sb, live.live.publication_id);
    if (!pub.ok) return pub;
    if (pub.invalid) {
      state = "unpublished";
    } else if (pub.publication) {
      publication = {
        id: pub.publication.id,
        document: pub.publication.document,
        eligibility: pub.publication.eligibility,
        assets: pub.publication.assets.map((a) => ({ ...a, url: launchIntroPublicAssetUrl(sb, a.path) })),
      };
    }
  }
  return {
    ok: true,
    payload: { ok: true, revision: live.live.revision, state, publication },
  };
}

/** The single working draft (slice): most recently updated. */
export async function loadLatestLaunchIntroDraft(sb: Sb): Promise<Result<{ draft: LaunchIntroDraftRow | null }>> {
  const { data, error } = await sb
    .from("launch_intro_drafts")
    .select("id, document, version, updated_at")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  if (!data) return { ok: true, draft: null };
  const draft = normalizeStored(data as LaunchIntroDraftRow, "draft");
  if (!draft) return { ok: false, error: "draft_document_invalid" };
  return { ok: true, draft };
}

export async function loadLaunchIntroDraft(sb: Sb, id: string): Promise<Result<{ draft: LaunchIntroDraftRow | null }>> {
  const { data, error } = await sb
    .from("launch_intro_drafts")
    .select("id, document, version, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[server]", error) };
  if (!data) return { ok: true, draft: null };
  const draft = normalizeStored(data as LaunchIntroDraftRow, "draft");
  if (!draft) return { ok: false, error: "draft_document_invalid" };
  return { ok: true, draft };
}

/** Create (no id) or save with optimistic concurrency (expectedVersion must match). */
export async function saveLaunchIntroDraft(
  sb: Sb,
  input: { id: string | null; expectedVersion: number | null; document: unknown; actor: string | null }
): Promise<Result<{ draft: LaunchIntroDraftRow }>> {
  const v = validateLaunchIntroDocument(input.document, "draft");
  if (!v.ok) return { ok: false, error: v.error, status: 400 };
  const now = new Date().toISOString();
  if (!input.id) {
    const { data, error } = await sb
      .from("launch_intro_drafts")
      .insert({ document: v.document, version: 1, updated_at: now, updated_by: input.actor })
      .select("id, document, version, updated_at")
      .single();
    if (error || !data) return { ok: false, error: dbErrorCode("create_failed", "[server]", error) };
    return { ok: true, draft: data as LaunchIntroDraftRow };
  }
  if (!Number.isInteger(input.expectedVersion)) return { ok: false, error: "version_required", status: 400 };
  // 광고 감사 I-8: 이전 초안이 참조하던 비공개 업로드 중 새 문서에서 빠진 것만 저장 성공 뒤 지운다.
  // (저장 안 한 업로드는 다른 관리자가 저장하기 직전일 수 있어 건드리지 않는다. 게시본은 공개 버킷 복사본이라 무관.)
  const before = await loadLaunchIntroDraft(sb, input.id);
  const beforePaths = before.ok && before.draft ? launchIntroDraftPaths(before.draft.document) : [];
  const { data, error } = await sb
    .from("launch_intro_drafts")
    .update({
      document: v.document,
      version: (input.expectedVersion as number) + 1,
      updated_at: now,
      updated_by: input.actor,
    })
    .eq("id", input.id)
    .eq("version", input.expectedVersion as number)
    .select("id, document, version, updated_at")
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("save_failed", "[server]", error) };
  if (!data) return { ok: false, error: "version_conflict", status: 409 };
  if (before.ok && before.draft && before.draft.version === input.expectedVersion) {
    const keep = new Set(launchIntroDraftPaths(v.document));
    const dropped = beforePaths.filter((p) => !keep.has(p));
    if (dropped.length) await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove(dropped);
  }
  return { ok: true, draft: data as LaunchIntroDraftRow };
}

function launchIntroDraftPaths(doc: LaunchIntroDocument): string[] {
  return [
    ...new Set(
      launchIntroDocumentAllRefs(doc)
        .map((ref) => ref.draftPath)
        .filter((p): p is string => typeof p === "string" && p.length > 0)
    ),
  ];
}

/** DELETE = draft only (contract §7). Removes the draft row and its private uploads. */
export async function deleteLaunchIntroDraft(sb: Sb, id: string): Promise<Result<object>> {
  const loaded = await loadLaunchIntroDraft(sb, id);
  if (!loaded.ok) return loaded;
  if (!loaded.draft) return { ok: false, error: "draft_not_found", status: 404 };
  const paths = launchIntroDocumentAllRefs(loaded.draft.document)
    .map((ref) => ref.draftPath)
    .filter((p): p is string => typeof p === "string");
  const { error } = await sb.from("launch_intro_drafts").delete().eq("id", id);
  if (error) return { ok: false, error: dbErrorCode("delete_failed", "[server]", error) };
  if (paths.length) await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove(paths);
  return { ok: true };
}


const UPLOAD_MIMES: readonly LaunchIntroAssetMime[] = ["image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4"];

/**
 * Step 1 of a draft upload: a signed, single-object upload URL in the private draft bucket.
 * The browser uploads straight to storage (no 4.5MB function body limit); nothing is trusted yet.
 */
export async function createLaunchIntroDraftUpload(
  sb: Sb,
  input: { mime: unknown; bytes: unknown }
): Promise<Result<{ path: string; signedUrl: string }>> {
  const mime = input.mime as LaunchIntroAssetMime;
  if (!UPLOAD_MIMES.includes(mime)) return { ok: false, error: "unsupported_media", status: 400 };
  const bytes = Number(input.bytes);
  const max = mime === "video/mp4" ? LAUNCH_INTRO_VIDEO_MAX_BYTES : LAUNCH_INTRO_IMAGE_MAX_BYTES;
  if (!Number.isInteger(bytes) || bytes <= 0) return { ok: false, error: "empty", status: 400 };
  if (bytes > max) return { ok: false, error: mime === "video/mp4" ? "video_too_big" : "too_big_bytes", status: 400 };
  const path = `draft/${randomUUID()}.${launchIntroAssetExtension(mime)}`;
  const { data, error } = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) return { ok: false, error: dbErrorCode("upload_url_failed", "[server]", error) };
  return { ok: true, path, signedUrl: data.signedUrl };
}

/**
 * Step 2: the server reads back what was actually stored, inspects it with the asset authority and
 * returns the reference. Anything not allowed (type, size, codec, length) is deleted, not referenced.
 */
export async function finalizeLaunchIntroDraftUpload(
  sb: Sb,
  path: unknown
): Promise<Result<{ ref: LaunchIntroImageRef | LaunchIntroVideoRef; kind: "image" | "video" }>> {
  if (typeof path !== "string" || !/^draft\/[0-9a-f-]{36}\.(png|jpg|webp|gif|mp4)$/.test(path)) {
    return { ok: false, error: "path_invalid", status: 400 };
  }
  const dl = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).download(path);
  if (dl.error || !dl.data) return { ok: false, error: "upload_missing", status: 400 };
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  const info = inspectLaunchIntroAsset(bytes);
  const reject = async (error: string) => {
    await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).remove([path]);
    return { ok: false as const, error, status: 400 };
  };
  if (!info.ok) return reject(info.error);
  if (!path.endsWith(`.${launchIntroAssetExtension(info.mime)}`)) return reject("extension_mismatch");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (info.kind === "video") {
    return {
      ok: true,
      kind: "video",
      ref: { sha256, mime: "video/mp4", bytes: bytes.length, width: info.width, height: info.height, durationMs: info.durationMs, draftPath: path },
    };
  }
  return {
    ok: true,
    kind: "image",
    ref: { sha256, mime: info.mime, bytes: bytes.length, width: info.width, height: info.height, draftPath: path },
  };
}

export async function signLaunchIntroDraftImage(sb: Sb, draftPath: string): Promise<string | null> {
  const { data, error } = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).createSignedUrl(draftPath, 60 * 10);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/**
 * PUBLISH (contract §3): validate → copy draft images to content-addressed public paths
 * (sha verified) → one DB transaction: immutable publication (idempotent per draft version) + Live.
 */
export async function publishLaunchIntroDraft(
  sb: Sb,
  input: { draftId: string; expectedVersion: number; eligibility: unknown; actor: string | null }
): Promise<Result<{ live: LaunchIntroLiveRow & { publication_id: string } }>> {
  const elig = validateLaunchIntroEligibility(input.eligibility, Date.now());
  if (!elig.ok) return { ok: false, error: elig.error, status: 400 };
  const loaded = await loadLaunchIntroDraft(sb, input.draftId);
  if (!loaded.ok) return loaded;
  let draft = loaded.draft;
  if (!draft) return { ok: false, error: "draft_not_found", status: 404 };
  if (draft.version !== input.expectedVersion) return { ok: false, error: "version_conflict", status: 409 };

  // A publication is immutable and unique per (draft, version). Publishing the same version again
  // with a DIFFERENT schedule must not silently reuse the old publication: the draft is re-saved
  // (version + 1, same document) so the new schedule gets its own immutable publication.
  const existing = await sb
    .from("launch_intro_publications")
    .select("id, eligibility")
    .eq("source_draft_id", draft.id)
    .eq("source_draft_version", draft.version)
    .maybeSingle();
  if (existing.error) return { ok: false, error: dbErrorCode("load_failed", "[server]", existing.error) };
  // 진입 감사 IN-7: 같은 초안·버전의 게시본이 삭제돼 있으면 재사용하지 않고 새 게시본을 만든다(초안 다시 저장 → 버전 +1).
  let existingDeleted = false;
  if (existing.data) {
    const existingId = (existing.data as { id?: string }).id;
    if (existingId) {
      const del = await loadDeletedLaunchIntroPublicationIds(sb, [existingId]);
      if (!del.ok) return del;
      existingDeleted = del.ids.has(existingId);
    }
  }
  if (
    existing.data &&
    (existingDeleted || !sameLaunchIntroEligibility(existing.data.eligibility as LaunchIntroEligibility, elig.eligibility))
  ) {
    const resaved = await saveLaunchIntroDraft(sb, {
      id: draft.id,
      expectedVersion: draft.version,
      document: draft.document,
      actor: input.actor,
    });
    if (!resaved.ok) return resaved;
    draft = resaved.draft;
  }

  const asDraft = validateLaunchIntroDocument(draft.document, "draft");
  if (!asDraft.ok) return { ok: false, error: asDraft.error, status: 400 };
  const pubDoc = toPublicationDocument(asDraft.document);
  const asPub = validateLaunchIntroDocument(pubDoc, "publication");
  if (!asPub.ok) return { ok: false, error: asPub.error, status: 400 };
  if (launchIntroTotalDurationMs(asPub.document) > LAUNCH_INTRO_TOTAL_MAX_MS) {
    return { ok: false, error: "total_duration_too_long", status: 400 };
  }
  // 진입 감사 IN-5: 화면 가득 그림은 긴 변 1080px 이상
  if (launchIntroLowResFullscreenSceneIds(asPub.document).length > 0) {
    return { ok: false, error: "fullscreen_image_too_small", status: 400 };
  }
  // 진입 감사 목적지: 버튼이 이벤트로 가면 그 이벤트가 있고 지금 보이는지 게시 때 확인 (팝업 G-7 과 같은 조회)
  const ctaEventIds = asPub.document.scenes
    .map((sc) => (sc.cta?.action.type === "route" ? extractEventIdFromHref(sc.cta.action.path) : null))
    .filter((id): id is string => Boolean(id));
  if (ctaEventIds.length > 0) {
    const lookups = await loadPopupEventDestinationLookups(sb, ctaEventIds);
    if (ctaEventIds.some((id) => !lookups.get(id)?.visible)) {
      return { ok: false, error: "cta_event_unavailable", status: 400 };
    }
  }

  for (const img of launchIntroDocumentAllRefs(asDraft.document)) {
    if (!img.draftPath) continue;
    const dl = await sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).download(img.draftPath);
    if (dl.error || !dl.data) return { ok: false, error: "draft_image_missing" };
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (sha !== img.sha256 || bytes.length !== img.bytes) return { ok: false, error: "draft_image_sha_mismatch" };
    // Publish authority re-derives what the bytes are; the document's claims are never trusted alone.
    const checked = inspectLaunchIntroAsset(bytes);
    if (!checked.ok || checked.mime !== img.mime) return { ok: false, error: `asset_rejected: ${checked.ok ? "mime_mismatch" : checked.error}` };
    const pubPath = launchIntroPublicAssetPath(img.sha256, img.mime);
    const up = await sb.storage.from(LAUNCH_INTRO_PUBLIC_BUCKET).upload(pubPath, bytes, {
      contentType: img.mime,
      cacheControl: "31536000",
      upsert: false,
    });
    if (up.error && !/exists|duplicate/i.test(up.error.message)) {
      return { ok: false, error: `asset_copy_failed: ${dbErrorCode("save_failed", "[server]", up.error)}` };
    }
  }

  const { data, error } = await sb.rpc("launch_intro_publish", {
    p_draft_id: draft.id,
    p_draft_version: draft.version,
    p_document: asPub.document,
    p_assets: launchIntroDocumentAssets(asPub.document),
    p_eligibility: elig.eligibility,
    p_actor: input.actor,
  });
  if (error) return { ok: false, error: dbErrorCode("save_failed", "[server]", error) };
  const row = (Array.isArray(data) ? data[0] : data) as
    | { publication_id: string; revision: number; state: LaunchIntroLiveState }
    | undefined;
  if (!row?.publication_id) return { ok: false, error: "publish_failed" };
  return {
    ok: true,
    live: {
      publication_id: row.publication_id,
      state: row.state,
      revision: Number(row.revision),
      updated_at: new Date().toISOString(),
    },
  };
}

export type LaunchIntroStateAction = "pause" | "resume" | "unpublish" | "reactivate";

/** LIVE STATE MACHINE (contract §7). Rejected transitions → 409. */
export async function setLaunchIntroLiveState(
  sb: Sb,
  input: { action: LaunchIntroStateAction; publicationId: string | null; actor: string | null }
): Promise<Result<object>> {
  /**
   * 광고 감사 I-3: 다시 Live 로 올리는 동작(재게시·재개)도 게시와 같은 「인트로 전체 최대 5초」(Owner 2026-10-02).
   * 5초 규칙 전에 만든 게시본은 그대로 두고, Live 로 다시 올리는 것만 막는다.
   */
  if (input.action === "reactivate" || input.action === "resume") {
    let pubId = input.publicationId;
    if (input.action === "resume") {
      const live = await loadLaunchIntroLive(sb);
      if (!live.ok) return live;
      pubId = live.live.publication_id;
    }
    if (pubId) {
      const pub = await loadLaunchIntroPublication(sb, pubId);
      if (!pub.ok) return pub;
      if (pub.publication && launchIntroTotalDurationMs(pub.publication.document) > LAUNCH_INTRO_TOTAL_MAX_MS) {
        return { ok: false, error: "total_duration_too_long", status: 400 };
      }
      // 진입 감사 IN-5: 다시 Live 로 올릴 때도 화면 가득 그림 해상도 규칙
      if (pub.publication && launchIntroLowResFullscreenSceneIds(pub.publication.document).length > 0) {
        return { ok: false, error: "fullscreen_image_too_small", status: 400 };
      }
      // 진입 감사 IN-7: 삭제한 게시본은 다시 게시·재개하지 않는다
      const del = await loadDeletedLaunchIntroPublicationIds(sb, [pubId]);
      if (!del.ok) return del;
      if (del.ids.has(pubId)) return { ok: false, error: "publication_deleted", status: 409 };
    }
  }
  const { error } = await sb.rpc("launch_intro_set_state", {
    p_action: input.action,
    p_publication_id: input.publicationId,
    p_actor: input.actor,
  });
  if (error) {
    if (/transition_rejected/.test(error.message)) return { ok: false, error: "transition_rejected", status: 409 };
    if (/publication_not_found/.test(error.message)) return { ok: false, error: "publication_not_found", status: 404 };
    return { ok: false, error: dbErrorCode("save_failed", "[server]", error) };
  }
  return { ok: true };
}

/**
 * 인트로 남은 일 §4-6 (2026-11-30 · Owner 「결정 사항은 일반적인 권장사항으로 진행」): 올리다 멈춘 초안 정리.
 * 브라우저가 초안을 올린 뒤 마무리·저장 전에 실패하거나 창을 닫으면 서버가 모르는 초안이 `launch-intro-drafts/draft/` 에 남는다.
 * 24시간이 지났고(작업 중인 관리자 보호 — 채팅 영상 고아 정리와 같은 값) 웹 인트로 초안 문서(`launch_intro_drafts`)가 가리키지 않는
 * 파일만 고른다. 1회 최대 200개. 목록·문서를 읽지 못하면 빈 목록(지우지 않음).
 */
export const LAUNCH_INTRO_DRAFT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
export const LAUNCH_INTRO_DRAFT_ORPHAN_BATCH = 200;

export async function collectLaunchIntroOrphanDrafts(sb: Sb, nowMs: number): Promise<{ ok: boolean; paths: string[] }> {
  const listed = await sb.storage
    .from(LAUNCH_INTRO_DRAFT_BUCKET)
    .list("draft", { limit: 1000, sortBy: { column: "created_at", order: "asc" } });
  if (listed.error) return { ok: false, paths: [] };
  const drafts = await sb.from("launch_intro_drafts").select("document");
  if (drafts.error) return { ok: false, paths: [] };
  const referenced = new Set<string>();
  for (const row of (drafts.data ?? []) as { document?: unknown }[]) {
    try {
      for (const p of launchIntroDraftPaths(row.document as LaunchIntroDocument)) referenced.add(p);
    } catch {
      /* 모양이 어긋난 문서(옛 구조 등) — 아래 글자 검사로 보수적으로 지킨다 */
    }
    // 재감사: 문서 어디에든 나오는 초안 경로는 「쓰는 중」으로 본다(구조가 달라도 지우지 않음 · 정리를 영원히 막지도 않음)
    let text = "";
    try {
      text = JSON.stringify(row.document ?? null);
    } catch {
      return { ok: false, paths: [] };
    }
    for (const m of text.matchAll(/draft\/[0-9a-f-]{36}\.(?:png|jpg|webp|gif|mp4)/g)) referenced.add(m[0]);
  }
  const paths: string[] = [];
  for (const o of (listed.data ?? []) as { name?: string; created_at?: string | null }[]) {
    if (!o.name || !o.created_at) continue;
    const at = Date.parse(o.created_at);
    if (!Number.isFinite(at) || nowMs - at < LAUNCH_INTRO_DRAFT_ORPHAN_GRACE_MS) continue;
    const path = `draft/${o.name}`;
    if (referenced.has(path)) continue;
    paths.push(path);
    if (paths.length >= LAUNCH_INTRO_DRAFT_ORPHAN_BATCH) break;
  }
  return { ok: true, paths };
}
