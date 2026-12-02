"use client";

/**
 * 게시글 수정 이력 (설계 §C-6 · §E-3). API 의 각 행은 그 수정 **전** 값이다.
 * 비교: 이력 i 의 「수정 후」 = 바로 다음(더 최근) 이력의 「수정 전」, 가장 최근 이력은 현재 글.
 * 사진(장수·순서)·동네·질문 표시 변경도 보인다 (3단계 재감사 2) — 이력 칸이 아직 없으면(`fieldsReady=false`) 그 줄은 숨긴다.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";
import { useEffect, useState } from "react";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { communityBlocksToText } from "@/components/admin/community/posts/CommunityPostBlocksEditor";
import { communityJsonFetch } from "@/components/admin/community/posts/community-post-admin-shared";

type Revision = {
  id: string | number;
  editor_role?: string | null;
  editor_label?: string | null;
  title?: string | null;
  content?: string | null;
  content_blocks?: unknown;
  topic_slug?: string | null;
  reason?: string | null;
  created_at: string;
  images?: unknown;
  /** 이 이력 행이 사진·동네·질문 칸을 기록했는가 (마이그레이션 적용 전 행 = false → 그 줄은 숨김) */
  extra_fields_recorded?: boolean | null;
  location_id?: string | null;
  region_label?: string | null;
  is_question?: boolean | null;
};

export type RevisionSnapshot = {
  title: string;
  content: string;
  content_blocks: unknown;
  topic_slug: string;
  /** 사진 순서 (`community_posts.images`) */
  images?: unknown;
  region_label?: string | null;
  is_question?: boolean | null;
};

function imageList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()) : [];
}

const ROLE: Record<string, { labelKey: MessageKey; tone: "neutral" | "progress" | "warning" }> = {
  admin: { labelKey: "admin_community_postrev_role_admin", tone: "warning" },
  author: { labelKey: "admin_community_postrev_role_author", tone: "neutral" },
  member: { labelKey: "admin_community_postrev_role_author", tone: "neutral" },
  system: { labelKey: "admin_community_postrev_role_system", tone: "progress" },
};

function bodyText(s: { content?: string | null; content_blocks?: unknown }, lang: string): string {
  const blocks = communityBlocksToText(s.content_blocks, lang);
  return blocks || String(s.content ?? "");
}

/** 사진 비교 문장 — 「n장」 + 순서만 바뀌었으면 「순서 변경」 */
export function revisionPhotoSummary(
  before: unknown,
  after: unknown,
  t: (k: MessageKey, p?: Record<string, string | number>) => string
): { before: string; after: string } {
  const b = imageList(before);
  const a = imageList(after);
  const n = (x: number) => t("admin_info_share_rev_photos_n", { n: x });
  if (b.length === a.length && b.every((u, i) => u === a[i])) return { before: n(b.length), after: n(a.length) };
  const sameSet = b.length === a.length && b.every((u) => a.includes(u));
  if (sameSet) return { before: n(b.length), after: `${n(a.length)} · ${t("admin_info_share_rev_photos_reordered")}` };
  const added = a.filter((u) => !b.includes(u)).length;
  const removed = b.filter((u) => !a.includes(u)).length;
  return { before: n(b.length), after: `${n(a.length)} · ${t("admin_info_share_rev_photos_changed", { added, removed })}` };
}

