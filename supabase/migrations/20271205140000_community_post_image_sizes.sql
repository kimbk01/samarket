-- 정보 공유 글 사진 원래 크기 (info-share-read 2026-12-05 · Owner 「남은 위험 부분이 없도록 … 정확히 구현」)
-- 예전: 크기 저장 없음 → 글 상세가 사진을 받기 전 자리를 4:3 으로 잡고, 받은 뒤 원래 비율로 칸 높이가 바뀜.
-- 지금: 사진을 올릴 때 서버가 잰 가로·세로를 저장 경로(post-images)별로 남긴다. 경로는 매번 새 uuid·덮어쓰기 없음 → 값이 바뀌지 않음.
-- 쓰기·읽기 모두 서버(service_role)만 — 클라이언트 접근 없음.
--
-- 롤백: DROP TABLE IF EXISTS public.community_post_image_sizes;

create table if not exists public.community_post_image_sizes (
  path text primary key check (char_length(path) between 1 and 400),
  width integer not null check (width between 1 and 20000),
  height integer not null check (height between 1 and 20000),
  created_at timestamptz not null default now()
);

alter table public.community_post_image_sizes enable row level security;
revoke all on public.community_post_image_sizes from anon, authenticated;
