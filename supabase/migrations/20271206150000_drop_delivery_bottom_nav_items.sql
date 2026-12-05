-- 디픽 화면 감사 2026-12-05 S3: 쓰지 않는 배달 하단 5탭 표 삭제.
-- 앱 코드·뷰·함수·외래키 참조 0건 확인(2026-12-05). 운영 적용 2026-12-05 23:2x PHT (백업 backup_delivery_bottom_nav_items_20261205, 5행 · 원본 2027-01-04 삭제 기한).
-- 롤백: 백업 표에서 create table public.delivery_bottom_nav_items as select * from public.backup_delivery_bottom_nav_items_20261205; (제약·RLS 는 이전 마이그레이션 정의 참고)
create table if not exists public.backup_delivery_bottom_nav_items_20261205 as select * from public.delivery_bottom_nav_items;
drop table if exists public.delivery_bottom_nav_items;
