"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { dibayConfirm } from "@/components/ui/dibay-overlay";
import { requireLoginAndReload } from "@/lib/auth/require-auth-action";
import { formatRelativeTimeAgo } from "@/lib/i18n/format-relative-time";
import { moimApi, moimErrorKey, moimRoutes } from "@/lib/moim/moim-client-api";
import type { MoimDetailDto } from "@/lib/moim/moim-api-types";
import type { MessageKey } from "@/lib/i18n/messages";
import { MoimJoinSheet } from "@/components/moim/MoimJoinSheet";
import { MoimPostRow } from "@/components/moim/MoimPostRow";
import { MoimScheduleDateBox, formatMoimScheduleCount, formatMoimScheduleShort } from "@/components/moim/moim-schedule-ui";
import { MoimCover, formatMoimCount, moimCls, moimTopicOrCategoryLabel, useMoimBoardLabel } from "@/components/moim/moim-ui";

/**
 * 모임 머리 — 사진(왼쪽 아래 카테고리·동네 태그) · 이름 · 멤버 수 · 가입 방식 · 소개 (공개 페이지 · 시안 U3).
 * 태그는 흰 글자 대신 밝은 pill 위 진한 글자(대비 · D-27 · R3 U3-cover-tag).
 */
export function MoimHeadBlock({ moim, showIntro = true }: { moim: MoimDetailDto; showIntro?: boolean }) {
  const { t, language } = useI18n();
  const sub = [moimTopicOrCategoryLabel(moim, language), moim.cityLabel].filter(Boolean).join(" · ");
  return (
    <div>
      <div className="relative">
        <MoimCover url={moim.coverImageUrl} className="h-[140px] w-full" />
        {sub ? (
          <span className="absolute bottom-2 left-3 max-w-[calc(100%-24px)] truncate rounded-full bg-sam-surface px-2.5 py-1 text-[12px] font-bold text-sam-fg">
            {sub}
          </span>
        ) : null}
      </div>
      <div className="border-b border-sam-border bg-sam-surface px-4 py-3">
        <h1 className="break-words text-[18px] font-bold text-sam-fg">{moim.name}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-sam-muted">
          <span>{formatMoimCount(moim.memberCount, moim.capacity, t)}</span>
          <span>{t(`moim_join_mode_${moim.joinMode}` as MessageKey)}</span>
          <span>{t("moim_screen_last_activity", { time: formatRelativeTimeAgo(moim.lastActivityAt, language) })}</span>
        </div>
        {showIntro && moim.intro ? <p className="mt-2 whitespace-pre-wrap break-words text-[14px] text-sam-fg">{moim.intro}</p> : null}
      </div>
    </div>
  );
}

/** R5 B1: 공개 페이지 「내가 쓴 글·댓글·사진 ›」 — 한때 멤버였던 사람(나감·내보내짐·차단)만 */
export function moimShowsMyContentLink(moim: Pick<MoimDetailDto, "viewer">): boolean {
  const st = moim.viewer.status;
  return moim.viewer.loggedIn && (st === "left" || st === "kicked" || st === "banned");
}

/** 상태 안내 줄 — 종료·차단 */
export function MoimStateNotice({ moim }: { moim: MoimDetailDto }) {
  const { t } = useI18n();
  if (moim.status === "closed") return <p className={`${moimCls.noticeWarn} mx-4 mt-3`}>{t("moim_screen_closed_notice")}</p>;
  if (moim.platformState === "blocked") return <p className={`${moimCls.noticeBad} mx-4 mt-3`}>{t("moim_err_moim_blocked")}</p>;
  return null;
}

