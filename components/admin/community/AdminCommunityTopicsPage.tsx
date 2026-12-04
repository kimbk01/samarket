"use client";

import Link from "next/link";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import type { CommunitySectionAdminRow } from "@/lib/community-feed/types";
import type { CommunityTopicAdminRow } from "@/lib/community-topics/server";
import { normalizeFeedSlug, normalizeSectionSlug } from "@/lib/community-feed/constants";
import type { CommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";
import {
  COMMUNITY_FEED_LIST_SKINS,
  normalizeCommunityFeedListSkin,
} from "@/lib/community-feed/topic-feed-skin";
import { topicBelongsToPhilifeNeighborhoodSection } from "@/lib/neighborhood/philife-topic-slug-rules";
import type { CommunityTopicContentStats } from "@/lib/community-topics/admin-topic-content-stats";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminSwitch } from "@/components/admin/ui/AdminSwitch";
import { useAdminMe } from "@/hooks/useAdminMe";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { infoShareAppCacheBanner } from "@/lib/admin/community-admin/info-share-app-cache-banner";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

/** 저장·삭제 응답이 409 `stale` 인가 (다른 관리자가 먼저 바꿈) */
function isStale(res: Response, j: { error?: unknown }): boolean {
  return res.status === 409 && j.error === "stale";
}

/** 카테고리 API 오류 → 운영자 문구 (원시 오류 노출 금지) */
function topicErrorText(code: unknown, tr: (key: MessageKey) => string, ko: boolean): string {
  const c = typeof code === "string" ? code : "";
  if (c === "slug_duplicate_in_section") return tr("admin_topics_err_slug_duplicate");
  if (c === "topic_has_posts") return tr("admin_topics_err_has_posts");
  if (c === "invalid_name") return tr("admin_topics_err_invalid_name");
  if (c === "invalid_slug") return tr("admin_topics_err_invalid_slug");
  if (c === "not_found") return tr("admin_topics_err_not_found");
  if (c === "forbidden" || c === "forbidden_permission") return tr("admin_topics_err_no_permission");
  return adminOperatorErrorMessage(c, ko);
}

const ADMIN_TOPIC_SKIN_I18N: Record<CommunityFeedListSkin, `admin_topics_skin_${CommunityFeedListSkin}`> = {
  compact_media: "admin_topics_skin_compact_media",
  compact_media_left: "admin_topics_skin_compact_media_left",
  text_primary: "admin_topics_skin_text_primary",
  location_pin: "admin_topics_skin_location_pin",
  hashtags_below: "admin_topics_skin_hashtags_below",
};

/**
 * App 2-tier Community IA — 운영자에게는 「주제(content topics)」만 노출한다.
 * 인기/추천 정렬 시드(is_feed_sort) 주제는 이 화면에서 만들 수 없고 목록에도 나오지 않는다.
 */
const DEFAULT_FEED_LIST_SKIN: CommunityFeedListSkin = "compact_media";

