-- 디픽 광고 감사 2026-12-05 A13 — 캠페인 없는 광고 잔여 행 정리 SQL 초안
-- !!! 실행 금지 — 문서 전용. 실행 = Owner 승인 후 (운영 시험 저장 규칙 8번 준용) !!!
-- 마이그레이션 아님(데이터 1회 정리). 설계: docs/audit/dipick-audit-2026-12-05/design-ads.md §A13
-- 실행 전 같은 문장을 begin; … rollback; 으로 한 번 돌려 건수 확인. 건수가 주석의 기대와 다르면 commit 하지 말고 중단·보고.
-- 보존: 감사 기록 200 · 노출 기록 29 · 노출이 참조하는 소재 1(archived_at 표시). 삭제: 소재 43 · 스냅샷 1 · 레거시 spend 1.
-- 파일 정리(5번 결과, 기대 20개)는 Storage API copy(→ backup/dipick_ads_20261205/<원래 경로>) 후 remove — SQL 로 storage.objects 를 지우지 않음.
-- 백업 보관: 원본 2027-01-04 · 압축본(archive.data_backups) 2027-12-05.

begin;
set local statement_timeout = '60s';

-- 0) 전제: 캠페인 0건일 때만 (하나라도 있으면 이 줄 결과를 보고 중단)
select (select count(*) from public.store_paid_ad_campaigns) paid,
       (select count(*) from public.store_banner_ad_campaigns) banner;   -- 둘 다 0 이어야 함

-- 1) 백업
create schema if not exists backup_dipick_ads_20261205;
create table backup_dipick_ads_20261205.delivery_ad_creatives as
  select * from public.delivery_ad_creatives;                                   -- 44
create table backup_dipick_ads_20261205.delivery_ad_campaign_commercial_snapshots as
  select * from public.delivery_ad_campaign_commercial_snapshots s
  where not exists (select 1 from public.store_paid_ad_campaigns c where c.id = s.campaign_id)
    and not exists (select 1 from public.store_banner_ad_campaigns c where c.id = s.campaign_id);  -- 1
create table backup_dipick_ads_20261205.delivery_ad_store_cash_spends as
  select * from public.delivery_ad_store_cash_spends where status = 'REFUNDED'; -- 1

insert into archive.data_backups (label, source_schema, source_table, row_count, reason, original_created_on, keep_original_until, keep_archive_until, payload)
select 'backup_dipick_ads_20261205', 'backup_dipick_ads_20261205', t.name, t.n,
       '2026-12-05 디픽 광고 감사 A13 — 캠페인 없는 광고 잔여 행 정리 전 백업',
       date '2026-12-05', date '2027-01-04', date '2027-12-05', t.payload
from (
  select 'delivery_ad_creatives' name, count(*) n, jsonb_agg(to_jsonb(x)) payload from backup_dipick_ads_20261205.delivery_ad_creatives x
  union all select 'delivery_ad_campaign_commercial_snapshots', count(*), jsonb_agg(to_jsonb(x)) from backup_dipick_ads_20261205.delivery_ad_campaign_commercial_snapshots x
  union all select 'delivery_ad_store_cash_spends', count(*), jsonb_agg(to_jsonb(x)) from backup_dipick_ads_20261205.delivery_ad_store_cash_spends x
) t;

-- 2) 삭제 (FK 순서: spend → 스냅샷 → 소재)
delete from public.delivery_ad_store_cash_spends s
 using backup_dipick_ads_20261205.delivery_ad_store_cash_spends b where s.id = b.id;            -- 1
delete from public.delivery_ad_campaign_commercial_snapshots s
 using backup_dipick_ads_20261205.delivery_ad_campaign_commercial_snapshots b where s.id = b.id; -- 1
update public.delivery_ad_creatives c set archived_at = now(), updated_at = now()
 where exists (select 1 from public.delivery_ad_impression_events e where e.creative_id = c.id); -- 1 (보존·보관 표시)
delete from public.delivery_ad_creatives c
 where not exists (select 1 from public.delivery_ad_impression_events e where e.creative_id = c.id)
   and not exists (select 1 from public.store_banner_ad_campaigns b where b.creative_id = c.id);  -- 43

-- 3) 대조 (기대: spends 0 · snapshots 0 · creatives 1(archived) · 노출 29 · 감사 200 그대로)
select (select count(*) from public.delivery_ad_store_cash_spends) spends,
       (select count(*) from public.delivery_ad_campaign_commercial_snapshots) snaps,
       (select count(*) from public.delivery_ad_creatives) creatives,
       (select count(*) from public.delivery_ad_impression_events) impressions,
       (select count(*) from public.delivery_ad_audit_logs) audits;
commit;  -- 시험 실행 때는 rollback

-- 5) (commit 뒤 · 읽기 전용) 파일 정리 대상 — 광고 폴더 파일 중 남은 소재가 가리키지 않는 것 (기대 20개)
begin read only;
select o.bucket_id, o.name, o.metadata->>'size' as bytes
  from storage.objects o
 where o.bucket_id = 'admin-notification-campaign-images'
   and o.name like '\_admin/delivery-ads/banner/%'
   and not exists (select 1 from public.delivery_ad_creatives c where c.asset_path like '%' || o.name);
rollback;
