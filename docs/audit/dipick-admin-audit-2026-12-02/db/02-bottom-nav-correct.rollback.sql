-- 되돌리기 — 02-bottom-nav-correct.sql (백업 dipick_audit_backup_20261202.delivery_bottom_nav_items 에서 열 단위 복구)
-- 감사 시점 운영 값: 0 내주문 /my/store-orders · 1 장바구니 /stores/cart · 2 홈 /philife (가운데) ·
--   3 내매장 /my/business (requires_store_id=true) · 4 내정보 /mypage — 모두 보이기.
-- **Owner 승인 후에만 실행.**

BEGIN;
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
  IF to_regclass('dipick_audit_backup_20261202.delivery_bottom_nav_items') IS NULL THEN
    RAISE EXCEPTION 'backup table missing — stop';
  END IF;
  IF (SELECT count(*) FROM dipick_audit_backup_20261202.delivery_bottom_nav_items) <> 5 THEN
    RAISE EXCEPTION 'backup rows <> 5 — stop';
  END IF;
END $$;

-- 가운데 부분 unique 인덱스 — 먼저 모두 해제한 뒤 백업 값으로 복구
UPDATE public.delivery_bottom_nav_items SET is_center = false WHERE is_center = true;

UPDATE public.delivery_bottom_nav_items t
   SET label = b.label,
       icon_key = b.icon_key,
       href = b.href,
       sort_order = b.sort_order,
       is_active = b.is_active,
       is_center = b.is_center,
       requires_store_id = b.requires_store_id,
       color = b.color
  FROM dipick_audit_backup_20261202.delivery_bottom_nav_items b
 WHERE t.id = b.id;

-- 정정 뒤 지워진 행이 있으면 백업에서 다시 넣는다
INSERT INTO public.delivery_bottom_nav_items
SELECT b.* FROM dipick_audit_backup_20261202.delivery_bottom_nav_items b
 WHERE NOT EXISTS (SELECT 1 FROM public.delivery_bottom_nav_items t WHERE t.id = b.id);

SELECT sort_order, label, href, icon_key, is_center, is_active, requires_store_id
  FROM public.delivery_bottom_nav_items
 ORDER BY sort_order;

COMMIT;
-- 백업 스키마 정리(30일 뒤, Owner 승인 후): DROP TABLE dipick_audit_backup_20261202.delivery_bottom_nav_items;