function CompareRow({ label, before, after }: { label: string; before: string; after: string }) {
  const { t } = useI18n();
  const same = before === after;
  return (
    <div className="space-y-1">
      <p className="text-[12px] font-semibold text-sam-muted">
        {label} {same ? <span className="font-normal">{t("admin_community_postrev_unchanged")}</span> : null}
      </p>
      {same ? null : (
        <div className="grid gap-2 md:grid-cols-2">
          <div className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft p-2">
            <p className="mb-1 text-[12px] font-semibold text-sam-danger">{t("admin_community_postrev_before")}</p>
            <p className="max-h-60 overflow-auto whitespace-pre-wrap text-[13px] text-sam-fg">{before || "—"}</p>
          </div>
          <div className="rounded-ui-rect border border-sam-success bg-sam-success-soft p-2">
            <p className="mb-1 text-[12px] font-semibold text-sam-success">{t("admin_community_postrev_after")}</p>
            <p className="max-h-60 overflow-auto whitespace-pre-wrap text-[13px] text-sam-fg">{after || "—"}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function CommunityPostRevisionsTab({
  postId,
  current,
  topicNameOf,
  reloadKey,
}: {
  postId: string;
  current: RevisionSnapshot;
  topicNameOf: (slug: string) => string;
  reloadKey: number;
}) {
  const { t, language } = useI18n();
  const [rows, setRows] = useState<Revision[] | null>(null);
  const [fieldsReady, setFieldsReady] = useState(false);
  const [err, setErr] = useState<{ code: string; status: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancel = false;
    setRows(null);
    setErr(null);
    void (async () => {
      const r = await communityJsonFetch<{ revisions?: Revision[]; fieldsReady?: boolean }>(
        `/api/admin/community/engine/posts/${encodeURIComponent(postId)}/revisions?limit=100`
      );
      if (cancel) return;
      if (!r.ok) setErr({ code: r.code, status: r.status });
      else {
        setRows(r.json.revisions ?? []);
        setFieldsReady(r.json.fieldsReady === true);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [postId, reloadKey, retry]);

  if (err) return <AdminErrorState ko code={err.code} httpStatus={err.status} onRetry={() => setRetry((n) => n + 1)} />;
  if (!rows) return <AdminLoadingState ko />;
  if (rows.length === 0) return <AdminEmptyState ko message={t("admin_community_postrev_empty")} />;

  return (
    <ol className="space-y-2" data-community-post-revisions="1">
      {rows.map((rev, i) => {
        const key = String(rev.id);
        const after: RevisionSnapshot =
          i === 0
            ? current
            : {
                title: String(rows[i - 1].title ?? ""),
                content: String(rows[i - 1].content ?? ""),
                content_blocks: rows[i - 1].content_blocks,
                topic_slug: String(rows[i - 1].topic_slug ?? ""),
                images: rows[i - 1].images,
                region_label: rows[i - 1].region_label ?? null,
                is_question: rows[i - 1].is_question ?? null,
              };
        const photos = revisionPhotoSummary(rev.images, after.images, t);
        const questionLabel = (v: boolean | null | undefined) =>
          v === true ? t("admin_info_share_rev_question_on") : t("admin_info_share_rev_question_off");
        const role = ROLE[String(rev.editor_role ?? "system")] ?? ROLE.system;
        const isOpen = open === key;
        return (
          <li key={key} className="rounded-ui-rect border border-sam-border bg-sam-surface">
            <AdminListItemButton
              selected={isOpen}
              className="px-3 text-[13px]"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : key)}
            >
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <AdminToneBadge tone={role.tone}>{t(role.labelKey)}</AdminToneBadge>
                  <span className="font-medium text-sam-fg">{rev.editor_label?.trim() || t("admin_community_postrev_no_record")}</span>
                  {rev.reason ? <span className="text-sam-muted">{t("admin_community_kit_reason", { reason: rev.reason })}</span> : null}
                </span>
                <span className="text-sam-muted">
                  {formatAdminManilaDateTime(rev.created_at)} PHT · {isOpen ? t("admin_community_postrev_collapse") : t("admin_community_postrev_compare")}
                </span>
              </span>
            </AdminListItemButton>
            {isOpen ? (
              <div className="space-y-3 border-t border-sam-border-soft px-3 py-3">
                <CompareRow label={t("admin_community_postrev_field_title")} before={String(rev.title ?? "")} after={after.title} />
                <CompareRow
                  label={t("admin_community_postrev_field_category")}
                  before={topicNameOf(String(rev.topic_slug ?? ""))}
                  after={topicNameOf(after.topic_slug)}
                />
                <CompareRow
                  label={t("admin_community_postrev_field_body")}
                  before={bodyText(rev, language)}
                  after={bodyText(after, language)}
                />
                {fieldsReady && rev.extra_fields_recorded === true ? (
                  <>
                    <CompareRow label={t("admin_info_share_rev_field_photos")} before={photos.before} after={photos.after} />
                    <CompareRow
                      label={t("admin_info_share_rev_field_location")}
                      before={String(rev.region_label ?? "").trim()}
                      after={String(after.region_label ?? "").trim()}
                    />
                    <CompareRow
                      label={t("admin_info_share_rev_field_question")}
                      before={questionLabel(rev.is_question)}
                      after={questionLabel(after.is_question)}
                    />
                  </>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
