-- 운영 데이터 백업 보관 단일 정의 (docs/data-backup-retention-ssot.md · Owner 「적용안대로 진행」 2026-12-02)
-- 1단계: 원본 형태 30일(백업 스키마/표 그대로) → 2단계: 압축본 1년(archive.data_backups, jsonb 는 DB 가 TOAST 로 자동 압축)
-- 접근: postgres · service_role 만. anon · authenticated 차단.

create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;
grant usage on schema archive to service_role;

create table if not exists archive.data_backups (
  id uuid primary key default gen_random_uuid(),
  label text not null,                 -- 백업 묶음 이름 (예: backup_point_reset_20261201)
  source_schema text not null,
  source_table text not null,
  row_count integer not null check (row_count >= 0),
  reason text not null,                -- 왜 백업했는지 (작업 · Owner 지시)
  created_at timestamptz not null default now(),
  original_created_on date not null,   -- 원본 백업을 만든 날
  keep_original_until date not null,   -- 원본 형태(스키마/표)를 지울 수 있는 날 (1단계 30일)
  keep_archive_until date not null,    -- 이 압축본을 지울 수 있는 날 (2단계 1년)
  original_dropped_at timestamptz,     -- 원본 형태를 지운 시각
  payload jsonb not null,              -- 표 전체 행 (jsonb 배열)
  unique (label, source_table),
  check (jsonb_typeof(payload) = 'array' and jsonb_array_length(payload) = row_count),
  check (keep_original_until >= original_created_on and keep_archive_until > keep_original_until)
);

alter table archive.data_backups enable row level security;
revoke all on archive.data_backups from public, anon, authenticated;
grant select, insert, update on archive.data_backups to service_role;

comment on table archive.data_backups is
  '운영 데이터 백업 압축 보관 목록 (docs/data-backup-retention-ssot.md). 기한은 이 표가 기준. 삭제는 Owner 승인 후.';
