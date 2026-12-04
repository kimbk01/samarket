-- 필수 약관 버전 결과에 「다음 시행 시각」 키 추가 (요청 반복 줄이기 설계 2026-12-04 §4-2 · Owner 「승인, 진행」 2026-12-04)
-- 설계: docs/audit/supabase-request-surge-2026-12-04/request-overhead-shared-cache-design-2026-12-04.md (로컬 · 규정 2-1)
-- 앞 정의: 20271204130000_required_consent_versions_version_basis.sql (운영 정의와 같음 — 2026-12-04 pg_get_functiondef 대조)
--
-- 바뀌는 것: public.required_consent_versions(p_locale text) 결과에 키 'next_change_at' (timestamptz 또는 null) 하나 추가.
--   = 게시(published)된 이용약관·개인정보 문서 중 시행 시각(effective_at)이 아직 오지 않은 가장 이른 시각.
-- 바꾸지 않는 것: 기존 키 7개의 값·고르는 규칙·함수 서명·권한·트리거·표.
--   예전 웹 코드는 모르는 키를 무시한다(parseRequiredConsentVersionsRpc) — 웹·DB 반영 순서 무관.
--
-- 되돌리기: 20271204130000 의 create or replace function 블록을 다시 실행 (키만 빠짐, 웹은 키가 없으면 공유 기억을 쓰지 않음).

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
    'privacy_reconsent', (select e.version from eff e join baseline b on b.kind = e.kind and b.pos = e.pos where e.kind = 'privacy'),
    -- 새 키 (2026-12-05): 아직 시행 전인 게시 문서 중 가장 이른 시행 시각. 없으면 null.
    -- 웹 공유 기억은 이 시각이 지나면 값을 버리고 다시 읽는다 (시행 시각 반영이 늦어지지 않게).
    'next_change_at', (
      select min(d.effective_at)
        from public.app_legal_documents d
       where d.status = 'published' and d.kind in ('terms', 'privacy') and d.effective_at > now()
    )
  );
$$;

revoke all on function public.required_consent_versions(text) from public, anon, authenticated;
grant execute on function public.required_consent_versions(text) to service_role;

commit;
