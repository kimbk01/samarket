"use client";

/**
 * 게시물 본문 아래 「번역 보기」 줄 — 레거시(인스타그램·페이스북) 구조.
 * 원문: 「번역 보기」 · 번역 중: 「번역 중…」 · 번역됨: 「영어에서 번역됨 · 원문 보기」 · 실패: 이유 + 「다시 시도」.
 * 버튼이 필요 없는 글(원래 언어 = 화면 언어)이면 아무것도 그리지 않는다.
 */
import { Languages } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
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

const LINK_BTN =
  "font-semibold text-sam-primary active:opacity-70 disabled:opacity-60";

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

  return (
    <div
      data-post-translation={state}
      className={`flex min-h-[36px] flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] leading-snug text-sam-muted ${
        className ?? ""
      }`}
      aria-live="polite"
    >
      <Languages className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
      {state === "translated" && sourceLang ? (
        <>
          <span>{t(fromKey(sourceLang))}</span>
          <span aria-hidden>·</span>
          <button
            type="button"
            className={LINK_BTN}
            onClick={translation.showOriginal}
          >
            {t("post_translation_see_original_btn")}
          </button>
        </>
      ) : state === "loading" ? (
        <span>{t("post_translation_loading")}</span>
      ) : state === "error" && errorKind ? (
        <>
          <span>{t(ERROR_KEY[errorKind])}</span>
          {errorKind === "failed" || errorKind === "busy" ? (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                className={LINK_BTN}
                onClick={translation.translate}
              >
                {t("post_translation_retry_btn")}
              </button>
            </>
          ) : null}
        </>
      ) : (
        <button
          type="button"
          className={LINK_BTN}
          onClick={translation.translate}
        >
          {t("post_translation_see_translation_btn")}
        </button>
      )}
    </div>
  );
}
