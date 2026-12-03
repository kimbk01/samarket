import { AdminChatGuideClient } from "@/components/admin/docs/AdminChatGuideClient";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export async function generateMetadata() {
  return { title: await adminServerText("admin_docs_chat_guide_title") };
}

/** 설명서 본문은 문구 키(`admin_s7m_guide_chat_md` · ko·en)로 둔다 — 어드민 감사 7단계 S7 (코드 안 한국어 금지). */
export default function AdminChatGuidePage() {
  return <AdminChatGuideClient />;
}
