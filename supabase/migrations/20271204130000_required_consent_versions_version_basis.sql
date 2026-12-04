-- 약관 재동의를 언어와 무관하게 버전 번호 기준으로 판정 (어드민 감사 마무리 R3 · PR7 · 결정 14).
-- 근거: docs/audit/admin-full-audit-2026-12-03.md §15-3 · 앞 정의 20271106120000_legal_document_consent_requirement.sql
--
-- 바뀌는 것: public.required_consent_versions(p_locale text) 본문만.
--   예전: d.locale = p_locale (웹은 'ko' 로 부름) — 한국어 문서만 보고 판정.
--   새로: 종류(terms·privacy)별 게시 문서를 언어 구분 없이 보고 **버전 번호로 묶는다** — 같은 번호의 ko·en = 같은 판.
--     · 판 순서 = 묶인 행의 가장 늦은 시행 시각 → 가장 늦은 게시 시각 → 번호 (시행 시각 지난 행만, 종류별 최신 40행)
--     · 판의 개정 유형 = 그 번호의 한국어 게시 행 값(정본·관리자가 실제 고른 값, 시행 여부 무관).
--       한국어 행이 없는 번호만 묶인 행 값(하나라도 'reconsent' 면 재동의).
--       (운영 확인 2026-12-04: privacy 2026-11-27-ads-sdk·meta-sdk 는 ko 'notice' + en 예전 기본값 'reconsent' —
--        「하나라도 reconsent」 규칙이면 newly_asked 34 였다. 한국어 값을 따르면 공지만.)
--     · 'terms'/'privacy' = 지금 판 번호, '*_accepted' = 지금 판부터 가장 최근 'reconsent' 판까지(최신순),
--       '*_reconsent' = 가장 최근 'reconsent' 판 번호(새 키), 'basis' = 'version'(새 키)
--   함수 서명·권한 그대로 (p_locale 은 받지만 판정에 쓰지 않음). 결과 키는 예전 키를 모두 유지 — 웹은 두 모양 모두 받음.
--   TS 사본: lib/legal/consent-version-basis.ts (어드민 동의 정책 화면·시험).
--
--     · 같은 시각의 판 순서는 번호를 collate "C"(코드값) 로 비교 — DB 기본 collation 과 무관, TS 사본과 같은 순서 (재감사).
--
-- 추가 (재감사 2026-12-04 · 게시 경쟁): 트리거 app_legal_documents_consent_requirement_guard (BEFORE INSERT OR UPDATE)
--   이용약관·개인정보 문서가 게시 상태로 쓰일 때, 같은 kind·version 의 **다른 언어 게시 문서**와 consent_requirement 가
--   다르면 예외 'consent_requirement_mismatch' (DETAIL = 그 문서의 값). 앱은 409 consent_requirement_mismatch 로 바꾼다.
--   두 관리자가 ko·en 을 동시에 게시해도 (kind, version) 단위 advisory 잠금으로 줄을 세워 한쪽이 막힌다.
--   기존 운영 데이터(privacy 2026-11-27-* 두 판: ko 'notice' · en 'reconsent')는 트리거를 만들 때 검사하지 않는다 —
--   이후 쓰기(새 게시·게시 전환·관련 칸 변경)만 막는다. 관련 칸이 그대로인 UPDATE 는 검사하지 않는다.
--
-- 바꾸지 않는 것: 문서·회원 동의 기록·마케팅 설정 (회원 데이터 쓰기 없음), 표·열 · 기존 트리거.
-- 전제: 웹이 먼저 배포되어 영어 게시에도 개정 유형을 고르게 된 뒤 적용 (안 그러면 영어 게시가 DB 기본값 'reconsent').
--
-- ───────────── 적용 전 확인 (읽기 전용, Owner 승인 전에 실행·보고) ─────────────
-- (1) 지금 게시된 문서 종류·언어·버전·개정 유형 표
--   begin read only; set local statement_timeout = '30s';
--   select kind, locale, version, consent_requirement, effective_at, published_at
--     from public.app_legal_documents
--    where kind in ('terms', 'privacy') and status = 'published'
--    order by kind, effective_at desc nulls last, locale;
--   rollback;
--   → 영어 행이 예전 게시(개정 유형을 고르지 않아 기본값 'reconsent')로 남아 있고 그 번호가 한국어 지금 판과 다르면,
--     적용 순간 그 번호가 재동의 기준이 된다. 아래 (2) 의 newly_asked 로 확인.
--
-- (2) 적용 즉시 다시 동의 대상이 되는 회원 수 예측 (예전 판정 통과 → 새 판정 실패)
--   begin read only; set local statement_timeout = '30s';
--   with old_recent as (
--     select d.kind, d.version, d.effective_at, d.published_at, d.consent_requirement,
--            row_number() over (partition by d.kind order by d.effective_at desc nulls last) as rn
--       from public.app_legal_documents d
--      where d.locale = 'ko' and d.status = 'published' and d.kind in ('terms', 'privacy')
--   ), old_eff as (
--     select r.kind, r.version, r.consent_requirement,
--            row_number() over (partition by r.kind
--              order by coalesce(r.effective_at, 'epoch'::timestamptz) desc,
--                       coalesce(r.published_at, 'epoch'::timestamptz) desc) as pos
--       from old_recent r
--      where r.rn <= 20 and (r.effective_at is null or r.effective_at <= now())
--   ), old_base as (
--     select kind, min(pos) as pos from old_eff where consent_requirement = 'reconsent' group by kind
--   ), old_acc as (
--     select e.kind, array_agg(e.version) as v
--       from old_eff e left join old_base b on b.kind = e.kind
--      where b.pos is null or e.pos <= b.pos group by e.kind
--   ), new_recent as (
--     select d.kind, d.version, d.effective_at, d.published_at, d.consent_requirement,
--            row_number() over (partition by d.kind order by d.effective_at desc nulls last) as rn
--       from public.app_legal_documents d
--      where d.status = 'published' and d.kind in ('terms', 'privacy')
--   ), new_ko as (
--     select d.kind, d.version, d.consent_requirement as ko_requirement
--       from public.app_legal_documents d
--      where d.status = 'published' and d.locale = 'ko' and d.kind in ('terms', 'privacy')
--   ), new_ed as (
--     select r.kind, r.version,
--            max(coalesce(r.effective_at, 'epoch'::timestamptz)) as eff_at,
--            max(coalesce(r.published_at, 'epoch'::timestamptz)) as pub_at,
--            bool_or(r.consent_requirement = 'reconsent') as any_reconsent
--       from new_recent r
--      where r.rn <= 40 and (r.effective_at is null or r.effective_at <= now())
--      group by r.kind, r.version
--   ), new_eff as (
--     select e.kind, e.version,
--            coalesce(k.ko_requirement = 'reconsent', e.any_reconsent) as is_reconsent,
--            row_number() over (partition by e.kind order by e.eff_at desc, e.pub_at desc, e.version collate "C" desc) as pos
--       from new_ed e
--       left join new_ko k on k.kind = e.kind and k.version = e.version
--   ), new_base as (
--     select kind, min(pos) as pos from new_eff where is_reconsent group by kind
--   ), new_acc as (
--     select e.kind, array_agg(e.version) as v
--       from new_eff e left join new_base b on b.kind = e.kind
--      where b.pos is null or e.pos <= b.pos group by e.kind
--   ), judged as (
--     select p.terms_version = any(coalesce((select v from old_acc where kind = 'terms'), '{}'))
--            and p.privacy_version = any(coalesce((select v from old_acc where kind = 'privacy'), '{}')) as old_ok,
--            p.terms_version = any(coalesce((select v from new_acc where kind = 'terms'), '{}'))
--            and p.privacy_version = any(coalesce((select v from new_acc where kind = 'privacy'), '{}')) as new_ok
--       from public.profiles p
--      where p.terms_accepted_at is not null and p.privacy_accepted_at is not null
--   )
--   select count(*) filter (where old_ok) as ok_before,
--          count(*) filter (where new_ok) as ok_after,
--          count(*) filter (where old_ok and not new_ok) as newly_asked,
--          count(*) filter (where new_ok and not old_ok) as newly_released
--     from judged;
--   rollback;
--   → newly_asked 가 0 이 아니면 적용하지 않고 Owner 에게 보고 (원인 = 위 (1) 표의 영어 'reconsent' 행).
--     게시 문서가 하나도 없는 종류는 웹이 STORE_* 기본 번호로 판정하므로 이 예측에서 빠진다.
--
-- ───────────── 되돌리기 (웹 코드는 두 모양 모두 받으므로 웹 롤백 불필요) ─────────────
--   begin;
--   drop trigger if exists app_legal_documents_consent_requirement_guard on public.app_legal_documents;
--   drop function if exists public.app_legal_documents_consent_requirement_guard();
--   create or replace function public.required_consent_versions(p_locale text)
--   returns jsonb language sql stable security invoker set search_path = public as $f$
--     with recent as (
--       select d.kind, d.version, d.effective_at, d.published_at, d.consent_requirement,
--              row_number() over (partition by d.kind order by d.effective_at desc nulls last) as rn
--         from public.app_legal_documents d
--        where d.locale = p_locale and d.status = 'published' and d.kind in ('terms', 'privacy')
--     ),
--     eff as (
--       select r.kind, r.version, r.consent_requirement,
--              row_number() over (
--                partition by r.kind
--                order by coalesce(r.effective_at, 'epoch'::timestamptz) desc,
--                         coalesce(r.published_at, 'epoch'::timestamptz) desc
--              ) as pos
--         from recent r
--        where r.rn <= 20 and (r.effective_at is null or r.effective_at <= now())
--     ),
--     baseline as (
--       select e.kind, min(e.pos) as pos from eff e where e.consent_requirement = 'reconsent' group by e.kind
--     ),
--     accepted as (
--       select e.kind, jsonb_agg(e.version order by e.pos) as versions
--         from eff e left join baseline b on b.kind = e.kind
--        where b.pos is null or e.pos <= b.pos
--        group by e.kind
--     )
--     select jsonb_build_object(
--       'terms', (select e.version from eff e where e.kind = 'terms' and e.pos = 1),
--       'privacy', (select e.version from eff e where e.kind = 'privacy' and e.pos = 1),
--       'terms_accepted', (select a.versions from accepted a where a.kind = 'terms'),
--       'privacy_accepted', (select a.versions from accepted a where a.kind = 'privacy')
--     );
--   $f$;
--   revoke all on function public.required_consent_versions(text) from public, anon, authenticated;
--   grant execute on function public.required_consent_versions(text) to service_role;
--   commit;
--
-- 운영 적용: Owner 승인 후에만. (작업자는 운영 DB 에 적용하지 않았다.)