/** 모임 공개 페이지 (시안 U3) — 비멤버 · 가입 신청 · 신청 취소 */
export function MoimPublicView({
  moim,
  inviteToken,
  onChanged,
  onToast,
}: {
  moim: MoimDetailDto;
  inviteToken?: string | null;
  onChanged: () => void;
  onToast: (message: string, tone?: "default" | "success" | "error") => void;
}) {
  const { t, language } = useI18n();
  const pathname = usePathname();
  const boardLabel = useMoimBoardLabel();
  const [joinOpen, setJoinOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const boardById = new Map(moim.boards.map((b) => [b.id, b]));
  const pending = moim.viewer.status === "pending" || !!moim.viewer.pendingRequestId;
  const full = moim.capacity != null && moim.memberCount >= moim.capacity;
  const blocked = moim.status !== "active" || moim.platformState === "blocked";

  const cancelJoin = async () => {
    const ok = await dibayConfirm({
      title: t("moim_join_cancel_confirm_title"),
      confirmLabel: t("moim_join_cancel_btn"),
      cancelLabel: t("common_cancel"),
      confirmTone: "destructive",
    });
    if (!ok) return;
    setBusy(true);
    const r = await moimApi.cancelJoin(moim.id);
    setBusy(false);
    if (!r.ok) {
      onToast(t(moimErrorKey(r.error)), "error");
      return;
    }
    onToast(t("moim_join_cancelled_toast"));
    onChanged();
  };

  const submitJoin = async (v: { answers: string[]; nickname: string; bio: string }) => {
    const r = await moimApi.join(moim.id, {
      answers: moim.joinMode === "approval" ? v.answers : undefined,
      nickname: v.nickname,
      bio: v.bio,
      inviteToken: inviteToken ?? null,
    });
    if (!r.ok) return t(moimErrorKey(r.error));
    setJoinOpen(false);
    onToast(r.status === "active" ? t("moim_join_done_toast") : t("moim_join_requested_toast"), "success");
    onChanged();
    return null;
  };

  let cta: React.ReactNode;
  if (blocked) {
    cta = null;
  } else if (!moim.viewer.loggedIn) {
    cta = (
      <button
        type="button"
        className={`${moimCls.btnPrimary} w-full`}
        onClick={() => void requireLoginAndReload("moim_join", pathname ?? undefined)}
      >
        {t("moim_join_login_btn")}
      </button>
    );
  } else if (moim.viewer.banned || moim.viewer.status === "banned") {
    cta = (
      <p role="status" className={`${moimCls.noticeBad} text-center text-[13px]`}>
        {t("moim_err_moim_join_not_allowed")}
      </p>
    );
  } else if (pending) {
    cta = (
      <div className="grid gap-2">
        <p className="text-center text-[13px] text-sam-muted">{t("moim_join_pending_note")}</p>
        <button type="button" disabled={busy} className={`${moimCls.btnSecondary} w-full`} onClick={cancelJoin}>
          {t("moim_join_cancel_btn")}
        </button>
      </div>
    );
  } else if (full) {
    cta = (
      <p role="status" className={`${moimCls.noticeWarn} text-center text-[13px]`}>
        {t("moim_join_full_btn")}
      </p>
    );
  } else {
    cta = (
      <button type="button" className={`${moimCls.btnPrimary} w-full`} onClick={() => setJoinOpen(true)}>
        {moim.joinMode === "approval" ? t("moim_join_request_btn") : t("moim_join_btn")}
      </button>
    );
  }

  return (
    <div className={`${moimCls.page} flex flex-col`}>
      <div className={`${moimCls.column} flex-1 pb-6`}>
        <MoimHeadBlock moim={moim} />
        <MoimStateNotice moim={moim} />
        {/*
          가입 버튼 = 모임 소개 바로 아래 일반 칸 (Owner 2026-12-01 「소개 아래로 옮김」 — 화면 아래 고정 줄에 떠 있지 않게).
          스크롤하면 내용과 함께 움직인다. 「로그인하고 가입하기」·「가입하기」·「가입 신청 취소」 모두 같은 자리.
        */}
        {cta ? (
          <div className="px-4 pt-3" data-moim-public-cta="">
            {cta}
          </div>
        ) : null}

        {moim.pinnedNotices.length > 0 ? (
          <section>
            <div className={moimCls.sectionHead}>
              <h2 className={moimCls.sectionTitle}>{t("moim_home_notices_title")}</h2>
            </div>
            <div className="grid gap-2 px-4">
              {moim.pinnedNotices.map((p) => (
                <MoimPostRow key={p.id} post={p} boardLabel={boardLabel(boardById.get(p.boardId) ?? { kind: p.boardKind, name: p.boardName })} />
              ))}
            </div>
          </section>
        ) : null}

        {moim.upcomingSchedules.length > 0 ? (
          <section>
            <div className={moimCls.sectionHead}>
              <h2 className={moimCls.sectionTitle}>{t("moim_home_upcoming_title")}</h2>
            </div>
            <div className="grid gap-2 px-4">
              {moim.upcomingSchedules.map((s) => (
                <div key={s.id} className={`${moimCls.card} flex items-center gap-3 p-3`}>
                  <MoimScheduleDateBox iso={s.startsAt} />
                  <span className="min-w-0 flex-1">
                    <b className="block break-words text-[14px] text-sam-fg">{s.title}</b>
                    {/* 시안 U3 「시각 · 장소 · 인원」 (D-6) */}
                    <span className="block break-words text-[12px] text-sam-muted">
                      {[formatMoimScheduleShort(s.startsAt, language), s.placeText, formatMoimScheduleCount(s.confirmedCount, s.capacity, t)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section>
          <div className={moimCls.sectionHead}>
            <h2 className={moimCls.sectionTitle}>{t("moim_home_recent_title")}</h2>
          </div>
          {moim.recentPosts.length === 0 ? (
            <p className="px-4 text-[13px] text-sam-muted">{t("moim_public_no_posts")}</p>
          ) : (
            <div className="grid gap-2 px-4">
              {moim.recentPosts.map((p) => (
                <MoimPostRow key={p.id} post={p} boardLabel={boardLabel(boardById.get(p.boardId) ?? { kind: p.boardKind, name: p.boardName })} />
              ))}
            </div>
          )}
        </section>

        {/* R5 B1: 나간·내보내진·차단된 사람은 자기 글·댓글·사진을 지울 수 있다 — 들어가는 길 (요청 추가 없음) */}
        {moimShowsMyContentLink(moim) ? (
          <Link
            href={moimRoutes.myContent(moim.id)}
            className="mx-4 mt-4 flex min-h-[length:var(--sam-tap-min)] items-center justify-between gap-2 text-[13px] font-bold text-sam-fg"
            data-testid="moim-public-my-content-link"
          >
            <span>{t("moim_my_content_title")}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-sam-muted" aria-hidden />
          </Link>
        ) : null}
        <p className={`${moimCls.hint} px-4 pt-4`}>{t("moim_public_members_only_note")}</p>
      </div>

      <MoimJoinSheet
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title={moim.joinMode === "approval" ? t("moim_join_request_title") : t("moim_join_title")}
        submitLabel={moim.joinMode === "approval" ? t("moim_join_request_btn") : t("moim_join_btn")}
        questions={moim.joinMode === "approval" ? moim.joinQuestions : []}
        defaultNickname={moim.viewer.nickname}
        onSubmit={submitJoin}
      />
    </div>
  );
}
