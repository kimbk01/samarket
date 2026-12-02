-- 연동-1 · 배달 하단 메뉴 저장값(delivery_bottom_nav_items 5행)을 코드의 배달 고정 5칸과 같게 정정
-- 근거: docs/audit/dipick-admin-audit-v2-2026-12-02.md §3-4 연동-1 · §7 둘째 줄
--
-- !! 적용 전 Owner 결정 필요 (작업자 확인 2026-12-02, 코드 근거) !!
--   감사 문서는 「고객 앱 = 고정 5칸(주문내역·장바구니·배달홈·주문채팅·내정보)」이라고 적었지만,
--   그 5칸을 만드는 함수 composeDeliveryBottomNavDisplayTabs (lib/main-menu/delivery-bottom-nav-layout.ts) 는
--   2026-05-26(커밋 547368522) 이후 호출하는 곳이 없다. 고객 앱 배달 화면 하단은 지금 전체 하단 메뉴
--   (HOME·LOUNGE·DIPICK·telRING·MY, 어드민 「메인 하단 메뉴」 저장값)를 그대로 쓴다
--   (lib/main-menu/main-bottom-nav-split-layout.ts composeMainBottomNavDisplayTabs).
--   즉 아래 값은 「코드에 남아 있는 배달 고정 5칸」이며 고객이 지금 보는 하단과 다르다.
--   이 표는 고객 앱이 읽지 않으므로 적용해도 고객 화면은 바뀌지 않는다.
--
-- 값 출처 (코드 그대로):
--   0 주문내역 /orders/activity                                 icon orders  (resolveDeliveryOrderHistoryHref(null))
--   1 장바구니 /stores/cart                                     icon cart
--   2 DIPICK   /stores                                          icon stores  가운데 (nav_bottom_dipick_home = DIPICK)
--   3 주문채팅 /community-messenger/delivery-chats?from=delivery icon chat    (mainBottomNavMessengerTabHref("delivery"))
--   4 MY       /mypage                                          icon my      (nav.my = MY)
--   모두 보이기 · requires_store_id=false (고정 5칸에 「내매장」 없음 — 3번 행 내매장 → 주문채팅으로 바뀜)
--
-- 감사 시점 운영 값(되돌리기 기준): 0 내주문 /my/store-orders · 1 장바구니 /stores/cart · 2 홈 /philife (가운데) ·
--   3 내매장 /my/business (requires_store_id) · 4 내정보 /mypage — 모두 보이기.
-- 백업: 같은 트랜잭션에서 dipick_audit_backup_20261202.delivery_bottom_nav_items 로 5행 전체 복사.
-- 되돌리기: 02-bottom-nav-correct.rollback.sql (백업에서 복구)
-- **적용 금지 — Owner 「DB 적용」 승인 후에만 실행.**

BEGIN;
SET LOCAL statement_timeout = '30s';

-- ── 0. 건수·현재 값 대조 (다르면 전체 취소) ─────────────────────────
DO $$
DECLARE
  v text := '';
BEGIN
  IF (SELECT count(*) FROM public.delivery_bottom_nav_items) <> 5 THEN v := v || ' total'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items WHERE sort_order = 0 AND href = '/my/store-orders') THEN v := v || ' row0'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items WHERE sort_order = 1 AND href = '/stores/cart') THEN v := v || ' row1'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items WHERE sort_order = 2 AND href = '/philife' AND is_center) THEN v := v || ' row2'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items WHERE sort_order = 3 AND href = '/my/business') THEN v := v || ' row3'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items WHERE sort_order = 4 AND href = '/mypage') THEN v := v || ' row4'; END IF;
  IF (SELECT count(DISTINCT sort_order) FROM public.delivery_bottom_nav_items) <> 5 THEN v := v || ' dup_sort'; END IF;
  IF v <> '' THEN
    RAISE EXCEPTION 'delivery_bottom_nav_items mismatch:% — stop, nothing changed', v;
  END IF;
END $$;

-- ── 1. 백업 ─────────────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS dipick_audit_backup_20261202;
REVOKE ALL ON SCHEMA dipick_audit_backup_20261202 FROM PUBLIC, anon, authenticated;
CREATE TABLE dipick_audit_backup_20261202.delivery_bottom_nav_items AS
  SELECT * FROM public.delivery_bottom_nav_items;

-- ── 2. 정정 (가운데 부분 unique 인덱스 때문에 가운데 해제 먼저) ─────
UPDATE public.delivery_bottom_nav_items SET is_center = false WHERE is_center = true;

UPDATE public.delivery_bottom_nav_items
   SET label = '주문내역', href = '/orders/activity', icon_key = 'orders',
       is_center = false, is_active = true, requires_store_id = false
 WHERE sort_order = 0;
UPDATE public.delivery_bottom_nav_items
   SET label = '장바구니', href = '/stores/cart', icon_key = 'cart',
       is_center = false, is_active = true, requires_store_id = false
 WHERE sort_order = 1;
UPDATE public.delivery_bottom_nav_items
   SET label = 'DIPICK', href = '/stores', icon_key = 'stores',
       is_center = true, is_active = true, requires_store_id = false
 WHERE sort_order = 2;
UPDATE public.delivery_bottom_nav_items
   SET label = '주문채팅', href = '/community-messenger/delivery-chats?from=delivery', icon_key = 'chat',
       is_center = false, is_active = true, requires_store_id = false
 WHERE sort_order = 3;
UPDATE public.delivery_bottom_nav_items
   SET label = 'MY', href = '/mypage', icon_key = 'my',
       is_center = false, is_active = true, requires_store_id = false
 WHERE sort_order = 4;

-- ── 3. 확인 (백업 5행 · 정정 5행) ────────────────────────────────
DO $$
BEGIN
  IF (SELECT count(*) FROM dipick_audit_backup_20261202.delivery_bottom_nav_items) <> 5 THEN
    RAISE EXCEPTION 'backup rows <> 5 — stop';
  END IF;
  IF (SELECT count(*) FROM public.delivery_bottom_nav_items WHERE is_center) <> 1 THEN
    RAISE EXCEPTION 'center rows <> 1 — stop';
  END IF;
END $$;

SELECT sort_order, label, href, icon_key, is_center, is_active, requires_store_id
  FROM public.delivery_bottom_nav_items
 ORDER BY sort_order;

COMMIT;
