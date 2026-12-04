"use client";

/**
 * 게시물 「번역 보기」 버튼 — 시안 v3 (Owner 「시안대로 진행」 2026-12-04).
 * 자리: 라운지 = 주제 뱃지 줄 오른쪽 끝 · 마켓 = 가격 줄 오른쪽 끝 (본문 아래 아님).
 * 상태: 기본 = DIBAY 녹색 채움 「번역 보기」 · 누름 = 진한 녹색(--sam-primary-active) + 93% 축소 ·
 *       번역 중 = 연녹색 + 녹색 스피너 「번역 중…」(다시 누름 막음) · 번역됨 = 흰 바탕 녹색 테두리 「원문 보기」 + 아래 「영어에서 번역됨」 ·
 *       실패 = 녹색 「다시 시도」(다시 시도할 수 있을 때) + 아래 이유 문구.
 * 버튼 너비 = 네 상태 라벨 중 가장 긴 것(겹쳐 그림) — 상태가 바뀌어도 크기가 출렁이지 않는다(한국어·영어 모두).
 * 버튼이 필요 없는 글(원래 언어 = 화면 언어)이면 아무것도 그리지 않는다.
 */
import type { ReactNode } from "react";
import { Languages, Undo2 } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibaySpinner } from "@/components/ui/DibaySpinner";
import type { MessageKey } from "@/lib/i18n/message-key";
import type { PostSourceLang } from "@/lib/post-translation/post-translation-contract";
import type {
  PostTranslationErrorKind,
  UsePostTranslation,
} from "@/lib/post-translation/use-post-translation.client";

function fromKey(lang: PostSourceLang): MessageKey {
  switch (lang) {
    case "ko":
      return "post_translation_from_ko";
    case "en":
      return "post_translation_from_en";
    default:
      return "post_translation_from_other";
  }
}

const ERROR_KEY: Record<PostTranslationErrorKind, MessageKey> = {
  failed: "post_translation_failed_error",
  busy: "post_translation_busy_error",
  daily_limit: "post_translation_daily_limit_error",
  unavailable: "post_translation_unavailable_error",
};

const BTN_BASE =
  "inline-grid h-8 touch-manipulation select-none place-items-center whitespace-nowrap rounded-ui-rect border px-3 text-[12px] font-semibold transition-[transform,background-color,border-color] duration-100";
/** 기본·다시 시도 — 녹색 채움, 누르면 진한 녹색 + 축소 */
const BTN_SOLID =
  "border-sam-primary bg-sam-primary text-sam-on-primary active:scale-[0.93] active:border-sam-primary-active active:bg-sam-primary-active";
/** 번역 중 — 연녹색 바탕 · 녹색 글자 · 누름 효과 없음 */
const BTN_BUSY = "cursor-default border-sam-primary-border bg-sam-primary-soft text-sam-primary";
/** 번역됨 — 흰 바탕 녹색 테두리 「원문 보기」 */
const BTN_OUTLINE =
  "border-sam-primary bg-sam-surface text-sam-primary active:scale-[0.93] active:bg-sam-primary-soft";
/** 한 칸에 겹쳐 그리는 상태 라벨 — 보이지 않는 라벨도 자리를 차지해 버튼 너비 = 가장 긴 라벨(언어와 무관) */
const LABEL_CELL = "col-start-1 row-start-1 inline-flex items-center gap-1.5";

type LabelId = "see" | "loading" | "original" | "retry";

export function PostTranslationToggle({
  translation,
  className,
}: {
  translation: UsePostTranslation;
  className?: string;
}) {
  const { t } = useI18n();
  if (!translation.offered) return null;
  const { state, sourceLang, errorKind } = translation;
  const canRetry = errorKind === "failed" || errorKind === "busy";

  const labels: Record<LabelId, ReactNode> = {
    see: (
      <>
        <Languages className="h-[15px] w-[15px] shrink-0" strokeWidth={2} aria-hidden />
        {t("post_translation_see_translation_btn")}
      </>
    ),
    loading: (
      <>
        {/* 앱 스피너 단일 정의(12점 링) — 글자색(DIBAY 녹색)을 따른다 */}
        <DibaySpinner size="sm" tone="current" decorative />
        {t("post_translation_loading")}
      </>
    ),
    original: (
      <>
        <Undo2 className="h-[15px] w-[15px] shrink-0" strokeWidth={2} aria-hidden />
        {t("post_translation_see_original_btn")}
      </>
    ),
    retry: (
      <>
        <Languages className="h-[15px] w-[15px] shrink-0" strokeWidth={2} aria-hidden />
        {t("post_translation_retry_btn")}
      </>
    ),
  };
  const face = (shown: LabelId) =>
    (Object.keys(labels) as LabelId[]).map((id) => (
      <span key={id} className={`${LABEL_CELL} ${id === shown ? "" : "invisible"}`} aria-hidden={id === shown ? undefined : true}>
        {labels[id]}
      </span>
    ));

  let button: ReactNode = null;
  if (state === "loading") {
    button = (
      // disabled 대신 aria-disabled — 누른 버튼의 초점이 사라지지 않게(화면낭독기·키보드). 클릭 처리 없음
      <button type="button" aria-disabled="true" aria-busy="true" className={`${BTN_BASE} ${BTN_BUSY}`}>
        {face("loading")}
      </button>
    );
  } else if (state === "translated") {
    button = (
      <button type="button" onClick={translation.showOriginal} className={`${BTN_BASE} ${BTN_OUTLINE}`}>
        {face("original")}
      </button>
    );
  } else if (state !== "error" || canRetry) {
    button = (
      <button type="button" onClick={translation.translate} className={`${BTN_BASE} ${BTN_SOLID}`}>
        {face(state === "error" ? "retry" : "see")}
      </button>
    );
  }

  const note =
    state === "translated" && sourceLang
      ? t(fromKey(sourceLang))
      : state === "error" && errorKind
        ? t(ERROR_KEY[errorKind])
        : null;

  return (
    <div
      data-post-translation={state}
      className={`flex shrink-0 flex-col items-end gap-1 ${className ?? ""}`}
      aria-live="polite"
    >
      {button}
      {/* 문구는 버튼 너비 안에서 줄바꿈(w-0 min-w-full) — 긴 오류 문구가 옆 가격·주제 칸을 밀지 않게 */}
      {note ? <p className="w-0 min-w-full text-right text-[11px] leading-snug text-sam-muted">{note}</p> : null}
    </div>
  );
}
