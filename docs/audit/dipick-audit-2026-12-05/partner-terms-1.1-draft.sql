-- 디픽 파트너 P10 — 입점·수수료 약관 1.1 초안 (SQL C · 문서 전용, 마이그레이션 아님)
-- 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md P10
-- 적용·게시 모두 Owner 승인. 게시는 P2(샘플·시험 매장 재동의 카드 제외) 운영 반영 뒤.
-- 운영 확인(2026-12-05 읽기 전용): ko 1.0 fa6d8988-… 본문에 「원 단위 미만은 버립니다」 1회(917번째 글자),
--   en 1.0 38d92cef-… 는 해당 문장 없음("rounded down to the peso" 이미 맞음),
--   UNIQUE (kind, locale, version) · status IN ('draft','published') · consent_requirement IN ('reconsent','notice').
-- 바꾸는 문장은 ko 제5조 2) 한 문장뿐. en 은 본문 그대로 버전 짝만 맞춘다(pickStorePartnerTermsForLocale).
--
-- 시험: begin; <아래 INSERT 2개>; <확인 조회>; rollback;   → 승인 후 같은 문장을 commit

INSERT INTO public.app_legal_documents (kind, locale, title, body, version, status, consent_requirement)
SELECT kind, locale, title,
       replace(body, '원 단위 미만은 버립니다', '1페소 미만은 버립니다'),
       '1.1', 'draft', consent_requirement
  FROM public.app_legal_documents
 WHERE id = 'fa6d8988-c2db-46da-8ad3-4fe5bba47b6f'
   AND position('원 단위 미만은 버립니다' in body) > 0;   -- 0행이면 중단

INSERT INTO public.app_legal_documents (kind, locale, title, body, version, status, consent_requirement)
SELECT kind, locale, title, body, '1.1', 'draft', consent_requirement
  FROM public.app_legal_documents
 WHERE id = '38d92cef-ffd8-4273-93f8-256462303062';

-- 확인 조회: 1.1 draft 2행, ko 본문 차이가 그 한 문장뿐인지
-- SELECT d.locale, d.version, d.status,
--        replace(d.body, '1페소 미만은 버립니다', '원 단위 미만은 버립니다') = o.body AS only_that_sentence_changed
--   FROM public.app_legal_documents d
--   JOIN public.app_legal_documents o ON o.kind = d.kind AND o.locale = d.locale AND o.version = '1.0'
--  WHERE d.kind = 'store_partner_terms' AND d.version = '1.1';

-- 롤백(게시 전):
-- DELETE FROM public.app_legal_documents WHERE kind = 'store_partner_terms' AND version = '1.1' AND status = 'draft';
