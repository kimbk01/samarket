-- 라운지 배너 자리 계약 (Owner 「권장안대로 승인, 구현해라」 2026-11-30)
-- 설계: docs/audit/lounge-pawn-banner-2026-11-30/slot-contract-design.html §3·§4·§6
-- 바꾼 것:
--   1) feed_ad_pool_capacity_settings: 위치별 진행 중 광고 상한(어드민 설정). 기본 라운지 전체 9 · 라운지 주제 6(주제별 따로 가능).
--      거래(마켓) 위치는 행이 없으면 지금처럼 3.
--   2) feed_ad_campaigns_pool_capacity_guard: 상한 3 고정 → 설정값(주제별 > 위치 기본 > 3). 그 밖은 운영 정의 그대로.
--   3) feed_ad_products.community_scope: 라운지 상품 구분 all(전체 배너) · topic(주제 배너).
--      기존 라운지 상품 3종 = 주제 배너(금액 그대로 750/1,500/2,700P) · 전체 배너 3종 신설(1,500/3,000/5,400P).
-- 함수 본문에는 비 ASCII 주석을 넣지 않는다 (운영 적용 도구가 멈춤).
-- 롤백: docs/audit/lounge-pawn-banner-2026-11-30/rollback-random-slots-capacity-scope.sql

create table if not exists public.feed_ad_pool_capacity_settings (
  placement text not null check (placement in ('TRADE_HOME', 'TRADE_CATEGORY', 'COMMUNITY_HOME', 'COMMUNITY_TOPIC')),
  target text not null default '',
  capacity integer not null check (capacity between 1 and 30),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (placement, target)
);
alter table public.feed_ad_pool_capacity_settings enable row level security;
revoke all on table public.feed_ad_pool_capacity_settings from anon, authenticated;

insert into public.feed_ad_pool_capacity_settings (placement, target, capacity)
values ('COMMUNITY_HOME', '', 9), ('COMMUNITY_TOPIC', '', 6)
on conflict (placement, target) do nothing;

create or replace function public.feed_ad_campaigns_pool_capacity_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
DECLARE
  v_place text := upper(coalesce(NEW.placement, ''));
  v_target text;
  v_cap integer;
  v_used integer;
  v_new_occ boolean;
  v_old_occ boolean;
BEGIN
  v_new_occ := lower(coalesce(NEW.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
               AND (NEW.end_at IS NULL OR NEW.end_at > now());
  IF NOT v_new_occ THEN
    RETURN NEW;
  END IF;

  v_target := CASE v_place
                WHEN 'TRADE_CATEGORY' THEN coalesce(NEW.target_category_id, '')
                WHEN 'COMMUNITY_TOPIC' THEN coalesce(NEW.target_topic_slug, '')
                ELSE ''
              END;

  IF TG_OP = 'UPDATE' THEN
    v_old_occ := lower(coalesce(OLD.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
                 AND (OLD.end_at IS NULL OR OLD.end_at > now());
    IF v_old_occ
       AND upper(coalesce(OLD.placement, '')) = v_place
       AND (CASE v_place
              WHEN 'TRADE_CATEGORY' THEN coalesce(OLD.target_category_id, '')
              WHEN 'COMMUNITY_TOPIC' THEN coalesce(OLD.target_topic_slug, '')
              ELSE ''
            END) = v_target THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT coalesce(
           (SELECT s.capacity FROM public.feed_ad_pool_capacity_settings s WHERE s.placement = v_place AND s.target = v_target AND v_target <> ''),
           (SELECT s.capacity FROM public.feed_ad_pool_capacity_settings s WHERE s.placement = v_place AND s.target = ''),
           3)
    INTO v_cap;

  PERFORM pg_advisory_xact_lock(hashtext('feed_ad_pool:' || v_place || ':' || v_target));

  SELECT count(*) INTO v_used
    FROM public.feed_ad_campaigns c
   WHERE c.id <> NEW.id
     AND upper(coalesce(c.placement, '')) = v_place
     AND CASE v_place
           WHEN 'TRADE_CATEGORY' THEN coalesce(c.target_category_id, '')
           WHEN 'COMMUNITY_TOPIC' THEN coalesce(c.target_topic_slug, '')
           ELSE ''
         END = v_target
     AND lower(coalesce(c.status, '')) NOT IN ('', 'ended', 'rejected', 'draft')
     AND (c.end_at IS NULL OR c.end_at > now());

  IF v_used >= v_cap THEN
    RAISE EXCEPTION 'feed_ad_pool_capacity_full'
      USING ERRCODE = 'P0001', DETAIL = format('%s/%s %s %s', v_used, v_cap, v_place, v_target);
  END IF;
  RETURN NEW;
END;
$function$;

alter table public.feed_ad_products add column if not exists community_scope text
  check (community_scope is null or community_scope in ('all', 'topic'));

update public.feed_ad_products
   set community_scope = 'topic',
       title_ko = replace(title_ko, '커뮤니티 피드 광고', '라운지 주제 배너'),
       title_en = replace(title_en, 'Community feed ad', 'Lounge topic banner'),
       updated_at = now()
 where domain = 'community' and community_scope is null;

insert into public.feed_ad_products (id, domain, duration_days, point_cost, title_ko, title_en, is_active, sort_order, community_scope)
values
  ('feed_banner_community_all_3', 'community', 3, 1500, '라운지 전체 배너 3일', 'Lounge-wide banner 3 days', true, 50, 'all'),
  ('feed_banner_community_all_7', 'community', 7, 3000, '라운지 전체 배너 7일', 'Lounge-wide banner 7 days', true, 55, 'all'),
  ('feed_banner_community_all_14', 'community', 14, 5400, '라운지 전체 배너 14일', 'Lounge-wide banner 14 days', true, 60, 'all')
on conflict (id) do nothing;

-- 4) 어드민 「라운지 배너 자리」 공정성 집계 — 캠페인·위치별 오늘/어제(PHT 경계는 호출 쪽) 노출 수를 DB 에서 센다 (행 수 상한에 잘리지 않게).
create or replace function public.feed_ad_lounge_impression_counts(p_since timestamptz, p_today timestamptz)
returns table (campaign_id text, placement text, today bigint, yesterday bigint)
language sql
stable
security definer
set search_path = public
as $fn$
  select e.campaign_id::text,
         coalesce(e.placement, '')::text,
         count(*) filter (where e.created_at >= p_today),
         count(*) filter (where e.created_at < p_today)
    from public.feed_ad_events e
   where e.event_type = 'impression'
     and e.created_at >= p_since
   group by 1, 2;
$fn$;

revoke all on function public.feed_ad_lounge_impression_counts(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.feed_ad_lounge_impression_counts(timestamptz, timestamptz) to service_role;
