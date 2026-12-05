-- 통화 표 RLS — auth.uid() 를 ( SELECT auth.uid() AS uid) 로 감싸기 (Supabase 성능 경고 auth_rls_initplan 8건)
-- Owner 「통화 부분도 기능에 문제 없는 부분이라면, 처리 해야 하는 부분이다」 2026-12-06
-- 통화 변경 규정(AGENTS.md) 4번 — 통화만 단독 커밋·단독 PR. 앞 작업 20271206120000(PR #920)에서 통화 표만 뺐던 나머지.
--
-- 바뀌는 것: 정책 8개 식 안 auth.uid() 표기만. 표·컬럼·함수·트리거·권한·정책 이름·역할 변경 없음.
--   community_messenger_call_events             insert_policy · select_policy
--   community_messenger_call_log_user_hides     cm_call_log_user_hides_own
--   community_messenger_call_logs               member_policy
--   community_messenger_call_session_participants member_policy
--   community_messenger_call_sessions           member_policy
--   community_messenger_call_signals            insert_policy · member_policy
-- 결과가 같은 이유: auth.uid() 는 한 문장 안에서 값이 바뀌지 않는 함수(STABLE)라, 행마다 부르든
--   문장 시작 때 한 번 부르든(InitPlan) 같은 값이다. 바뀌는 것은 계산 횟수뿐.
-- 영향 경로: 앱의 통화 표 직접 읽기·쓰기(사용자 토큰)와 Realtime postgres_changes 전달
--   (lib/call/call-realtime.ts · call-v4-incoming-realtime-feed.ts · incoming-call-realtime-preview.ts 등) — 허용 행 동일.
--   서버(service_role)는 RLS 를 거치지 않아 영향 없음. 네이티브·구 바이너리 무관(DB 정책만).
-- 운영 되돌림 시험(2026-12-06): 비회원 + 통화 많은 회원 5명 × 통화 표 6개 읽기 36건 전후 동일(27건 행 있음),
--   정책 8개 모두 감싼 표기 외 글자 동일.
-- 되돌림: 바꾸기 전 정의는 archive.data_backups label advisor_lints_20261206 (public 정책 389개, 이 8개 포함).
--   또는 아래 식에서 ( SELECT auth.uid() AS uid) → auth.uid() 로 바꿔 ALTER POLICY.
-- 운영 적용: 2026-12-06 03:28 PHT (진행 중 통화 0건 확인 후) · 적용 뒤 미감쌈 0/8 · 성능 경고 WARN 0.

DO $call_initplan$
DECLARE
  v_p record;
  v_q text;
  v_c text;
  v_n int := 0;
  v_re constant text := '(?<!SELECT )auth\.uid\(\)';
  v_to constant text := '( SELECT auth.uid() AS uid)';
BEGIN
  FOR v_p IN
    SELECT tablename, policyname, qual, with_check FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename IN (
         'community_messenger_call_events', 'community_messenger_call_log_user_hides',
         'community_messenger_call_logs', 'community_messenger_call_session_participants',
         'community_messenger_call_sessions', 'community_messenger_call_signals')
       AND (coalesce(qual, '') ~ v_re OR coalesce(with_check, '') ~ v_re)
  LOOP
    v_q := CASE WHEN v_p.qual IS NULL THEN NULL ELSE regexp_replace(v_p.qual, v_re, v_to, 'g') END;
    v_c := CASE WHEN v_p.with_check IS NULL THEN NULL ELSE regexp_replace(v_p.with_check, v_re, v_to, 'g') END;
    EXECUTE format('ALTER POLICY %I ON public.%I%s%s', v_p.policyname, v_p.tablename,
      CASE WHEN v_q IS NOT NULL THEN ' USING (' || v_q || ')' ELSE '' END,
      CASE WHEN v_c IS NOT NULL THEN ' WITH CHECK (' || v_c || ')' ELSE '' END);
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'call rls initplan: % policies', v_n;
END
$call_initplan$;
