"use client";

/**
 * 게시물 「번역 보기」 화면 상태 — 정보 공유 상세·마켓 상세가 같이 쓴다.
 * 레거시 구조: 원래 언어 ≠ 화면 언어일 때만 버튼 → 누르면 화면 언어로 번역 → 「원문 보기」로 되돌림.
 * 번역 결과는 같은 글·같은 언어·같은 원문이면 이 기기 메모리에서 다시 쓴다(다시 누를 때 서버 호출 없음).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useRequireAuthAction } from "@/hooks/use-require-auth-action";
import { promptLoginAfterUnauthorized } from "@/lib/auth/require-auth-action";
import {
  detectPostSourceLanguage,
  postTranslationDetectionText,
  shouldOfferPostTranslation,
} from "@/lib/post-translation/detect-post-source-language";
import type {
  PostSourceLang,
  PostTranslationDomain,
  PostTranslationErrorCode,
  PostTranslationPayload,
  PostTranslationResponse,
  PostTranslationTargetLang,
} from "@/lib/post-translation/post-translation-contract";

export type PostTranslationViewState =
  | "idle"
  | "loading"
  | "translated"
  | "error";

export type PostTranslationErrorKind =
  | "failed"
  | "busy"
  | "daily_limit"
  | "unavailable";

const MEMORY_MAX = 50;
/**
 * 서버가 「번역 서비스 없음」(키 미등록·표 미적용)으로 답하면 이 앱 실행 동안 모든 글에서 버튼을 거둔다 —
 * 눌러도 같은 답이라 버튼만 남겨 두면 고장 난 버튼이 된다. 앱을 다시 열면 다시 확인한다.
 */
let serviceUnavailable = false;
const memory = new Map<
  string,
  {
    fingerprint: string;
    payload: PostTranslationPayload;
    sourceLang: PostSourceLang;
  }
>();

function fingerprintOf(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1)
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

function errorKindOf(
  code: PostTranslationErrorCode | null
): PostTranslationErrorKind {
  if (code === "daily_limit") return "daily_limit";
  /** 1분 한도 — 잠시 뒤 다시 누르면 된다(하루 한도 문구와 구분) */
  if (code === "rate_limited") return "busy";
  if (code === "translation_not_configured") return "unavailable";
  // translation_unavailable(잠깐 DB 실패)·translation_failed → 「다시 시도」
  return "failed";
}

/**
 * 버튼 줄을 그릴지 — 번역이 이미 화면에 있으면 「원문 보기」를 잃지 않게 항상 그린다.
 * 서비스 미설정을 안 뒤에는 오류를 보여 주는 그 글 말고는 그리지 않는다.
 */
export function isPostTranslationRowVisible(input: {
  offered: boolean;
  declined: boolean;
  serviceNotConfigured: boolean;
  state: PostTranslationViewState;
}): boolean {
  if (input.state === "translated" || input.state === "loading") return true;
  if (!input.offered || input.declined) return false;
  return !input.serviceNotConfigured || input.state === "error";
}

export type UsePostTranslation = {
  /** 버튼을 보일지 — 원래 언어 ≠ 화면 언어 */
  offered: boolean;
  state: PostTranslationViewState;
  sourceLang: PostSourceLang | null;
  /** state === "translated" 일 때 원문 대신 그릴 값 */
  translation: PostTranslationPayload | null;
  errorKind: PostTranslationErrorKind | null;
  translate: () => void;
  showOriginal: () => void;
};

