-- 정보 공유 어드민 4단계 — 회원 상세 「메모」(운영자 내부 메모) 보기·추가.
-- 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C11 · §5-3 S13 · 시안 §4-6.
-- 회원에게 보이지 않는 관리자 메모 — 쓰기·읽기는 서버(service_role)만. 회원 쪽지(member_admin_note_threads)와 다른 표.
-- 운영 DB 적용은 Owner 승인 후.

create table if not exists public.community_admin_member_memos (
  id bigserial primary key,
  user_id uuid not null,
  author_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

comment on table public.community_admin_member_memos is
  '정보 공유 어드민 회원 내부 메모 (운영자 전용 · 회원 비공개). API: /api/admin/community/members/[userId]/memos';

create index if not exists community_admin_member_memos_user_created_idx
  on public.community_admin_member_memos (user_id, created_at desc);

alter table public.community_admin_member_memos enable row level security;
revoke all on table public.community_admin_member_memos from anon, authenticated;
revoke all on sequence public.community_admin_member_memos_id_seq from anon, authenticated;
grant select, insert on table public.community_admin_member_memos to service_role;
grant usage, select on sequence public.community_admin_member_memos_id_seq to service_role;
