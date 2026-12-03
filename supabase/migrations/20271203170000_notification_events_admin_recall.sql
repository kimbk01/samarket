-- 어드민 감사 5단계 NS4 · Owner 결정 8 (2026-12-03): 잘못 보낸 알림을 회원 알림함에서 회수.
-- 설계: docs/audit/admin-full-audit-2026-12-03.md §3-4 NS4 · §5-5 · §9 결정 8.
-- 운영 확인(12-03 읽기 전용): notification_events 에 숨김 열 없음(hidden_at·hidden_reason 없음).
--
-- 1) notification_events.hidden_at · hidden_reason — 관리자 회수 기록(언제·왜). 회원 화면은 이 열을 직접 읽지 않는다.
-- 2) admin_recall_notification_events(p_ids, p_reason) — 한 번에:
--    · hidden_at = now(), hidden_reason = 사유 (이미 회수한 행은 건너뜀)
--    · display_payload 에 deleted_at · inbox_dismissed_at · admin_recalled_at 표시
--      → 회원 알림함 목록·종 숫자·앱 아이콘 숫자·상세가 이미 쓰는 숨김 판정(isInboxDismissedNotificationEvent ·
--        display_payload->>deleted_at is null)이 그대로 뺀다. 회원 조회 코드·카운트 함수는 바꾸지 않는다.
--    · 읽음 상태(unread·read_at)는 바꾸지 않는다 (회원 「삭제」와 같은 DELETE WITHOUT READ 규칙).
--    · 푸시·통화 발송 경로는 건드리지 않는다 (이미 나간 푸시는 회수 대상 아님).
--
-- 비파괴: 열 추가(null 허용)·함수 추가만. 기존 행·기존 함수 변경 없음.
-- 적용 전 배포: 웹의 회수 API 는 함수가 없으면 503 notification_recall_unavailable 로 멈춘다(아무것도 쓰지 않음).
--   회원 알림함은 새 열을 읽지 않으므로 적용 전·후 모두 그대로 동작한다.
-- 롤백: drop function public.admin_recall_notification_events(uuid[], text);
--       alter table public.notification_events drop column if exists hidden_reason, drop column if exists hidden_at;
--       (회수한 행의 display_payload 표시는 회원 삭제와 같은 표시라 남는다 — 되살리려면 표시 키 3개를 지운다.)

begin;

alter table public.notification_events
  add column if not exists hidden_at timestamptz null,
  add column if not exists hidden_reason text null;

comment on column public.notification_events.hidden_at is
  '관리자가 회원 알림함에서 회수한 시각 (어드민 감사 NS4). 회원 화면은 display_payload 숨김 표시로 뺀다.';
comment on column public.notification_events.hidden_reason is
  '관리자 회수 사유 (2~500자, 감사 기록과 같은 값).';

create or replace function public.admin_recall_notification_events(
  p_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_at text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_count integer;
begin
  if char_length(v_reason) < 2 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  update public.notification_events ne
     set hidden_at = now(),
         hidden_reason = v_reason,
         display_payload = coalesce(ne.display_payload, '{}'::jsonb)
           || jsonb_build_object(
                'deleted_at', coalesce(ne.display_payload->>'deleted_at', v_at),
                'inbox_dismissed_at', coalesce(ne.display_payload->>'inbox_dismissed_at', v_at),
                'admin_recalled_at', v_at
              )
   where ne.id = any (p_ids)
     and ne.hidden_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_recall_notification_events(uuid[], text) from public;
revoke all on function public.admin_recall_notification_events(uuid[], text) from anon, authenticated;
grant execute on function public.admin_recall_notification_events(uuid[], text) to service_role;

commit;
