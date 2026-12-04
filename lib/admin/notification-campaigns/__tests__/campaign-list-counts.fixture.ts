import type { MemRow } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";

/** 재감사 v2 §5-5 알림 캠페인 숫자 픽스처 — 시험과 로컬 Postgres 대조가 같이 쓴다. */
const C = (n: number, over: Partial<MemRow>): MemRow => ({
  id: `c${n}`,
  title: `Title ${n}`,
  type: "notice",
  status: "sent",
  is_qa: false,
  archived_at: null,
  target_type: "all",
  service_domain: null,
  target_payload: {},
  created_at: `2026-11-${String(n).padStart(2, "0")}T00:00:00Z`,
  ...over,
});

export const CAMPAIGN_COUNT_FIXTURE: MemRow[] = [
  C(1, {}),
  C(2, { status: "failed", type: "marketing" }),
  C(3, { status: "draft", type: "system", target_payload: { notice_category: "update" } }),
  C(4, { status: "scheduled", type: "system", target_payload: { content_type: "update" } }),
  C(5, { status: "active", type: "system", target_payload: {} }),
  C(6, { status: "sent", type: "system", target_payload: { notice_category: "system", content_type: "update" } }),
  C(7, { status: "sent", archived_at: "2026-11-20T00:00:00Z", type: "marketing" }),
  C(8, { status: "sent", is_qa: true }),
  C(9, { status: "partially_failed", target_type: "region", title: "50% off_sale" }),
  C(10, { status: "sent", service_domain: "community", title: "Lounge update" }),
  C(11, { status: "cancelled", type: "event" }),
  C(12, { status: "paused", type: "notice", target_type: "region" }),
  C(13, { status: null, type: "notice" }),
];

export const CAMPAIGN_COUNT_QUERIES = [
  "",
  "tab=in_progress",
  "tab=drafting",
  "tab=archived",
  "tab=qa",
  "tab=completed&status=failed",
  "tab=completed&type=system",
  "tab=completed&type=update",
  "aud=region",
  "q=50%25",
  "q=update",
  "domain=community",
  "tab=archived&status=sent&type=benefit",
];

