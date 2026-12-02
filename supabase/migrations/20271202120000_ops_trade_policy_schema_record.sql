-- 감사 v3 6-3 (2026-12-02 · Owner 「권장안대로 진행」): 스키마 드리프트 기록만.
-- 운영에는 이미 있는 표(`ops_trade_policy` — 구매 확정 자동 처리·평가 기한, RLS 켜짐·정책 없음, 행 1개 7/14)를
-- 저장소에 그대로 남긴다. 운영 정의와 같아서 운영에 다시 실행해도 바뀌는 것이 없다 (`if not exists` · `on conflict do nothing`).
-- 읽기·쓰기는 서버(service role)만: /api/admin/ops-trade-policy · 거래 확정 흐름.

create table if not exists public.ops_trade_policy (
  id integer not null default 1 primary key,
  buyer_auto_confirm_days integer not null default 7,
  buyer_review_deadline_days integer not null default 14,
  updated_at timestamptz not null default now(),
  constraint ops_trade_policy_singleton check (id = 1)
);

alter table public.ops_trade_policy enable row level security;

insert into public.ops_trade_policy (id) values (1) on conflict (id) do nothing;
