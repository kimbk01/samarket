-- 주소 단일 정의 1단계 — 칸 추가만 (기존 값은 바꾸지 않음)
-- 설계: docs/audit/address-ssot-design-2026-12-06.md §2·§10 (Owner 「DB 추가·1단계 시작」 2026-12-06)
-- - 바랑가이 코드(PSGC 2025 2분기)·Manila 공식 구역 코드·우편번호(한국만)·위치 정밀도
-- - 나라는 PH·KR 만 (적용 전 운영 값 PH 276·KR 10 확인, 2026-12-06)
-- - 매장·주문 사본·라운지 글 지역 코드
-- 주문 세부(호수)는 기존 store_orders.delivery_detail_address 를 그대로 쓴다(같은 뜻 칸을 새로 만들지 않음).

alter table public.user_addresses
  add column if not exists barangay_code text,
  add column if not exists submunicipality_code text,
  add column if not exists postal_code text,
  add column if not exists precision text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_addresses_precision_check') then
    alter table public.user_addresses
      add constraint user_addresses_precision_check check (precision is null or precision in ('area', 'street', 'premise'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'user_addresses_country_code_check') then
    alter table public.user_addresses
      add constraint user_addresses_country_code_check check (country_code in ('PH', 'KR'));
  end if;
end $$;

comment on column public.user_addresses.barangay_code is 'PSGC 2025-2Q 바랑가이 코드(10자리). 목록 대조 1개 일치 또는 사용자 선택일 때만 채움';
comment on column public.user_addresses.submunicipality_code is 'Manila 공식 구역(PSGC 하위 구역, 14곳) 코드 — 바랑가이를 아직 안 골랐을 때 구역을 남김';
comment on column public.user_addresses.postal_code is '우편번호 — 한국만 저장, 표시 안 함 (2026-11-09 결정)';
comment on column public.user_addresses.precision is '위치 정밀도: area(시·지역만) / street(도로) / premise(건물·장소)';

alter table public.stores
  add column if not exists barangay_code text;

alter table public.store_orders
  add column if not exists delivery_barangay_code text,
  add column if not exists delivery_place_name text,
  add column if not exists delivery_street text;

alter table public.community_posts
  add column if not exists region_lgu_id text;

comment on column public.community_posts.region_lgu_id is '작성 당시 시 코드(PSGC 또는 KR:5자리) — 공개 지역 표기의 기준';
