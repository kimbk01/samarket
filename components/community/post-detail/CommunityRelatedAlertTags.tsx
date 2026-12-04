"use client";

import { Check, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useRequireAuthAction } from "@/hooks/use-require-auth-action";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import {
  COMMUNITY_KEYWORD_ALERT_LEGACY_LOCAL_KEY,
  communityKeywordAlertKey,
  normalizeCommunityKeywordAlertInput,
} from "@/lib/community/keyword-alerts/keyword-alert-contract";

type Props = {
  tags: string[];
  /** 상세 첫 데이터의 내 키워드(로그인 · 태그 있는 글) — 없으면 아무것도 등록 안 된 상태로 시작 */
  initialKeywords?: string[];
  onToast: (message: string) => void;
};

const API = "/api/community/keyword-alerts";

/** 예전에 이 기기에만 저장해 둔 값(localStorage) — 로그인 회원은 1번 서버로 옮기고 지운다 (§7 「기존 기기 저장값」) */
function takeLegacyLocalKeywords(): string[] {
  try {
    const raw = window.localStorage.getItem(COMMUNITY_KEYWORD_ALERT_LEGACY_LOCAL_KEY);
    if (!raw) return [];
    const j = JSON.parse(raw) as unknown;
    return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function clearLegacyLocalKeywords() {
  try {
    window.localStorage.removeItem(COMMUNITY_KEYWORD_ALERT_LEGACY_LOCAL_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 「비슷한 게시글이 올라오면 알려드릴까요?」 — 키워드 알림 등록·해제 (info-share-read-audit-2026-12-05 §7 · 레거시 FAQ 43).
 * 서버 저장(`community_keyword_alerts`) → 새 글 게시 때 서버가 대조해 알림. 누르면 ✓ 로 바뀌고 안내 줄.
 */
export function CommunityRelatedAlertTags({ tags, initialKeywords, onToast }: Props) {
  const { t } = useI18n();
  const requireAction = useRequireAuthAction();
  const membership = useClientMembershipState("community-keyword-alerts");
  const signedIn = membership.status === "member";
  const [on, setOn] = useState<Set<string>>(
    () => new Set((initialKeywords ?? []).map(communityKeywordAlertKey))
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const migratedRef = useRef(false);

  useEffect(() => {
    setOn(new Set((initialKeywords ?? []).map(communityKeywordAlertKey)));
  }, [initialKeywords]);

  const applyItems = useCallback((items: unknown) => {
    if (!Array.isArray(items)) return;
    setOn(
      new Set(
        items
          .map((r) => (r && typeof r === "object" ? String((r as { keyword?: unknown }).keyword ?? "") : ""))
          .filter(Boolean)
          .map(communityKeywordAlertKey)
      )
    );
  }, []);

  /** 로그인 회원 첫 실행: 예전 기기 저장값을 서버로 1회 */
  useEffect(() => {
    if (!signedIn || migratedRef.current) return;
    migratedRef.current = true;
    const legacy = takeLegacyLocalKeywords();
    if (!legacy.length) return;
    void fetch(API, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: legacy }),
    })
      .then(async (res) => {
        const j = (await res.json().catch(() => null)) as { ok?: boolean; items?: unknown } | null;
        /** 옮기기는 1회 — 상한(409) 등으로 일부가 안 들어가도 기기 저장은 지운다(매번 다시 보내지 않게) */
        if (res.status < 500) clearLegacyLocalKeywords();
        if (res.ok && j?.ok) applyItems(j.items);
      })
      .catch(() => undefined);
  }, [signedIn, applyItems]);

  const toggle = useCallback(
    async (keyword: string) => {
      const key = communityKeywordAlertKey(keyword);
      const wasOn = on.has(key);
      setBusyKey(key);
      try {
        const res = wasOn
          ? await fetch(`${API}?keyword=${encodeURIComponent(keyword)}`, { method: "DELETE", credentials: "include" })
          : await fetch(API, {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ keyword }),
            });
        const j = (await res.json().catch(() => null)) as { ok?: boolean; items?: unknown; error?: string; max?: number } | null;
        if (res.ok && j?.ok) {
          applyItems(j.items);
          onToast(wasOn ? t("community_keyword_alert_removed_toast") : t("community_keyword_alert_added_toast"));
        } else if (j?.error === "keyword_alert_limit") {
          onToast(t("community_keyword_alert_limit_toast", { max: j.max ?? 30 }));
        } else {
          onToast(t("community_engagement_action_failed"));
        }
      } catch {
        onToast(t("community_engagement_action_failed"));
      } finally {
        setBusyKey(null);
      }
    },
    [on, applyItems, onToast, t]
  );

  const keywords = [...new Set(tags.map(normalizeCommunityKeywordAlertInput).filter((k): k is string => !!k))].slice(0, 6);
  if (keywords.length === 0) return null;

  return (
    <section className="mt-4 rounded-[var(--cm-radius-card)] border border-[var(--cm-border)] bg-[var(--cm-card-bg)] px-4 py-4">
      <h2 className="m-0 text-[16px] font-bold leading-[1.35] text-[var(--cm-text)]">{t("community_related_tags_prompt")}</h2>
      <p className="mb-0 mt-1 text-[14px] font-normal leading-[1.45] text-[var(--cm-text-muted)]">{t("community_related_tags_hint")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {keywords.map((k) => {
          const key = communityKeywordAlertKey(k);
          const active = on.has(key);
          return (
            <button
              key={key}
              type="button"
              disabled={busyKey === key}
              aria-pressed={active}
              data-testid="community-keyword-alert-chip"
              className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 py-1.5 text-[14px] font-semibold transition-colors disabled:opacity-60 ${
                active
                  ? "border-[var(--cm-primary)] bg-[var(--cm-primary)] text-white"
                  : "border-[color-mix(in_srgb,var(--cm-primary)_30%,var(--cm-border))] bg-[var(--cm-card-bg)] text-[var(--cm-primary)]"
              }`}
              onClick={() => {
                if (!signedIn) {
                  const next = window.location.pathname + window.location.search;
                  void requireAction("community_keyword_alert", () => toggle(k), { next });
                  return;
                }
                void (async () => {
                  /** 가입 진행 중 회원도 같은 행동 게이트 — 켤 때만(해제는 가입 없이) */
                  if (!active && !(await requireAction("community_keyword_alert", () => undefined, { next: window.location.pathname + window.location.search }))) {
                    return;
                  }
                  await toggle(k);
                })();
              }}
            >
              {active ? <Check className="h-4 w-4" strokeWidth={2.4} aria-hidden /> : <Plus className="h-4 w-4" strokeWidth={2.4} aria-hidden />}
              {k}
            </button>
          );
        })}
      </div>
    </section>
  );
}
