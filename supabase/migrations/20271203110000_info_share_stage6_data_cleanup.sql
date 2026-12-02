-- 정보 공유 어드민 6단계 — 운영 데이터 정리 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-6 F1·F8 · §6 6단계 「운영 데이터 정리 — DB 승인 필요」)
-- 운영 DB 적용은 Owner 승인 후. 조사: 2026-12-03 운영 읽기 전용 조회.
--
-- 백업: 스키마 backup_info_share_stage6_20261203 (원본 30일) + archive.data_backups 압축본 1년 (docs/data-backup-retention-ssot.md).
--
-- 1) 질문 허용(F1): 앱 글쓰기가 slug = 'question' 대신 주제의 allow_question 을 보게 바뀌므로, 지금 앱 동작(질문있어요만 질문)을 그대로 두려고
--    allow_question = (slug = 'question'). 운영 조회: 9개 주제 중 8개가 true(어드민이 새 주제를 무조건 true 로 저장했기 때문).
-- 2) 영어 이름(F8): 「free Board」→「Free Board」, 「news」→「News」.
-- 3) 섹션 「dibaY」(slug dibay-comunity)(F8): 주제 0개·글 0개인데 켜져 있음 → 끔(is_active=false). 지우지 않는다.
-- 4) 주제 없는 글 4건(F8): 2026-09-13 가져온 글, 모두 숨김 상태 → 삭제 상태로(status='deleted', 트리거가 deleted_at 기록 · 30일 뒤 정리 규칙을 따름).
-- 5) 시험 댓글 8건(F8 「QA reply 1」「SSOT 실기3·4 댓글」 등) + 그 댓글에 걸린 시험 신고 2건 → 영구 삭제 (백업 후).
--    댓글 상태 불일치 2건(status deleted · is_deleted false)은 이 시험 댓글 안에 있어 같이 없어진다.
--    좋아요·수정 이력 0건(조회 확인). 답글 관계: 4c448e64 는 bcb19a5f 의 답글(둘 다 삭제 대상) · 9a2d9602 는 일반 댓글의 답글(부모는 남김).
-- slug 「phlifee」(F8)는 바꾸지 않는다 — 외부 글 가져오기 연결(20270420120100 시드의 대상 주제 slug)과 앱 주소가 이 값을 쓴다.
-- 롤백: 백업 스키마 표에서 되살린다 (update … from backup / insert … select).

BEGIN;

CREATE SCHEMA IF NOT EXISTS backup_info_share_stage6_20261203;
REVOKE ALL ON SCHEMA backup_info_share_stage6_20261203 FROM PUBLIC, anon, authenticated;

CREATE TABLE backup_info_share_stage6_20261203.community_topics AS
  SELECT * FROM public.community_topics;
CREATE TABLE backup_info_share_stage6_20261203.community_sections AS
  SELECT * FROM public.community_sections WHERE slug = 'dibay-comunity';
CREATE TABLE backup_info_share_stage6_20261203.community_posts AS
  SELECT * FROM public.community_posts WHERE topic_id IS NULL;
CREATE TABLE backup_info_share_stage6_20261203.community_comments AS
  SELECT * FROM public.community_comments WHERE id IN (
    'f6352724-9e4d-4c19-9290-f90c4686c0e3', '3448fed2-738a-48b1-9d8f-0170d6d8ea6d',
    'aecd25dd-507e-40e4-8bc8-6026ceb48739', 'b2a18849-ff28-44c9-ae10-2ca033d73dcd',
    '9462303c-c795-44ab-afc1-ee58fd9a0d48', '9a2d9602-915c-4f08-be14-e8573f3c32f3',
    '4c448e64-4aeb-42ae-8c52-8240a8b2a739', 'bcb19a5f-fff1-44ce-b53c-2ad6824fe08d');
CREATE TABLE backup_info_share_stage6_20261203.community_reports AS
  SELECT * FROM public.community_reports WHERE id IN (
    'afdd823a-7494-4482-8a63-156a931008ab', 'e6639a97-fd47-4a55-8730-35a798d227b7');

REVOKE ALL ON ALL TABLES IN SCHEMA backup_info_share_stage6_20261203 FROM PUBLIC, anon, authenticated;

INSERT INTO archive.data_backups (label, source_schema, source_table, row_count, reason,
  original_created_on, keep_original_until, keep_archive_until, payload)
SELECT 'backup_info_share_stage6_20261203', 'backup_info_share_stage6_20261203', t.tbl, t.n,
       '정보 공유 어드민 6단계 운영 데이터 정리 (질문 허용·영어 이름·빈 섹션·주제 없는 글·시험 댓글) · Owner 승인',
       current_date, current_date + 30, current_date + 365, t.payload
  FROM (
    SELECT 'community_topics' AS tbl, count(*) AS n, coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) AS payload FROM backup_info_share_stage6_20261203.community_topics x
    UNION ALL
    SELECT 'community_sections', count(*), coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM backup_info_share_stage6_20261203.community_sections x
    UNION ALL
    SELECT 'community_posts', count(*), coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM backup_info_share_stage6_20261203.community_posts x
    UNION ALL
    SELECT 'community_comments', count(*), coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM backup_info_share_stage6_20261203.community_comments x
    UNION ALL
    SELECT 'community_reports', count(*), coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM backup_info_share_stage6_20261203.community_reports x
  ) t;

-- 1) 질문 허용
UPDATE public.community_topics SET allow_question = (slug = 'question'), updated_at = now()
 WHERE allow_question IS DISTINCT FROM (slug = 'question');

-- 2) 영어 이름
UPDATE public.community_topics SET name_en = 'Free Board', updated_at = now() WHERE name_en = 'free Board';
UPDATE public.community_topics SET name_en = 'News', updated_at = now() WHERE name_en = 'news';

-- 3) 빈 섹션 끄기 (주제·글이 없을 때만)
UPDATE public.community_sections s SET is_active = false, updated_at = now()
 WHERE s.slug = 'dibay-comunity' AND s.is_active
   AND NOT EXISTS (SELECT 1 FROM public.community_topics t WHERE t.section_id = s.id)
   AND NOT EXISTS (SELECT 1 FROM public.community_posts p WHERE p.section_id = s.id);

-- 4) 주제 없는 숨김 글 → 삭제 상태
UPDATE public.community_posts SET status = 'deleted', updated_at = now()
 WHERE topic_id IS NULL AND status = 'hidden';

-- 5) 시험 신고 → 시험 댓글 (답글 먼저)
DELETE FROM public.community_reports WHERE id IN (
  'afdd823a-7494-4482-8a63-156a931008ab', 'e6639a97-fd47-4a55-8730-35a798d227b7');
DELETE FROM public.community_comments WHERE id IN (
  '4c448e64-4aeb-42ae-8c52-8240a8b2a739', '9a2d9602-915c-4f08-be14-e8573f3c32f3');
DELETE FROM public.community_comments WHERE id IN (
  'f6352724-9e4d-4c19-9290-f90c4686c0e3', '3448fed2-738a-48b1-9d8f-0170d6d8ea6d',
  'aecd25dd-507e-40e4-8bc8-6026ceb48739', 'b2a18849-ff28-44c9-ae10-2ca033d73dcd',
  '9462303c-c795-44ab-afc1-ee58fd9a0d48', 'bcb19a5f-fff1-44ce-b53c-2ad6824fe08d');

COMMIT;
