"use client";

import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminGuideMarkdown } from "@/components/admin/docs/AdminGuideMarkdown";

export function AdminChatGuideClient({ content }: { content: string }) {
  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_docs_chat_title" />
      {/* 감사 v2 (2026-12-01): 게시판 사용 설명서(/admin/docs/board)는 문서 파일이 없어 깨진 화면 — 이 화면으로 이동되므로 상호 링크를 뺐다 */}
      <AdminGuideMarkdown content={content} />
    </div>
  );
}
