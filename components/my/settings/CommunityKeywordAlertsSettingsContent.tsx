"use client";

import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { MyStateSkeleton } from "@/components/mypage/ds/MyStateView";
import { showMypageToast } from "@/lib/mypage/mypage-toast";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  COMMUNITY_KEYWORD_ALERT_MAX_LENGTH,
  COMMUNITY_KEYWORD_ALERT_MAX_PER_USER,
  normalizeCommunityKeywordAlertInput,
} from "@/lib/community/keyword-alerts/keyword-alert-contract";
import { SettingsMemberGate } from "./SettingsMemberGate";

const API = "/api/community/keyword-alerts";

type Item = { keyword: string; created_at: string };

/**
 * MY › 설정 › 키워드 알림 — 목록·추가·삭제 (info-share-read-audit-2026-12-05 §7 · 레거시 「키워드 알림 설정」).
 * 등록한 키워드가 든 정보 공유 새 글이 올라오면 알림 (서버가 게시 때 1번 대조).
 */
export function CommunityKeywordAlertsSettingsContent() {
  return <SettingsMemberGate source="community-keyword-alerts">{() => <KeywordAlertsBody />}</SettingsMemberGate>;
}

function KeywordAlertsBody() {
  const { t } = useI18n();
  const [items, setItems] = useState<Item[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch(API, { credentials: "include" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; items?: Item[] } | null;
      if (res.ok && j?.ok && Array.isArray(j.items)) setItems(j.items);
      else setLoadError(true);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    const keyword = normalizeCommunityKeywordAlertInput(input);
    if (!keyword || busy) return;
    setBusy(true);
    try {
      const res = await fetch(API, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword }),
      });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; items?: Item[]; error?: string; max?: number } | null;
      if (res.ok && j?.ok && Array.isArray(j.items)) {
        setItems(j.items);
        setInput("");
        showMypageToast(t("community_keyword_alert_added_short_toast"));
      } else if (j?.error === "keyword_alert_limit") {
        showMypageToast(t("community_keyword_alert_limit_toast", { max: j.max ?? COMMUNITY_KEYWORD_ALERT_MAX_PER_USER }));
      } else {
        showMypageToast(t("community_engagement_action_failed"));
      }
    } catch {
      showMypageToast(t("community_engagement_action_failed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (keyword: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}?keyword=${encodeURIComponent(keyword)}`, { method: "DELETE", credentials: "include" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; items?: Item[] } | null;
      if (res.ok && j?.ok && Array.isArray(j.items)) {
        setItems(j.items);
        showMypageToast(t("community_keyword_alert_removed_toast"));
      } else {
        showMypageToast(t("community_engagement_action_failed"));
      }
    } catch {
      showMypageToast(t("community_engagement_action_failed"));
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="sam-settings-group mt-2 px-3 py-3" role="alert">
        <p className="text-[13px] text-sam-danger">{t("community_keyword_alert_load_failed")}</p>
        <button type="button" className={`${Sam.btn.secondaryCombo} ${Sam.btn.sm} ${Sam.focusRing} mt-2`} onClick={() => void load()}>
          {t("common_retry")}
        </button>
      </div>
    );
  }
  if (!items) return <MyStateSkeleton template="list" rows={3} />;

  const full = items.length >= COMMUNITY_KEYWORD_ALERT_MAX_PER_USER;
  return (
    <div className="space-y-3 pt-2" data-testid="community-keyword-alerts-settings">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={COMMUNITY_KEYWORD_ALERT_MAX_LENGTH + 1}
          placeholder={t("community_keyword_alert_input_placeholder")}
          aria-label={t("community_keyword_alert_input_placeholder")}
          className={`${Sam.input.base} ${Sam.focusRing} min-w-0 flex-1 text-[16px]`}
          disabled={full}
        />
        <button
          type="submit"
          disabled={busy || full || !normalizeCommunityKeywordAlertInput(input)}
          className={`${Sam.btn.primaryCombo} ${Sam.btn.sm} ${Sam.focusRing} shrink-0 disabled:opacity-50`}
        >
          {t("community_keyword_alert_add")}
        </button>
      </form>
      <p className="text-[13px] text-sam-muted">
        {t("community_keyword_alert_count", { count: items.length, max: COMMUNITY_KEYWORD_ALERT_MAX_PER_USER })}
      </p>
      {items.length === 0 ? (
        <p className="sam-settings-group px-3 py-4 text-[14px] text-sam-muted">{t("community_keyword_alert_empty")}</p>
      ) : (
        <ul className="sam-settings-group m-0 list-none divide-y divide-sam-border p-0">
          {items.map((it) => (
            <li key={it.keyword} className="flex min-h-12 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-sam-fg">{it.keyword}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove(it.keyword)}
                aria-label={t("community_keyword_alert_delete_aria", { keyword: it.keyword })}
                className={`${Sam.focusRing} inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sam-muted disabled:opacity-50`}
              >
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
