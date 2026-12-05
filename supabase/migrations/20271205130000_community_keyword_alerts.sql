-- 정보 공유 키워드 알림 — 실제로 저장·알림 (docs/audit/info-share-read-audit-2026-12-05.md §7 · Owner 「구현 진행」 2026-12-05)
-- 감사 결과: 상세 「비슷한 게시글이 올라오면 바로 알려드릴까요?」 태그는 기기 localStorage 에만 저장되고 알림 경로 0 (A1·A2).
-- 1) 표 community_keyword_alerts — 같은 회원·같은 키워드(대소문자 무시) 1개 · 회원당 30개 · RLS 본인 읽기만
--    쓰기는 서버(service_role) API 만 (20271127200000 클라이언트 직접 쓰기 잠금과 같은 규칙).
-- 2) 알림 항목 소리 키 item_community_keyword_alert 시드 — 지금 댓글 알림과 같은 채널·음원 (새 Android 채널 없음).
--
-- 롤백:
--   DELETE FROM public.notification_sound_mappings WHERE event_key = 'item_community_keyword_alert';
--   DELETE FROM public.notification_sound_events WHERE event_key = 'item_community_keyword_alert';
--   DROP TABLE IF EXISTS public.community_keyword_alerts;
--   DROP FUNCTION IF EXISTS public.community_keyword_alerts_enforce_cap();

create table if not exists public.community_keyword_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  keyword text not null check (char_length(btrim(keyword)) between 2 and 30),
  keyword_norm text generated always as (lower(btrim(keyword))) stored,
  created_at timestamptz not null default now(),
  constraint community_keyword_alerts_user_keyword_key unique (user_id, keyword_norm)
);

create index if not exists idx_community_keyword_alerts_user_created
  on public.community_keyword_alerts (user_id, created_at desc);
create index if not exists idx_community_keyword_alerts_keyword_norm
  on public.community_keyword_alerts (keyword_norm);

alter table public.community_keyword_alerts enable row level security;
revoke insert, update, delete on public.community_keyword_alerts from anon, authenticated;
drop policy if exists community_keyword_alerts_select_own on public.community_keyword_alerts;
create policy community_keyword_alerts_select_own on public.community_keyword_alerts
  for select to authenticated using (user_id = auth.uid());

-- 회원당 30개 상한 (화면·API 와 같은 값 — lib/community/keyword-alerts/keyword-alert-contract.ts)
create or replace function public.community_keyword_alerts_enforce_cap()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  perform pg_advisory_xact_lock(hashtext('community_keyword_alerts:' || new.user_id::text));
  -- 이미 있는 키워드는 상한 검사 없이 넘겨 unique(23505 = 이미 켜짐)로 끝나게 한다 (BEFORE 에서는 계산 칸이 비어 있어 직접 계산)
  if exists (
    select 1 from public.community_keyword_alerts
     where user_id = new.user_id and keyword_norm = lower(btrim(new.keyword))
  ) then
    return new;
  end if;
  if (select count(*) from public.community_keyword_alerts where user_id = new.user_id) >= 30 then
    raise exception 'keyword_alert_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
revoke all on function public.community_keyword_alerts_enforce_cap() from public, anon, authenticated;

drop trigger if exists trg_community_keyword_alerts_cap on public.community_keyword_alerts;
create trigger trg_community_keyword_alerts_cap
  before insert on public.community_keyword_alerts
  for each row execute function public.community_keyword_alerts_enforce_cap();

-- 알림 항목 소리 키 (notification-item-sound-seeds.ts 와 같은 값 — 테스트가 대조)
WITH seeds(event_key, label_ko, label_en, domain, audience, channel_from, mapping_from) AS (
  VALUES
  ('item_community_keyword_alert', '키워드 알림', 'Keyword alert', 'community', 'receiver', 'community_comment_received', 'community_comment_received')
)
INSERT INTO public.notification_sound_events (
  event_key, label_ko, label_en, domain, audience, direction, default_asset_id, fallback_event_key,
  android_channel_id, ios_sound_name, vibration_enabled, priority, can_room_mute, enabled, legacy_source
)
SELECT
  s.event_key, s.label_ko, s.label_en, s.domain, s.audience, 'inbound', m.default_asset_id, s.mapping_from,
  c.android_channel_id, m.ios_sound_name, m.vibration_enabled, m.priority, m.can_room_mute, true, NULL
FROM seeds s
JOIN public.notification_sound_events c ON c.event_key = s.channel_from
JOIN public.notification_sound_events m ON m.event_key = s.mapping_from
WHERE NOT EXISTS (SELECT 1 FROM public.notification_sound_events e WHERE e.event_key = s.event_key);

WITH seeds(event_key, mapping_from) AS (
  VALUES ('item_community_keyword_alert', 'community_comment_received')
)
INSERT INTO public.notification_sound_mappings (
  event_key, asset_id, use_device_default, volume, repeat_count, cooldown_seconds, vibration_enabled, priority, enabled
)
SELECT s.event_key, src.asset_id, src.use_device_default, src.volume, src.repeat_count, src.cooldown_seconds,
  src.vibration_enabled, src.priority, src.enabled
FROM seeds s
JOIN public.notification_sound_mappings src ON src.event_key = s.mapping_from
WHERE NOT EXISTS (SELECT 1 FROM public.notification_sound_mappings x WHERE x.event_key = s.event_key);

-- 새 글 게시 때 1번: 글(제목·본문·태그) 안에 든 키워드를 등록한 회원 (서버 전용)
-- 롤백: DROP FUNCTION IF EXISTS public.community_keyword_alert_matches(text, uuid);
create or replace function public.community_keyword_alert_matches(p_text text, p_author_id uuid)
returns table (user_id uuid, keyword text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select distinct on (a.user_id) a.user_id, a.keyword
    from public.community_keyword_alerts a
   where p_text is not null
     and a.user_id is distinct from p_author_id
     and position(a.keyword_norm in lower(p_text)) > 0
   order by a.user_id, char_length(a.keyword_norm) desc
   limit 1000;
$function$;
revoke all on function public.community_keyword_alert_matches(text, uuid) from public, anon, authenticated;
grant execute on function public.community_keyword_alert_matches(text, uuid) to service_role;
