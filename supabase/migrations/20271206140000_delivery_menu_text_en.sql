-- 디픽 화면 구성 S5 (2026-12-05 · Owner 「진행」) — 메뉴판 대표 카드 제목·탭 배지·바로가기 문구 영어 칸.
-- 열 추가만(널 허용). 기존 행·기존 코드에 영향 없음. 이 열이 없으면 새 코드의 메뉴 조회가 42703 으로
-- 「메뉴 없음」(업종 화면) 복구 스위치에 걸리므로 코드 배포 **전에** 운영에 적용한다.
-- 영어 문안 3줄 UPDATE 는 Owner 확인 후 별도 적용(이 파일에 넣지 않음).

alter table public.delivery_menus
  add column if not exists badge_text_en text,
  add column if not exists feature_title_en text;

alter table public.delivery_menu_shortcuts
  add column if not exists caption_en text;

comment on column public.delivery_menus.badge_text_en is '1단 상단 탭 배지 영어 (badge_text 가 있으면 필수 — 어드민 저장 검사)';
comment on column public.delivery_menus.feature_title_en is '1단 대표 카드 제목 영어 (feature_title 이 있으면 필수 — 어드민 저장 검사)';
comment on column public.delivery_menu_shortcuts.caption_en is '매장 바로가기 아래 글씨 영어 (caption 이 있으면 필수 — 어드민 저장 검사)';