export function usePostTranslation(input: {
  domain: PostTranslationDomain;
  postId: string;
  title: string | null | undefined;
  content: string | null | undefined;
}): UsePostTranslation {
  const { language } = useI18n();
  const requireAction = useRequireAuthAction();
  const detectionText = postTranslationDetectionText(
    input.title,
    input.content
  );
  const sourceLang = useMemo(
    () => detectPostSourceLanguage(detectionText),
    [detectionText]
  );
  const fingerprint = useMemo(
    () => fingerprintOf(detectionText),
    [detectionText]
  );
  const offered = shouldOfferPostTranslation(sourceLang, language);
  const target = language as PostTranslationTargetLang;
  const memoryKey = `${input.domain}:${input.postId}:${target}`;

  /** 상태가 속한 글·언어·원문 — 다른 글로 바뀐 첫 그림에서 이전 글 번역이 보이지 않게 그릴 때 비교한다 */
  const viewKey = `${memoryKey}:${fingerprint}`;
  const [view, setView] = useState<{
    key: string;
    state: PostTranslationViewState;
    translation: PostTranslationPayload | null;
    errorKind: PostTranslationErrorKind | null;
  }>({ key: viewKey, state: "idle", translation: null, errorKind: null });
  /** 서버가 「같은 언어·번역할 글 없음」으로 답한 글 — 버튼을 거둔다(눌러도 같은 답) */
  const [declinedKey, setDeclinedKey] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const current = view.key === viewKey ? view : null;
  const state: PostTranslationViewState = current?.state ?? "idle";

  const setFor = useCallback(
    (key: string, next: Omit<typeof view, "key">) => setView({ key, ...next }),
    []
  );

  // 글·화면 언어·원문이 바뀌면 원문으로 (레거시: 언어를 바꾸면 번역을 새로 누른다) — 진행 중 응답은 버린다
  useEffect(() => {
    requestSeq.current += 1;
  }, [viewKey]);

  const run = useCallback(async () => {
    const key = viewKey;
    const cached = memory.get(memoryKey);
    if (cached && cached.fingerprint === fingerprint) {
      setFor(key, {
        state: "translated",
        translation: cached.payload,
        errorKind: null,
      });
      return;
    }
    const seq = ++requestSeq.current;
    setFor(key, { state: "loading", translation: null, errorKind: null });
    let code: PostTranslationErrorCode | null = null;
    try {
      const res = await fetch("/api/post-translations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: input.domain,
          postId: input.postId,
          targetLang: target,
        }),
      });
      const json = (await res
        .json()
        .catch(() => null)) as PostTranslationResponse | null;
      if (seq !== requestSeq.current) return;
      if (json?.ok) {
        memory.set(memoryKey, {
          fingerprint,
          payload: json.translation,
          sourceLang: json.sourceLang,
        });
        if (memory.size > MEMORY_MAX)
          memory.delete(memory.keys().next().value as string);
        setFor(key, {
          state: "translated",
          translation: json.translation,
          errorKind: null,
        });
        return;
      }
      code = json && !json.ok ? json.code : null;
    } catch {
      if (seq !== requestSeq.current) return;
    }
    if (code === "unauthorized") {
      // 서버 판정 우선(기기에 옛 로그인 정보가 남은 경우) — 다시 부르지 않고 로그인 창만
      setFor(key, { state: "idle", translation: null, errorKind: null });
      promptLoginAfterUnauthorized("post_translate");
      return;
    }
    if (code === "same_language" || code === "nothing_to_translate") {
      setFor(key, { state: "idle", translation: null, errorKind: null });
      setDeclinedKey(key);
      return;
    }
    if (code === "translation_not_configured") serviceUnavailable = true;
    setFor(key, {
      state: "error",
      translation: null,
      errorKind: errorKindOf(code),
    });
  }, [
    fingerprint,
    input.domain,
    input.postId,
    memoryKey,
    setFor,
    target,
    viewKey,
  ]);

  const translate = useCallback(() => {
    if (state === "loading") return;
    void requireAction("post_translate", () => void run());
  }, [requireAction, run, state]);

  const showOriginal = useCallback(() => {
    requestSeq.current += 1;
    setFor(viewKey, { state: "idle", translation: null, errorKind: null });
  }, [setFor, viewKey]);

  return {
    offered: isPostTranslationRowVisible({
      offered,
      declined: declinedKey === viewKey,
      serviceNotConfigured: serviceUnavailable,
      state,
    }),
    state,
    sourceLang,
    translation: state === "translated" ? current?.translation ?? null : null,
    errorKind: current?.errorKind ?? null,
    translate,
    showOriginal,
  };
}
