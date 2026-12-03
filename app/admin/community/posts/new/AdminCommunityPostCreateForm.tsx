"use client";

/**
 * 정보 공유 › 게시글 › 글 쓰기 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C1 · §5-3 S3 · §5-4).
 * 제목·주제·본문·사진(끌어서 순서·최대 30장)·동네·질문 표시·「공지로 올리기」·「상단 고정」 → 하단 고정 「취소 · 게시」(주요 L1).
 * 서버 `/api/admin/community/engine/posts/create` 는 공지 작성과 같은 규칙(운영팀 작성자 · 회원 글과 같은 피드 노출 칸 · 고정 DB 함수).
 * 게시하면 새 글 상세로 간다 (목록 필터는 returnTo 로 유지).
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useAdminMe } from "@/hooks/useAdminMe";
import { CommunityActionSheet, communityDetailHref } from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { readAdminReturnToFromSearch } from "@/lib/admin/admin-operation-return-context";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import {
  COMMUNITY_POSTS_LIST_PATH,
  communityJsonFetch,
  communityPostErrorText,
  manilaLocalInputToUtcIso,
  toCommunitySheetResult,
  useCommunityTopicOptions,
} from "@/components/admin/community/posts/community-post-admin-shared";
import { CommunityPostPhotoStrip } from "@/components/admin/community/posts/CommunityPostPhotoStrip";
import {
  CommunityPostLocationField,
  type CommunityPostLocationPick,
} from "@/components/admin/community/posts/CommunityPostLocationField";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

const FIELD =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] text-sam-fg outline-none focus:border-sam-primary disabled:opacity-60";

type CreateResponse = { post?: { id?: string }; pin?: { ok: boolean; error?: string } };

export function AdminCommunityPostCreateForm() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const sp = useSearchParams();
  const backHref = readAdminReturnToFromSearch(sp) ?? COMMUNITY_POSTS_LIST_PATH;
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const noPermTitle = canContent ? undefined : t("admin_community_comments_no_perm");
  const { topics } = useCommunityTopicOptions();
  const activeTopics = useMemo(() => topics.filter((x) => x.is_active), [topics]);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [topicId, setTopicId] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [location, setLocation] = useState<CommunityPostLocationPick | null>(null);
  const [isQuestion, setIsQuestion] = useState(false);
  /** 「공지로 올리기」 체크 (결과 안내 state 가 아니다 — 이름 규칙상 `…Notice` 를 피한다) */
  const [noticeChecked, setNoticeChecked] = useState(false);
  const [noticeStarts, setNoticeStarts] = useState("");
  const [noticeEnds, setNoticeEnds] = useState("");
  const [pin, setPin] = useState(false);
  const [pinScope, setPinScope] = useState<"feed" | "topic">("feed");
  const [pinUntil, setPinUntil] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (화면 자체 결과 배너 없음) */
  const notifyResult = useAdminResultToast(ko);
  /** 게시는 됐지만 고정이 실패한 글 — 상세 링크만 남기고 다시 게시하지 못하게 */
  const [createdId, setCreatedId] = useState<string | null>(null);

  const topic = topics.find((x) => x.id === topicId);
  const questionAllowed = topic?.allow_question === true;
  const windowBad =
    noticeChecked && noticeStarts && noticeEnds
      ? (manilaLocalInputToUtcIso(noticeEnds) ?? "") <= (manilaLocalInputToUtcIso(noticeStarts) ?? "")
      : false;
  const ready = Boolean(title.trim() && content.trim() && topic) && !windowBad && !createdId;
  const dirty = Boolean(title || content || topicId || images.length || location || isQuestion || noticeChecked || pin);
  const detailHref = (postId: string) => communityDetailHref(`${COMMUNITY_POSTS_LIST_PATH}/${encodeURIComponent(postId)}`, backHref);

  const submit = async () => {
    const r = await communityJsonFetch<CreateResponse>("/api/admin/community/engine/posts/create", {
      method: "POST",
      body: {
        title: title.trim(),
        content,
        topicId: topic?.id ?? "",
        topicSlug: topic?.slug ?? "",
        images,
        ...(location ? { locationLguId: location.lguId } : {}),
        isQuestion: questionAllowed && isQuestion,
        isNotice: noticeChecked,
        ...(noticeChecked
          ? {
              startsAt: noticeStarts ? manilaLocalInputToUtcIso(noticeStarts) : null,
              endsAt: noticeEnds ? manilaLocalInputToUtcIso(noticeEnds) : null,
            }
          : {}),
        ...(pin ? { pin: { scope: pinScope, until: pinUntil ? manilaLocalInputToUtcIso(pinUntil) : null } } : {}),
      },
    });
    if (r.ok) {
      const newId = String(r.json.post?.id ?? "");
      if (r.json.pin && r.json.pin.ok === false) {
        setCreatedId(newId || null);
        notifyResult({ ok: false, code: t("admin_info_share_e_create_pin_failed", { error: communityPostErrorText(r.json.pin.error, language) }) });
        return { ok: true as const };
      }
      if (newId) router.replace(detailHref(newId));
      return { ok: true as const };
    }
    return toCommunitySheetResult(r, language);
  };

  return (
    <div className="space-y-3 pb-4" data-community-post-create="1">
      <Link href={backHref} className="inline-block text-[13px] font-medium text-sam-muted hover:text-sam-fg hover:underline">
        {t("admin_community_post_detail_back_to_list")}
      </Link>
      <AdminPageHeader titleKey="admin_info_share_e_create_title" descriptionKey="admin_info_share_e_create_desc" />
      {createdId ? (
        <Link href={detailHref(createdId)} className="inline-block text-[13px] text-sam-info hover:underline">
          {t("admin_info_share_e_create_open_post")}
        </Link>
      ) : null}

      <div className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-sam-muted">{t("admin_community_notices_field_title")}</span>
          <input className={FIELD} value={title} disabled={!canContent} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-sam-muted">{t("admin_community_notices_field_category")}</span>
          <select
            className={FIELD}
            value={topicId}
            disabled={!canContent}
            onChange={(e) => {
              setTopicId(e.target.value);
              if (!topics.find((x) => x.id === e.target.value)?.allow_question) setIsQuestion(false);
              if (!e.target.value) setPinScope("feed");
            }}
          >
            <option value="">{t("admin_community_notices_select_category")}</option>
            {activeTopics.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[12px] font-medium text-sam-muted">{t("admin_community_notices_field_body")}</span>
          <textarea className={`${FIELD} min-h-[220px]`} value={content} disabled={!canContent} onChange={(e) => setContent(e.target.value)} />
        </label>
        <CommunityPostPhotoStrip images={images} onChange={setImages} disabled={!canContent || sheetOpen} />
        <CommunityPostLocationField
          currentLabel={null}
          picked={location}
          onPick={setLocation}
          onClear={() => setLocation(null)}
          disabled={!canContent || sheetOpen}
        />
        <label className="flex items-center gap-2 text-[13px] text-sam-fg">
          <input
            type="checkbox"
            checked={isQuestion}
            disabled={!canContent || !questionAllowed}
            onChange={(e) => setIsQuestion(e.target.checked)}
          />
          {t("admin_info_share_e_question_label")}
          <span className="text-[12px] text-sam-muted">
            {topic && !questionAllowed ? t("admin_info_share_e_question_not_allowed") : t("admin_info_share_e_question_hint")}
          </span>
        </label>

        <fieldset className="space-y-2 rounded-ui-rect border border-sam-border p-2 text-[13px]">
          <label className="flex items-center gap-2 font-semibold text-sam-fg">
            <input type="checkbox" checked={noticeChecked} disabled={!canContent} onChange={(e) => setNoticeChecked(e.target.checked)} />
            {t("admin_info_share_e_notice_start")}
          </label>
          {noticeChecked ? (
            <div className="grid gap-2 pl-5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sam-muted">{t("admin_community_notices_field_starts")}</span>
                <input type="datetime-local" className={FIELD} value={noticeStarts} onChange={(e) => setNoticeStarts(e.target.value)} />
                <span className="sam-text-xxs text-sam-muted">{t("admin_community_notices_starts_hint")}</span>
              </label>
              <label className="block space-y-1">
                <span className="text-sam-muted">{t("admin_community_notices_field_ends")}</span>
                <input type="datetime-local" className={FIELD} value={noticeEnds} onChange={(e) => setNoticeEnds(e.target.value)} />
                <span className="sam-text-xxs text-sam-muted">{t("admin_community_notices_ends_hint")}</span>
              </label>
              {windowBad ? <p className="text-[12px] text-sam-danger sm:col-span-2">{t("admin_community_notices_window_invalid")}</p> : null}
            </div>
          ) : null}
        </fieldset>

        <fieldset className="space-y-2 rounded-ui-rect border border-sam-border p-2 text-[13px]">
          <label className="flex items-center gap-2 font-semibold text-sam-fg">
            <input type="checkbox" checked={pin} disabled={!canContent} onChange={(e) => setPin(e.target.checked)} />
            {t("admin_info_share_e_pin_label")}
          </label>
          {pin ? (
            <div className="space-y-2 pl-5">
              <label className="flex items-center gap-2">
                <input type="radio" name="create-pin-scope" checked={pinScope === "feed"} onChange={() => setPinScope("feed")} />
                {t("admin_community_post_detail_pin_scope_feed")}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="create-pin-scope"
                  checked={pinScope === "topic"}
                  disabled={!topic}
                  onChange={() => setPinScope("topic")}
                />
                {t("admin_community_post_detail_pin_scope_topic", { topic: topic?.name ?? "—" })}
              </label>
              <label className="block space-y-1">
                <span className="text-sam-muted">{t("admin_community_post_detail_pin_until")}</span>
                <input type="datetime-local" className={FIELD} value={pinUntil} onChange={(e) => setPinUntil(e.target.value)} />
              </label>
            </div>
          ) : null}
        </fieldset>

        <div
          className="sticky bottom-0 z-10 -mx-1 flex items-center justify-between gap-2 border-t border-sam-border bg-sam-surface px-1 py-2"
          data-community-post-create-footer="1"
        >
          <AdminActionButton variant="neutral" disabled={sheetOpen} onClick={() => router.push(backHref)}>
            {t("admin_community_post_detail_edit_cancel")}
          </AdminActionButton>
          <span className="text-[12px] text-sam-muted">{dirty ? t("admin_community_postd_unsaved") : ""}</span>
          <AdminActionButton
            variant="primary"
            disabled={!canContent || !ready || sheetOpen}
            title={noPermTitle}
            onClick={() => setSheetOpen(true)}
            data-community-post-create-publish="1"
          >
            {t("admin_info_share_e_create_publish")}
          </AdminActionButton>
        </div>
      </div>

      {sheetOpen ? (
        <CommunityActionSheet
          title={t("admin_info_share_e_create_sheet_title")}
          rows={[
            { label: t("admin_community_notices_col_title"), value: title.trim() || "—" },
            { label: t("admin_community_notices_col_category"), value: topic?.name ?? "—" },
            { label: t("admin_info_share_e_field_photos"), value: String(images.length) },
            { label: t("admin_info_share_e_field_location"), value: location?.name ?? t("admin_info_share_e_location_none") },
            {
              label: t("admin_info_share_e_create_row_notice"),
              value: noticeChecked ? t("admin_info_share_e_yes") : t("admin_info_share_e_no"),
            },
            {
              label: t("admin_info_share_e_create_row_pin"),
              value: pin
                ? pinScope === "feed"
                  ? t("admin_community_post_detail_pin_scope_feed")
                  : t("admin_community_post_detail_pin_scope_topic", { topic: topic?.name ?? "—" })
                : t("admin_info_share_e_no"),
            },
          ]}
          notice={t("admin_info_share_e_create_sheet_notice")}
          reason={null}
          ready={ready}
          confirmLabel={t("admin_info_share_e_create_publish")}
          onSubmit={() => submit()}
          onClose={() => setSheetOpen(false)}
          onSettled={(k) => {
            setSheetOpen(false);
            if (k !== "done") notifyResult({ ok: false, code: communityPostErrorText(k === "stale" ? "conflict" : "not_found", language) });
          }}
        />
      ) : null}
    </div>
  );
}
