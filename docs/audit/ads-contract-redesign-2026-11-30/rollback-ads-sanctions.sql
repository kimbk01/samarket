-- 롤백: supabase/migrations/20271201120000_ads_sanctions_restrictions.sql
-- 주의: 환급 원장 행(business_cash_ledger AD_REFUND · key 'platform-popup-end-refund:<campaignId>')은
--       business_cash_ledger_no_update 트리거로 지울 수 없다 — 되돌릴 때는 ADMIN_ADJUST debit 원장으로만.
-- 주의: 표를 지우면 광고 제한·제재 종료 기록이 함께 사라진다. 먼저 백업(select … into backup 스키마) 후 실행한다.
-- 웹 코드: 구매 차단 검사(lib/ads/sanctions/restrictions.ts)는 함수가 없거나 오류면 「제한 없음」으로 통과시키고 로그만 남긴다
--   (DB 적용 전 배포·롤백 중에 모든 광고 구매가 막히지 않도록). 제재 화면·제재 종료는 함수가 없으면 오류를 돌려준다.

begin;

drop function if exists public.admin_platform_popup_owner_end_with_refund(uuid, uuid, text, text, boolean);
drop function if exists public.admin_ad_sanction_record(text, uuid, text, text, uuid, uuid, numeric);
drop function if exists public.ad_advertiser_is_restricted(text, uuid);

drop table if exists public.ad_sanction_events;
drop table if exists public.ad_advertiser_restrictions;

commit;
drop function if exists public.admin_update_platform_popup_ad_package(uuid, uuid, bigint, integer, boolean, timestamptz);

-- restore capacity guard without event exclusion: re-run the function block from supabase/migrations/20271201100000_lounge_ad_random_slots_capacity_scope.sql
