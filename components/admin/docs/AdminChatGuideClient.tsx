"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminGuideMarkdown } from "@/components/admin/docs/AdminGuideMarkdown";

/**
 * 채팅 운영 가이드 (`/admin/docs/chat`) — 설계 `docs/admin/dibay-admin-chat-page-plan.md` v2 +
 * telRING SSOT 개정 (Owner 2026-12-02, `docs/audit/telring-admin-audit-2026-12-02.md` §5·§6).
 * 본문은 문구 키 `admin_s7m_guide_chat_md`(ko·en 마크다운) — 어드민 감사 7단계 S7 (2026-12-04).
 */
export function AdminChatGuideClient() {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_docs_chat_title" />
      {/* 감사 v2 (2026-12-01): 게시판 사용 설명서(/admin/docs/board)는 문서 파일이 없어 깨진 화면 — 이 화면으로 이동되므로 상호 링크를 뺐다 */}
      <AdminGuideMarkdown content={t("admin_s7m_guide_chat_md")} />
    </div>
  );
}
