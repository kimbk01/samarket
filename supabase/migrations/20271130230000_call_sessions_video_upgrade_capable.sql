-- 음성 통화 중 영상 전환(레거시 앱 방식) 1단계 — 양쪽 앱의 「영상 전환 가능」 표시.
-- 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-4 · §5 1단계
-- Owner 「설계대로 진행」·「1단계 진행해」 2026-11-30. 운영 적용은 Owner 별도 승인 후.
--
-- 쓰기 = heartbeat PATCH(서비스 키)만, 켜기만 함(true). 읽기 = 같은 heartbeat 의 기존 조회에 포함.
-- 기본 false = 지금 설치된 모든 앱(구버전) → 영상 버튼 회색. 기존 행·기존 동작 변화 없음.
-- 롤백: 읽는 코드를 되돌리면 무해. 칸 삭제가 필요하면 아래 down 주석.

-- 칸 추가는 기존 행을 다시 쓰지 않지만(기본값 상수) 표를 잠깐 잠근다 — 오래 기다리며 heartbeat 를 막지 않게 3초 제한.
set local lock_timeout = '3s';

alter table public.community_messenger_call_sessions
  add column if not exists caller_video_upgrade_capable boolean not null default false,
  add column if not exists callee_video_upgrade_capable boolean not null default false;

comment on column public.community_messenger_call_sessions.caller_video_upgrade_capable is
  '건 사람 앱이 음성→영상 전환(레거시 방식)을 지원함 — heartbeat videoUpgradeCapable 로만 true';
comment on column public.community_messenger_call_sessions.callee_video_upgrade_capable is
  '받은 사람 앱이 음성→영상 전환(레거시 방식)을 지원함 — heartbeat videoUpgradeCapable 로만 true';

-- down (반드시 heartbeat 코드를 먼저 되돌려 배포한 뒤에만 — 코드가 칸을 읽는 동안 지우면 칸 없음 대체 조회로 돌지만 경고가 쌓인다):
-- alter table public.community_messenger_call_sessions
--   drop column if exists caller_video_upgrade_capable,
--   drop column if exists callee_video_upgrade_capable;