begin;

create or replace function public.required_consent_versions(p_locale text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  -- p_locale: 서명 호환용. 판정은 언어와 무관(같은 번호의 ko·en = 같은 판).
  with recent as (
    select d.kind, d.version, d.effective_at, d.published_at, d.consent_requirement,
           row_number() over (partition by d.kind order by d.effective_at desc nulls last) as rn
      from public.app_legal_documents d
     where d.status = 'published' and d.kind in ('terms', 'privacy')
  ),
  -- 그 번호의 한국어 게시 행 개정 유형 (정본 · (kind, locale, version) 유일이라 번호당 1행)
  ko as (
    select d.kind, d.version, d.consent_requirement as ko_requirement
      from public.app_legal_documents d
     where d.status = 'published' and d.locale = 'ko' and d.kind in ('terms', 'privacy')
  ),
  editions as (
    select r.kind, r.version,
           max(coalesce(r.effective_at, 'epoch'::timestamptz)) as eff_at,
           max(coalesce(r.published_at, 'epoch'::timestamptz)) as pub_at,
           bool_or(r.consent_requirement = 'reconsent') as any_reconsent
      from recent r
     where r.rn <= 40 and (r.effective_at is null or r.effective_at <= now())
     group by r.kind, r.version
  ),
  eff as (
    select e.kind, e.version,
           coalesce(k.ko_requirement = 'reconsent', e.any_reconsent) as is_reconsent,
           row_number() over (partition by e.kind order by e.eff_at desc, e.pub_at desc, e.version collate "C" desc) as pos
      from editions e
      left join ko k on k.kind = e.kind and k.version = e.version
  ),
  baseline as (
    select e.kind, min(e.pos) as pos
      from eff e
     where e.is_reconsent
     group by e.kind
  ),
  accepted as (
    select e.kind, jsonb_agg(e.version order by e.pos) as versions
      from eff e
      left join baseline b on b.kind = e.kind
     where b.pos is null or e.pos <= b.pos
     group by e.kind
  )
  select jsonb_build_object(
    'basis', 'version',
    'terms', (select e.version from eff e where e.kind = 'terms' and e.pos = 1),
    'privacy', (select e.version from eff e where e.kind = 'privacy' and e.pos = 1),
    'terms_accepted', (select a.versions from accepted a where a.kind = 'terms'),
    'privacy_accepted', (select a.versions from accepted a where a.kind = 'privacy'),
    'terms_reconsent', (select e.version from eff e join baseline b on b.kind = e.kind and b.pos = e.pos where e.kind = 'terms'),
    'privacy_reconsent', (select e.version from eff e join baseline b on b.kind = e.kind and b.pos = e.pos where e.kind = 'privacy')
  );
$$;

revoke all on function public.required_consent_versions(text) from public, anon, authenticated;
grant execute on function public.required_consent_versions(text) to service_role;

-- 게시 경쟁 방지 (재감사): 같은 번호 = 같은 판 → 다른 언어 게시 문서와 개정 유형이 다르면 쓰지 않는다.
-- 트리거를 만들 때 기존 행은 검사하지 않는다(운영 privacy 2026-11-27-* 두 판은 그대로) — 이후 쓰기만.
create or replace function public.app_legal_documents_consent_requirement_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_other text;
begin
  if new.status is distinct from 'published' or new.kind not in ('terms', 'privacy') then
    return new;
  end if;
  -- 관련 칸(게시 상태·종류·언어·번호·개정 유형)이 그대로인 UPDATE 는 검사하지 않는다
  if tg_op = 'UPDATE'
     and old.status is not distinct from new.status
     and old.kind is not distinct from new.kind
     and old.locale is not distinct from new.locale
     and old.version is not distinct from new.version
     and old.consent_requirement is not distinct from new.consent_requirement then
    return new;
  end if;
  -- 같은 (kind, version) 게시를 줄 세운다 — 동시에 ko·en 을 게시해도 뒤 요청이 앞 요청의 커밋을 본다
  perform pg_advisory_xact_lock(hashtextextended('app_legal_documents_consent:' || new.kind || ':' || new.version, 0));
  select d.consent_requirement into v_other
    from public.app_legal_documents d
   where d.kind = new.kind
     and d.version = new.version
     and d.locale is distinct from new.locale
     and d.status = 'published'
     and d.id is distinct from new.id
     and d.consent_requirement is distinct from new.consent_requirement
   limit 1;
  if found then
    raise exception 'consent_requirement_mismatch'
      using errcode = 'P0001',
            detail = coalesce(v_other, ''),
            hint = 'Same version number = same edition. Publish with the revision type of the other language.';
  end if;
  return new;
end;
$$;

drop trigger if exists app_legal_documents_consent_requirement_guard on public.app_legal_documents;
create trigger app_legal_documents_consent_requirement_guard
  before insert or update on public.app_legal_documents
  for each row execute function public.app_legal_documents_consent_requirement_guard();

revoke all on function public.app_legal_documents_consent_requirement_guard() from public, anon, authenticated;

commit;
