-- 롤백 (20271201100000 라운지 배너 자리 계약) — 적용 전 운영 정의로 되돌린다.
-- 주의: 전체 배너 상품으로 신청·진행 중인 광고가 있으면 먼저 정리한 뒤 실행.
CREATE OR REPLACE FUNCTION public.feed_ad_campaigns_pool_capacity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_place text := upper(coalesce(NEW.placement, ''));
  v_target text;
  v_cap integer := 3;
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

drop function if exists public.feed_ad_lounge_impression_counts(timestamptz, timestamptz);
delete from public.feed_ad_products where id in ('feed_banner_community_all_3', 'feed_banner_community_all_7', 'feed_banner_community_all_14');
update public.feed_ad_products set title_ko = replace(title_ko, '라운지 주제 배너', '커뮤니티 피드 광고'), title_en = replace(title_en, 'Lounge topic banner', 'Community feed ad') where domain = 'community';
alter table public.feed_ad_products drop column if exists community_scope;
drop table if exists public.feed_ad_pool_capacity_settings;
