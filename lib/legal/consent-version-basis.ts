/**
 * 약관 재동의 판정 — 언어와 무관하게 버전 번호 기준 (어드민 감사 마무리 R3 · PR7 · 결정 14,
 * docs/audit/admin-full-audit-2026-12-03.md §15-3).
 *
 * DB 함수 `required_consent_versions` (마이그레이션 `20271204130000_required_consent_versions_version_basis`)
 * 와 **같은 규칙**의 TS 사본 — 어드민 동의 정책 화면과 시험이 쓴다. 규칙을 바꾸면 두 곳을 함께 바꾼다.
 *
 * 1. 종류(terms·privacy)별 게시 문서를 언어 구분 없이 시행 시각 최신순 40행까지 본다.
 * 2. 시행 시각이 지난(또는 없는) 행만 남기고 **버전 번호로 묶는다** — 같은 번호의 ko·en 은 같은 판.
 * 3. 판 순서 = 묶인 행 중 가장 늦은 시행 시각 → 가장 늦은 게시 시각 → 번호(코드값 순 내림차순 —
 *    SQL 은 `e.version collate "C" desc` 라 DB 기본 collation 과 무관하게 같은 순서).
 * 4. 판의 개정 유형 = 그 번호의 **한국어 행 값**(정본·관리자가 실제 고른 값 — 시행 전이어도 게시된 행이면 따름).
 *    한국어 행이 없거나 그 값이 null 인 번호는 묶인 행 값(하나라도 「재동의」면 재동의, 아니면 공지만, 기록 없으면 null)
 *    — SQL `coalesce(ko_requirement = 'reconsent', any_reconsent)` 와 같다.
 *    운영 2026-11-27-* 개인정보 판: ko 「공지만」 + en 예전 기본값 「재동의」 → 공지만 (R3 확인 (2) newly_asked 34 원인).
 * 5. 지금 판 = 1번째 판. 다시 동의 기준 = 가장 최근 「재동의」 판.
 *    유효한 동의 번호 = 지금 판부터 다시 동의 기준 판까지(최신순). 「재동의」 판이 없으면 남은 판 전부.
 *
 * 회원 동의 기록은 번호(`profiles.terms_version`)만 남으므로 언어를 바꿔도 다시 묻지 않는다.
 */
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";

export type ConsentKindBasis = {
  currentVersion: string;
  /** 지금 판의 개정 유형 — null = 개정 유형 열이 아직 없는 DB */
  currentRequirement: "reconsent" | "notice" | null;
  /** 가장 최근 「재동의」 판 번호 — 없으면 null */
  reconsentVersion: string | null;
  /** 아직 유효한 동의 번호 (지금 판이 맨 앞) */
  acceptedVersions: string[];
};

const RECENT_ROWS_PER_KIND = 40;

function ts(v: string | null | undefined): number {
  if (!v) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

function basisForKind(
  docs: readonly AppLegalDocumentRow[],
  kind: "terms" | "privacy",
  nowMs: number,
): ConsentKindBasis | null {
  const recent = docs
    .filter((d) => d.kind === kind && d.status === "published" && String(d.version ?? "").trim())
    .sort((a, b) => {
      // effective_at desc nulls last (DB 와 같음)
      if (!a.effective_at && !b.effective_at) return 0;
      if (!a.effective_at) return 1;
      if (!b.effective_at) return -1;
      return ts(b.effective_at) - ts(a.effective_at);
    })
    .slice(0, RECENT_ROWS_PER_KIND)
    .filter((d) => !d.effective_at || ts(d.effective_at) <= nowMs);

  /** 그 번호의 한국어 게시 행 개정 유형 (시행 여부 무관) */
  const koRequirement = new Map<string, "reconsent" | "notice" | null>();
  for (const d of docs) {
    if (d.kind !== kind || d.status !== "published" || d.locale !== "ko") continue;
    const cr = d.consent_requirement;
    koRequirement.set(String(d.version ?? "").trim(), cr === "reconsent" || cr === "notice" ? cr : null);
  }

  type Edition = { version: string; effAt: number; pubAt: number; reconsent: boolean; notice: boolean };
  const byVersion = new Map<string, Edition>();
  for (const d of recent) {
    const version = String(d.version).trim();
    const e = byVersion.get(version) ?? { version, effAt: 0, pubAt: 0, reconsent: false, notice: false };
    e.effAt = Math.max(e.effAt, ts(d.effective_at));
    e.pubAt = Math.max(e.pubAt, ts(d.published_at));
    if (d.consent_requirement === "reconsent") e.reconsent = true;
    if (d.consent_requirement === "notice") e.notice = true;
    byVersion.set(version, e);
  }
  for (const e of byVersion.values()) {
    const ko = koRequirement.get(e.version);
    // 한국어 행이 없거나 값이 null 이면 묶인 행 값 그대로 (SQL coalesce 와 같음)
    if (ko !== "reconsent" && ko !== "notice") continue;
    e.reconsent = ko === "reconsent";
    e.notice = ko === "notice";
  }
  const editions = [...byVersion.values()].sort((a, b) => {
    if (b.effAt !== a.effAt) return b.effAt - a.effAt;
    if (b.pubAt !== a.pubAt) return b.pubAt - a.pubAt;
    // 코드값 비교 = SQL `collate "C"` (DB 기본 collation 에 기대지 않는다)
    return a.version < b.version ? 1 : a.version > b.version ? -1 : 0;
  });
  const current = editions[0];
  if (!current) return null;
  const baselineIdx = editions.findIndex((e) => e.reconsent);
  const accepted = baselineIdx < 0 ? editions : editions.slice(0, baselineIdx + 1);
  return {
    currentVersion: current.version,
    currentRequirement: current.reconsent ? "reconsent" : current.notice ? "notice" : null,
    reconsentVersion: baselineIdx < 0 ? null : editions[baselineIdx]!.version,
    acceptedVersions: accepted.map((e) => e.version),
  };
}

export function resolveConsentVersionBasis(
  docs: readonly AppLegalDocumentRow[],
  nowMs: number = Date.now(),
): { terms: ConsentKindBasis | null; privacy: ConsentKindBasis | null } {
  return { terms: basisForKind(docs, "terms", nowMs), privacy: basisForKind(docs, "privacy", nowMs) };
}
