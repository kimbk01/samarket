-- 2026-12-06 내정보 요약·홈 회원 카드 숫자 = DB 함수 1번 (Owner 「1·2·3번 구현 승인」 2026-12-06 · 수정 D).
-- 예전: `/api/me/mypage-summary` 가 숫자마다 목록 전체를 읽고 개수만 셌다(요청 1번 ≈ Supabase 14번),
--       `/api/home/hero-card` 도 같은 함수 일부(6번).
-- 이 함수는 지금 TS 로더와 **같은 조건·같은 상한**으로 개수만 돌려준다(화면 값 불변):
--   salesActiveCount       ↔ loadMyPostsServer + filterMyProductsByListingAxis(..., "active")
--                            (판매자 삭제·관리자 삭제 제외 · 숨김/blinded/deleted 제외 · sold·completed 제외)
--   favoritesCount         ↔ loadFavoritePostsServer (글이 남은 찜 · status=hidden 이면서 admin_deleted 인 글 제외)
--   offersReceivedPending  ↔ listPriceOffers(role seller) 최근 100건 중 pending (모르는 상태값 = pending)
--   communityPostsCount    ↔ listCommunityPostsForUserResult (is_hidden=false · status=active · 최근 100건 상한)
--   neighborFollowCount    ↔ countNeighborFollows (프로필 있음 · 탈퇴·차단 숨김 · 자기 자신 제외)
--   storeOrdersActiveCount ↔ loadBuyerStoreOrderTabCounts.active (숨긴 주문 제외 · 진행 상태 6개)
--   pointsBalance          ↔ readUserPointBalanceResult (프로필 없으면 0)
--   couponsAvailableCount  ↔ loadCustomerCouponWalletCards(tab all) 만료 빠른 순 200건 중 「보유」(available·expiring)
--   giftCertificatesOwned  ↔ loadGiftWalletOverviewSummary.owned (300건 상한 · ACTIVE·GIFT_LOCKED)
--   trust                  ↔ loadMypageSummaryTrustServer (스냅숏 % 우선, 프로필 없으면 null = 「확인 불가」)
-- p_fields: 고른 칸만 계산(null = 전부). 고르지 않은 칸은 null.
-- 권한: SECURITY INVOKER · service_role 전용. 쓰기 없음(stable). 새 인덱스 없음(모든 조건이 기존 인덱스 사용).

create or replace function public.member_home_summary_counts(
  p_user uuid,
  p_fields text[] default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  ws constant text := E' \t\n\r\f\v';
  v_out jsonb := '{}'::jsonb;
  v_points integer;
  v_trust numeric;
  v_manner numeric;
  v_snap numeric;
  v_found boolean;
begin
  if p_user is null then
    return null;
  end if;

  if p_fields is null or 'salesActiveCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('salesActiveCount', (
      select count(*)
      from public.posts p
      where p.user_id = p_user
        and p.owner_state <> 'owner_deleted'
        and p.moderation_state <> 'admin_deleted'
        and lower(p.status) not in ('hidden', 'blinded', 'deleted')
        and lower(btrim(p.status, ws)) <> 'sold'
        and lower(btrim(p.seller_listing_state, ws)) <> 'completed'
    ));
  end if;

  if p_fields is null or 'favoritesCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('favoritesCount', (
      select count(*)
      from public.favorites f
      join public.posts p on p.id = f.post_id
      where f.user_id = p_user::text
        and not (lower(p.status) = 'hidden' and p.moderation_state = 'admin_deleted')
    ));
  end if;

  if p_fields is null or 'offersReceivedPending' = any(p_fields) then
    v_out := v_out || jsonb_build_object('offersReceivedPending', (
      select count(*)
      from (
        select o.status
        from public.price_offers o
        where o.seller_id = p_user
        order by o.created_at desc
        limit 100
      ) o
      where lower(btrim(o.status, ws)) not in ('accepted', 'rejected', 'withdrawn')
    ));
  end if;

  if p_fields is null or 'communityPostsCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('communityPostsCount', (
      select count(*)
      from (
        select 1
        from public.community_posts c
        where c.user_id = p_user
          and c.is_hidden = false
          and c.status = 'active'
        order by c.created_at desc
        limit 100
      ) c
    ));
  end if;

  if p_fields is null or 'neighborFollowCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('neighborFollowCount', (
      select count(*)
      from public.user_relationships r
      join public.profiles pr on pr.id = r.target_user_id
      where r.user_id = p_user
        and r.type = 'neighbor_follow'
        and r.target_user_id <> p_user
        and pr.deleted_at is null
        and lower(btrim(pr.status, ws)) not in ('deleted', 'withdrawn', 'deactivated', 'blocked')
    ));
  end if;

  if p_fields is null or 'storeOrdersActiveCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('storeOrdersActiveCount', (
      select count(*)
      from public.store_orders so
      where so.buyer_user_id = p_user
        and so.order_status in ('pending', 'accepted', 'preparing', 'delivering', 'ready_for_pickup', 'arrived')
        and not exists (
          select 1 from public.store_order_buyer_hides h
          where h.buyer_user_id = p_user and h.order_id = so.id
        )
    ));
  end if;

  if p_fields is null or 'pointsBalance' = any(p_fields) or 'trust' = any(p_fields) then
    select pr.points, pr.trust_score, pr.manner_score, true
      into v_points, v_trust, v_manner, v_found
    from public.profiles pr
    where pr.id = p_user;
    v_found := coalesce(v_found, false);

    if p_fields is null or 'pointsBalance' = any(p_fields) then
      v_out := v_out || jsonb_build_object('pointsBalance', case when v_found then coalesce(v_points, 0) else 0 end);
    end if;

    if p_fields is null or 'trust' = any(p_fields) then
      if v_found then
        select s.manner_battery_percent into v_snap
        from public.member_trust_snapshots s
        where s.member_id = p_user;
        v_out := v_out || jsonb_build_object('trust', jsonb_build_object(
          'trust_score', coalesce(v_snap, v_trust),
          'manner_score', v_manner
        ));
      else
        v_out := v_out || jsonb_build_object('trust', null);
      end if;
    end if;
  end if;

  if p_fields is null or 'couponsAvailableCount' = any(p_fields) then
    v_out := v_out || jsonb_build_object('couponsAvailableCount', (
      select count(*)
      from (
        select e.status, e.expires_at, c.lifecycle_state
        from public.coupon_user_entitlements e
        left join public.store_coupon_campaigns c on c.id = e.campaign_id
        where e.buyer_user_id = p_user
        order by e.expires_at asc
        limit 200
      ) e
      where e.status in ('available', 'restored')
        and coalesce(e.lifecycle_state, '') <> 'revoked'
        and e.expires_at > now()
    ));
  end if;

  if p_fields is null or 'giftCertificatesOwned' = any(p_fields) then
    v_out := v_out || jsonb_build_object('giftCertificatesOwned', (
      select count(*)
      from (
        select g.status
        from public.gift_certificate_instances g
        where g.current_owner_user_id = p_user
        limit 300
      ) g
      where g.status in ('ACTIVE', 'GIFT_LOCKED')
    ));
  end if;

  return v_out;
end;
$$;

revoke all on function public.member_home_summary_counts(uuid, text[]) from public, anon, authenticated;
grant execute on function public.member_home_summary_counts(uuid, text[]) to service_role;

comment on function public.member_home_summary_counts(uuid, text[]) is
  '내정보 요약·홈 회원 카드 숫자 1번 조회 — TS 로더와 같은 조건·상한 (2026-12-06 수정 D). service_role 전용.';