export function AdminCommunityTopicsPage({
  sections,
  topics: initial,
  philifeNeighborhoodSectionSlug,
  topicStatsBySlug = {},
  loadError = null,
}: {
  sections: CommunitySectionAdminRow[];
  topics: CommunityTopicAdminRow[];
  philifeNeighborhoodSectionSlug: string;
  topicStatsBySlug?: Record<string, CommunityTopicContentStats>;
  /** 서버 조회 실패 코드 — 「카테고리 없음」과 구분 */
  loadError?: string | null;
}) {
  const router = useRouter();
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  // 권한 로딩 중·권한 없음 = 버튼 비활성 (정보 공유 설계 §4-5 E3 · 접근 표 `/admin/community` = community("content"))
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const noPermTitle = canContent ? undefined : tr("admin_info_share_c_no_perm_content");
  const [topics, setTopics] = useState(initial);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(
    loadError ? { code: loadError, status: 500 } : null
  );
  const [busy, setBusy] = useState(false);
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (화면 자체 결과 배너 없음) */
  const notifyResult = useAdminResultToast(ko);
  const fail = (code: unknown) =>
    notifyResult({
      ok: false,
      code: topicErrorText(code, tr, ko),
    });
  /** 409 — 노란 배너 + 최신 목록 다시 불러오기 */
  const stale = async () => {
    notifyResult({ ok: true, tone: "warning", message: tr("admin_info_share_c_stale_reloaded") });
    setEdit(null);
    await refresh();
  };
  const defaultPhilifeSectionId = useMemo(
    () =>
      sections.find((s) => normalizeSectionSlug(s.slug) === normalizeSectionSlug(philifeNeighborhoodSectionSlug))?.id ??
      sections[0]?.id ??
      "",
    [sections, philifeNeighborhoodSectionSlug]
  );

  const [name, setName] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [isVisible, setIsVisible] = useState(true);
  /** 질문 허용 — 새 주제 기본 꺼짐 (정보 공유 6단계 F1 · 예전에는 무조건 켜짐) */
  const [allowQuestion, setAllowQuestion] = useState(false);
  const [feedListSkin, setFeedListSkin] = useState<CommunityFeedListSkin>(DEFAULT_FEED_LIST_SKIN);
  const [edit, setEdit] = useState<CommunityTopicAdminRow | null>(null);

  const contentTopics = useMemo(
    () =>
      topics
        .filter((t) => {
          if (!topicBelongsToPhilifeNeighborhoodSection(t.section_slug, philifeNeighborhoodSectionSlug)) {
            return false;
          }
          if (t.is_feed_sort) return false;
          return true;
        })
        .slice()
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)),
    [topics, philifeNeighborhoodSectionSlug]
  );

  useEffect(() => {
    if (!edit) return;
    const stillContentTopic = contentTopics.some((t) => t.id === edit.id);
    if (!stillContentTopic) setEdit(null);
  }, [contentTopics, edit]);

  async function refresh() {
    const res = await fetch("/api/admin/community/topics", { credentials: "include", cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; topics?: unknown };
    if (j.ok && Array.isArray(j.topics)) {
      setTopics(j.topics as CommunityTopicAdminRow[]);
      setLoadErr(null);
    } else {
      // 실패해도 직전 목록은 지우지 않는다 (§8-5) — 오류 상태로 알린다
      setLoadErr({ code: typeof j.error === "string" && j.error ? j.error : "load_failed", status: res.status });
    }
    router.refresh();
  }

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!defaultPhilifeSectionId) {
      notifyResult({ ok: false, code: tr("admin_topics_alert_select_section") });
      return;
    }
    const finalSlug = normalizeFeedSlug(name) || normalizeFeedSlug(nameEn);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/community/topics", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section_id: defaultPhilifeSectionId,
          name,
          name_en: nameEn.trim() || null,
          slug: finalSlug,
          sort_order: sortOrder,
          is_active: isActive,
          is_visible: isVisible,
          is_feed_sort: false,
          feed_sort_mode: null,
          allow_question: allowQuestion,
          color: null,
          feed_list_skin: feedListSkin,
        }),
      });
      const j = await res.json();
      if (!j.ok) {
        fail(j.error);
        return;
      }
      notifyResult(infoShareAppCacheBanner(tr("admin_community_topics_added", { name: name.trim() }), j.app_cache, tr));
      setName("");
      setNameEn("");
      setSortOrder(0);
      setIsActive(true);
      setIsVisible(true);
      setAllowQuestion(false);
      setFeedListSkin(DEFAULT_FEED_LIST_SKIN);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!edit) return;
    // CTA 표준 §C-0-2: 주제 수정 저장 = L1 확인 (앱 피드·글쓰기에 바로 반영 · 정보 공유 단독 운영 2단계)
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: tr("admin_community_topic_save_confirm_title", { name: edit.name }),
      description: tr("admin_community_topic_save_confirm_desc"),
      confirmLabel: tr("admin_community_post_detail_edit_save"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/community/topics/${edit.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section_id: edit.section_id,
          name: edit.name,
          name_en: edit.name_en,
          slug: edit.slug,
          sort_order: edit.sort_order,
          is_active: edit.is_active,
          is_visible: edit.is_visible,
          is_feed_sort: edit.is_feed_sort,
          feed_sort_mode: edit.feed_sort_mode,
          allow_question: edit.allow_question,
          color: edit.color,
          icon: edit.icon,
          feed_list_skin: edit.feed_list_skin,
          expectedUpdatedAt: edit.updated_at,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (isStale(res, j)) {
        await stale();
        return;
      }
      if (!j.ok) {
        fail(j.error);
        return;
      }
      notifyResult(infoShareAppCacheBanner(tr("admin_info_share_p_saved"), (j as { app_cache?: unknown }).app_cache, tr));
      setEdit(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(topic: CommunityTopicAdminRow) {
    // CTA 표준 §C-0-2: 주제 삭제 = L1 확인 (글이 있으면 서버가 막는다 · 정보 공유 설계 §5-4 E8)
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("communityTaxonomyDelete"),
      ko,
      title: tr("admin_topics_confirm_delete"),
      description: tr("admin_community_topics_delete_desc", { name: topic.name }),
      confirmLabel: tr("admin_community_topics_delete_btn"),
      destructive: true,
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/community/topics/${topic.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: topic.updated_at }),
      });
      const j = await res.json().catch(() => ({}));
      if (isStale(res, j)) {
        await stale();
        return;
      }
      if (!j.ok) {
        fail(j.error);
        return;
      }
      notifyResult(infoShareAppCacheBanner(tr("admin_community_topics_deleted"), (j as { app_cache?: unknown }).app_cache, tr));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  function fullBody(row: CommunityTopicAdminRow) {
    return {
      section_id: row.section_id,
      name: row.name,
      name_en: row.name_en,
      slug: row.slug,
      sort_order: row.sort_order,
      is_active: row.is_active,
      is_visible: row.is_visible,
      is_feed_sort: row.is_feed_sort,
      feed_sort_mode: row.feed_sort_mode,
      allow_question: row.allow_question,
      color: row.color,
      icon: row.icon,
      feed_list_skin: row.feed_list_skin,
    };
  }

  /** 사용 중지(disable · L1 확인) / 다시 사용 */
  async function toggleActive(topic: CommunityTopicAdminRow) {
    const next = !topic.is_active;
    if (!next) {
      const confirmed = await confirmAdminAction({
        level: adminActionLevel("disable"),
        ko,
        title: tr("admin_community_topics_disable_title", { name: topic.name }),
        description: tr("admin_community_topics_disable_desc"),
        confirmLabel: tr("admin_community_topics_disable_btn"),
        destructive: true,
      });
      if (!confirmed.ok) return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/community/topics/${topic.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fullBody(topic), is_active: next, expectedUpdatedAt: topic.updated_at }),
      });
      const j = await res.json().catch(() => ({}));
      if (isStale(res, j)) {
        await stale();
        return;
      }
      if (!j.ok) {
        fail(j.error);
        return;
      }
      notifyResult(
        infoShareAppCacheBanner(
          next ? tr("admin_community_topics_enabled", { name: topic.name }) : tr("admin_community_topics_disabled", { name: topic.name }),
          (j as { app_cache?: unknown }).app_cache,
          tr
        )
      );
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * 목록 줄 바로 켜기·끄기 — 「앱에 보임」「질문 허용」 (시안 §4-11 · 재감사 2026-12-03).
   * 주제 수정 저장과 같은 L1 확인 · `expectedUpdatedAt` 409 · 앱 캐시 비우기 결과 배너.
   */
  async function toggleField(topic: CommunityTopicAdminRow, field: "is_visible" | "allow_question", next: boolean) {
    const fieldLabel = tr(field === "is_visible" ? "admin_topics_col_display" : "admin_info_share_p_question_allow");
    const valueLabel = tr(next ? "admin_info_share_p_value_on" : "admin_info_share_p_value_off");
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: tr("admin_info_share_p_toggle_confirm_title", { name: topic.name, field: fieldLabel, value: valueLabel }),
      description: field === "allow_question" ? tr("admin_info_share_p_question_allow_hint") : tr("admin_community_topic_save_confirm_desc"),
      confirmLabel: tr("admin_community_post_detail_edit_save"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/community/topics/${topic.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fullBody(topic), [field]: next, expectedUpdatedAt: topic.updated_at }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; app_cache?: unknown };
      if (isStale(res, j)) {
        await stale();
        return;
      }
      if (!j.ok) {
        fail(j.error);
        return;
      }
      notifyResult(infoShareAppCacheBanner(tr("admin_info_share_p_saved"), j.app_cache, tr));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function moveSort(topic: CommunityTopicAdminRow, direction: -1 | 1) {
    const sorted = [...contentTopics].sort((a, b) => a.sort_order - b.sort_order);
    const idx = sorted.findIndex((t) => t.id === topic.id);
    const swapWith = sorted[idx + direction];
    if (idx < 0 || !swapWith) return;
    setBusy(true);
    try {
      const aOrder = topic.sort_order;
      const bOrder = swapWith.sort_order;
      const patch = async (row: CommunityTopicAdminRow, sort_order: number) => {
        const res = await fetch(`/api/admin/community/topics/${row.id}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            section_id: row.section_id,
            name: row.name,
            name_en: row.name_en,
            slug: row.slug,
            sort_order,
            is_active: row.is_active,
            is_visible: row.is_visible,
            is_feed_sort: row.is_feed_sort,
            feed_sort_mode: row.feed_sort_mode,
            allow_question: row.allow_question,
            color: row.color,
            icon: row.icon,
            feed_list_skin: row.feed_list_skin,
            expectedUpdatedAt: row.updated_at,
          }),
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; app_cache?: unknown };
        return isStale(res, j) ? { ...j, stale: true } : { ...j, stale: false };
      };
      const j1 = await patch(topic, bOrder);
      const j2 = j1.ok ? await patch(swapWith, aOrder) : j1;
      if (j1.stale || j2.stale) {
        await stale();
        return;
      }
      if (!j1.ok || !j2.ok) {
        fail(!j1.ok ? j1.error : j2.error);
        await refresh();
        return;
      }
      notifyResult(infoShareAppCacheBanner(tr("admin_info_share_p_saved"), j2.app_cache, tr));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-sam-fg">
      <AdminPageHeader
        titleKey="admin_topics_page_title"
        description={tr("admin_topics_header_desc_simple", { section: philifeNeighborhoodSectionSlug })}
        titleClassName="text-[1.5rem] font-bold leading-tight tracking-tight text-sam-fg"
        descriptionClassName="mt-1.5 max-w-3xl font-normal leading-relaxed text-sam-muted sam-text-body-secondary"
      />

      {/* 앱에서 보기 — 앱 정보 공유 피드(`app/(main)/philife/page.tsx`) 새 창 (시안 §4-11 · S9) */}
      <div className="flex justify-end">
        <a
          href="/philife"
          target="_blank"
          rel="noreferrer"
          className="text-[13px] font-medium text-sam-info hover:underline"
          data-info-share-topics-view-in-app="1"
        >
          {tr("admin_info_share_e_view_in_app")}
        </a>
      </div>


      <AdminCard
        title={tr("admin_topics_form_add_content")}
        titleClassName="sam-text-section-title text-sam-fg"
      >
        {sections.length === 0 ? (
          <p className="mb-3 sam-text-body-secondary text-sam-warning">
            {tr("admin_topics_no_sections_before")}
            <a
              href="/admin/community/sections"
              className="font-medium text-sam-primary hover:text-sam-primary-hover hover:underline"
            >
              {tr("admin_topics_no_sections_link")}
            </a>
            {tr("admin_topics_no_sections_after")}
          </p>
        ) : null}
        <form
          onSubmit={onCreate}
          className="flex flex-col gap-3.5 text-sam-fg sam-text-body-secondary"
        >
          <div className="flex flex-wrap items-end gap-2.5 sm:gap-3">
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sam-muted sam-text-helper">{tr("admin_topics_label_topic_name")}</span>
              <input
                className="min-h-10 min-w-[9rem] rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sam-muted sam-text-helper">{tr("admin_topics_label_name_en_simple")}</span>
              <input
                className="min-h-10 min-w-[9rem] rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sam-muted sam-text-helper">{tr("admin_topics_label_skin")}</span>
              <select
                className="min-h-10 min-w-[12rem] rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
                value={feedListSkin}
                onChange={(e) =>
                  setFeedListSkin(normalizeCommunityFeedListSkin(e.target.value))
                }
              >
                {COMMUNITY_FEED_LIST_SKINS.map((skin) => (
                  <option key={skin} value={skin}>
                    {tr(ADMIN_TOPIC_SKIN_I18N[skin])}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sam-muted sam-text-helper">{tr("admin_topics_label_order")}</span>
              <input
                type="number"
                className="h-10 w-20 rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value) || 0)}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 self-end pb-1.5 text-sam-fg sam-text-body-secondary">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              {tr("admin_topics_checkbox_use")}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 self-end pb-1.5 text-sam-fg sam-text-body-secondary">
              <input type="checkbox" checked={isVisible} onChange={(e) => setIsVisible(e.target.checked)} />
              {tr("admin_topics_checkbox_display")}
            </label>
            <label
              className="flex cursor-pointer items-center gap-1.5 self-end pb-1.5 text-sam-fg sam-text-body-secondary"
              title={tr("admin_info_share_p_question_allow_hint")}
            >
              <input
                type="checkbox"
                checked={allowQuestion}
                onChange={(e) => setAllowQuestion(e.target.checked)}
                data-info-share-topic-allow-question="create"
              />
              {tr("admin_info_share_p_question_allow")}
            </label>
            <AdminActionButton type="submit" variant="primary" disabled={busy || !canContent || sections.length === 0} title={noPermTitle} className="self-end">
              {tr("admin_topics_btn_add")}
            </AdminActionButton>
          </div>
          <p className="sam-text-xxs text-sam-muted">
            {tr("admin_info_share_p_question_allow")} — {tr("admin_info_share_p_question_allow_hint")}
          </p>
        </form>
      </AdminCard>

      <AdminCard
        titleClassName="sam-text-section-title text-sam-fg"
        title={tr("admin_topics_list_content")}
      >
        {loadErr ? (
          <div className="mb-3">
            <AdminErrorState ko code={loadErr.code} httpStatus={loadErr.status} onRetry={() => void refresh()} />
          </div>
        ) : null}
        {loadErr && contentTopics.length === 0 ? null : contentTopics.length === 0 ? (
          <p className="sam-text-body-secondary text-sam-muted">{tr("admin_topics_empty_content")}</p>
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[960px] border-collapse text-left text-sam-fg sam-text-body-secondary">
              <thead>
                <tr className="border-b border-sam-border text-sam-meta">
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_order")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_topic_name")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_posts")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_comments")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_reports")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_use")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper">{tr("admin_topics_col_display")}</th>
                  <th className="px-0 py-2.5 pr-2 text-left font-medium sam-text-helper" title={tr("admin_info_share_p_question_allow_hint")}>
                    {tr("admin_info_share_p_question_allow")}
                  </th>
                  <th className="px-0 py-2.5 text-left font-medium sam-text-helper">{tr("admin_topics_col_manage")}</th>
                </tr>
              </thead>
              <tbody>
                {contentTopics.map((topic, topicIndex) => {
                  const slugKey = (topic.slug ?? "").trim().toLowerCase();
                  const stats = topicStatsBySlug[slugKey] ?? {
                    postCount: 0,
                    commentCount: 0,
                    reportCount: 0,
                  };
                  const countLinkClass = "text-sam-primary hover:underline tabular-nums";
                  const postsHref = `/admin/community/posts?topicSlug=${encodeURIComponent(slugKey)}`;
                  const commentsHref = `/admin/community/comments?topicSlug=${encodeURIComponent(slugKey)}`;
                  const reportsHref = `/admin/community/reports?topicSlug=${encodeURIComponent(slugKey)}`;
                  return edit?.id === topic.id ? (
                    <Fragment key={topic.id}>
                    <tr className="border-b border-sam-border-soft bg-sam-warning-soft/40 align-top">
                      <td className="py-2.5 pr-2">
                        <input
                          type="number"
                          className="w-16 rounded border px-1 py-1"
                          value={edit.sort_order}
                          onChange={(e) => setEdit({ ...edit, sort_order: Number(e.target.value) || 0 })}
                        />
                      </td>
                      <td className="py-2.5 pr-2">
                        <div className="flex flex-col gap-1">
                          <input
                            className="w-full rounded border px-1 py-1"
                            value={edit.name}
                            onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                            placeholder={tr("admin_topics_label_topic_name")}
                          />
                          <input
                            className="w-full rounded border px-1 py-1 sam-text-xxs"
                            value={edit.name_en ?? ""}
                            onChange={(e) => setEdit({ ...edit, name_en: e.target.value.trim() || null })}
                            placeholder={tr("admin_topics_label_name_en_simple")}
                          />
                          <select
                            className="min-w-[10rem] rounded border px-1 py-1 text-sam-fg"
                            value={normalizeCommunityFeedListSkin(edit.feed_list_skin)}
                            onChange={(e) =>
                              setEdit({
                                ...edit,
                                feed_list_skin: normalizeCommunityFeedListSkin(e.target.value),
                              })
                            }
                          >
                            {COMMUNITY_FEED_LIST_SKINS.map((s) => (
                              <option key={s} value={s}>
                                {tr(ADMIN_TOPIC_SKIN_I18N[s])}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="py-2.5 pr-2">{stats.postCount}</td>
                      <td className="py-2.5 pr-2">{stats.commentCount}</td>
                      <td className="py-2.5 pr-2">{stats.reportCount}</td>
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={edit.is_active}
                          onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })}
                        />
                      </td>
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={edit.is_visible}
                          onChange={(e) => setEdit({ ...edit, is_visible: e.target.checked })}
                        />
                      </td>
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={edit.allow_question}
                          onChange={(e) => setEdit({ ...edit, allow_question: e.target.checked })}
                          aria-label={tr("admin_info_share_p_question_allow")}
                          data-info-share-topic-allow-question="edit"
                        />
                      </td>
                      <td className="py-2.5">
                        <AdminActionButton variant="secondary" size="sm" disabled={busy || !canContent} title={noPermTitle} className="mr-2" onClick={saveEdit}>
                          {tr("admin_community_post_detail_edit_save")}
                        </AdminActionButton>
                        <AdminActionButton variant="quiet" size="sm" className="h-auto! px-1!" onClick={() => setEdit(null)}>
                          {tr("admin_topics_btn_cancel")}
                        </AdminActionButton>
                      </td>
                    </tr>
                    {/* 행 버튼 2개 이하 — 되돌릴 수 없는 삭제는 수정 중일 때 아래 줄에서만 */}
                    <tr className="border-b border-sam-border-soft bg-sam-warning-soft/40">
                      <td colSpan={9} className="py-2">
                        <span className="flex flex-wrap items-center justify-end gap-2 sam-text-xxs text-sam-muted">
                          {tr("admin_community_topics_delete_hint")}
                          <AdminActionButton variant="danger" size="sm" disabled={busy || !canContent} title={noPermTitle} onClick={() => void removeRow(topic)}>
                            {tr("admin_topics_btn_delete")}
                          </AdminActionButton>
                        </span>
                      </td>
                    </tr>
                    </Fragment>
                  ) : (
                    <tr key={topic.id} className="border-b border-sam-border-soft">
                      <td className="py-2.5 pr-2">
                        <div className="flex items-center gap-1">
                          <span className="tabular-nums">{topic.sort_order}</span>
                          <AdminActionButton
                            variant="quiet"
                            size="sm"
                            disabled={busy || !canContent || topicIndex === 0}
                            title={noPermTitle}
                            aria-label={tr("admin_community_sort_up")}
                            onClick={() => void moveSort(topic, -1)}
                          >
                            {tr("admin_community_sort_up")}
                          </AdminActionButton>
                          <AdminActionButton
                            variant="quiet"
                            size="sm"
                            disabled={busy || !canContent || topicIndex >= contentTopics.length - 1}
                            title={noPermTitle}
                            aria-label={tr("admin_community_sort_down")}
                            onClick={() => void moveSort(topic, 1)}
                          >
                            {tr("admin_community_sort_down")}
                          </AdminActionButton>
                        </div>
                      </td>
                      <td className="py-2.5 pr-2 text-sam-fg">
                        {topic.name}
                        {topic.name_en ? (
                          <span className="ml-1 text-sam-muted sam-text-xxs">· {topic.name_en}</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-2">
                        {stats.postCount > 0 ? (
                          <Link href={postsHref} className={countLinkClass}>
                            {stats.postCount}
                          </Link>
                        ) : (
                          <span className="tabular-nums text-sam-muted">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2">
                        {stats.commentCount > 0 ? (
                          <Link href={commentsHref} className={countLinkClass}>
                            {stats.commentCount}
                          </Link>
                        ) : (
                          <span className="tabular-nums text-sam-muted">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2">
                        {stats.reportCount > 0 ? (
                          <Link href={reportsHref} className={countLinkClass}>
                            {stats.reportCount}
                          </Link>
                        ) : (
                          <span className="tabular-nums text-sam-muted">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2">
                        {topic.is_active
                          ? tr("admin_community_ops_status_active")
                          : tr("admin_community_ops_status_inactive")}
                      </td>
                      <td className="py-2.5 pr-2" data-info-share-topic-visible-value={topic.is_visible ? "on" : "off"}>
                        <AdminSwitch
                          checked={topic.is_visible}
                          disabled={busy || !canContent}
                          label={tr("admin_topics_col_display")}
                          onChange={(next) => void toggleField(topic, "is_visible", next)}
                        />
                      </td>
                      <td className="py-2.5 pr-2" data-info-share-topic-allow-question-value={topic.allow_question ? "on" : "off"}>
                        <AdminSwitch
                          checked={topic.allow_question}
                          disabled={busy || !canContent}
                          label={tr("admin_info_share_p_question_allow")}
                          onChange={(next) => void toggleField(topic, "allow_question", next)}
                        />
                      </td>
                      <td className="py-2.5">
                        <span className="flex flex-wrap gap-1">
                          <AdminActionButton variant="ghost" size="sm" disabled={busy || !canContent} title={noPermTitle} onClick={() => setEdit({ ...topic })}>
                            {tr("admin_topics_btn_edit")}
                          </AdminActionButton>
                          <AdminActionButton variant={topic.is_active ? "warning" : "secondary"} size="sm" disabled={busy || !canContent} title={noPermTitle} onClick={() => void toggleActive(topic)}>
                            {topic.is_active ? tr("admin_community_topics_disable_btn") : tr("admin_community_topics_enable_btn")}
                          </AdminActionButton>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </AdminCard>
    </div>
  );
}
