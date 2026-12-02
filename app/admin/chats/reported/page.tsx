import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminChatReportQueuePage } from "@/components/admin/chats/AdminChatReportQueuePage";

/**
 * 채팅 신고 단일 큐 (O-C10) — CM + 레거시 거래 chat_reports + reports(채팅 대상).
 * 마켓 재감사 v2 §5-2: 거래 채팅 신고는 「거래 신고 › 거래 채팅」 탭 한 곳 — 옛 `?domain=trade` 주소는 그 탭으로 넘긴다(나머지 거름 유지).
 */
export default async function AdminChatsReportedPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = (await searchParams) ?? {};
  const domain = Array.isArray(sp.domain) ? sp.domain[0] : sp.domain;
  if (domain === "trade") {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === "domain" || v == null) continue;
      for (const one of Array.isArray(v) ? v : [v]) next.append(k, one);
    }
    next.set("scope", "chat");
    redirect(`/admin/trade/reports?${next.toString()}`);
  }
  return (
    <Suspense fallback={null}>
      <AdminChatReportQueuePage />
    </Suspense>
  );
}
