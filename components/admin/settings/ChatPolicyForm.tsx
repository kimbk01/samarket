"use client";

import type { AppSettings } from "@/lib/types/admin-settings";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

/**
 * 마켓 › 거래 정책 「거래 채팅」 (감사 v3 6-3 — 시스템 설정관리에서 옮김).
 * 최대 메시지 길이는 거래·그룹 채팅 공통이라 시스템 「공통 정책」에 남았다.
 */
interface ChatPolicyFormProps {
  values: Pick<AppSettings, "chatEnabled" | "allowChatAfterSold">;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function ChatPolicyForm({ values, onChange }: ChatPolicyFormProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="chatEnabled"
          checked={values.chatEnabled}
          onChange={(e) => onChange("chatEnabled", e.target.checked)}
          className="rounded border-sam-border"
        />
        <label htmlFor="chatEnabled" className="sam-text-body text-sam-fg">
          {t("admin_settings_chat_enabled")}
        </label>
      </div>
      <p className="-mt-3 sam-text-helper text-sam-muted">{t("admin_settings_scope_chat_button_only")}</p>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="allowChatAfterSold"
          checked={values.allowChatAfterSold}
          onChange={(e) => onChange("allowChatAfterSold", e.target.checked)}
          className="rounded border-sam-border"
        />
        <label htmlFor="allowChatAfterSold" className="sam-text-body text-sam-fg">
          {t("admin_settings_chat_after_sold")}
        </label>
      </div>
    </div>
  );
}
