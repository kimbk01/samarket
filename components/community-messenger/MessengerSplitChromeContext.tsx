"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MainTier1ChatActions } from "@/contexts/MainTier1ExtrasContext";

export type MessengerSplitChromeState = {
  titleText: string;
  /** 메신저 홈(대화·친구·통화) — 제목을 telRING 워드마크로 (시안 §4-1, Owner 2026-11-19) */
  hubTitle?: boolean;
  showBack: boolean;
  backHref?: string;
  headerActionsNode: ReactNode;
  /**
   * telRING 허브 검색·설정 동작 — 막대가 종을 포함한 같은 부품을 늘 같은 자리에 그리고 동작만 받는다
   * (남은 위험 설계 판 2 §2-A · 노드를 바꿔 끼우면 종이 다시 붙었다). 있으면 `headerActionsNode` 대신 쓴다.
   */
  chatActions?: MainTier1ChatActions | null;
};

const DEFAULT_STATE: MessengerSplitChromeState = {
  titleText: "",
  showBack: false,
  headerActionsNode: null,
};

function chromeStateEqual(a: MessengerSplitChromeState, b: MessengerSplitChromeState): boolean {
  return (
    a.titleText === b.titleText &&
    (a.hubTitle ?? false) === (b.hubTitle ?? false) &&
    a.showBack === b.showBack &&
    a.backHref === b.backHref &&
    a.headerActionsNode === b.headerActionsNode &&
    (a.chatActions ?? null) === (b.chatActions ?? null)
  );
}

type MessengerSplitChromeContextValue = {
  chrome: MessengerSplitChromeState;
  setChrome: (next: MessengerSplitChromeState) => void;
  clearChrome: () => void;
};

const MessengerSplitChromeContext = createContext<MessengerSplitChromeContextValue | null>(null);

export function MessengerSplitChromeProvider({ children }: { children: ReactNode }) {
  const [chrome, setChromeState] = useState<MessengerSplitChromeState>(DEFAULT_STATE);
  const setChrome = useCallback((next: MessengerSplitChromeState) => {
    setChromeState((prev) => (chromeStateEqual(prev, next) ? prev : next));
  }, []);
  const clearChrome = useCallback(() => {
    setChromeState((prev) => (chromeStateEqual(prev, DEFAULT_STATE) ? prev : DEFAULT_STATE));
  }, []);
  const value = useMemo(
    () => ({ chrome, setChrome, clearChrome }),
    [chrome, setChrome, clearChrome]
  );
  return (
    <MessengerSplitChromeContext.Provider value={value}>{children}</MessengerSplitChromeContext.Provider>
  );
}

export function useMessengerSplitChrome() {
  return useContext(MessengerSplitChromeContext);
}

/** split top bar 등록 — cleanup 은 unmount / disabled 시에만 */
export function useRegisterMessengerSplitChrome(
  enabled: boolean,
  titleText: string,
  showBack: boolean,
  backHref: string | undefined,
  headerActionsNode: ReactNode,
  hubTitle = false,
  chatActions: MainTier1ChatActions | null = null
) {
  const ctx = useMessengerSplitChrome();
  const setChrome = ctx?.setChrome;
  const clearChrome = ctx?.clearChrome;
  const headerActionsRef = useRef(headerActionsNode);
  headerActionsRef.current = headerActionsNode;

  useLayoutEffect(() => {
    if (!setChrome || !clearChrome) return;
    if (!enabled) {
      clearChrome();
      return;
    }
    setChrome({
      titleText,
      hubTitle,
      showBack,
      backHref,
      headerActionsNode: headerActionsRef.current,
      chatActions,
    });
  }, [enabled, titleText, hubTitle, showBack, backHref, headerActionsNode, chatActions, setChrome, clearChrome]);

  useLayoutEffect(() => {
    return () => {
      clearChrome?.();
    };
  }, [clearChrome]);
}
