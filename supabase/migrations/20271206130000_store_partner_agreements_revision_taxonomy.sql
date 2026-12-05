-- 디픽 파트너 P3·P9 (2026-12-05 설계 docs/audit/dipick-audit-2026-12-05/design-partner.md SQL A)
-- 운영 현재 정의(2026-12-05 읽기 전용 조회)와 대조:
--   store_partner_agreements_source_check  = CHECK (source = ANY (ARRAY['application','reconsent']))
--   store_partner_agreements_store_version_uidx = UNIQUE (store_id, document_version)  (제약 + 같은 이름 인덱스)
--   동의 행 0행 · 추가만 트리거(store_partner_agreements_append_only) 유지
-- 1) source 에 'revision'(보완 제출 때 업종 변경 서약) 추가
-- 2) 고유 기준을 (매장, 버전, 업종, 세부업종) 으로 넓힘 — 업종이 바뀌면 같은 버전으로 다시 서명
-- 3) 서명 당시 주문당 고정 수수료(PHP) 기록 열 — 표시·기록만 (금액 계산은 DB 트리거만)

ALTER TABLE public.store_partner_agreements
  DROP CONSTRAINT store_partner_agreements_source_check,
  ADD CONSTRAINT store_partner_agreements_source_check
    CHECK (source IN ('application', 'reconsent', 'revision'));

ALTER TABLE public.store_partner_agreements
  DROP CONSTRAINT store_partner_agreements_store_version_uidx;

CREATE UNIQUE INDEX store_partner_agreements_store_version_tax_uidx
  ON public.store_partner_agreements (
    store_id,
    document_version,
    coalesce(store_category_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(store_topic_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

ALTER TABLE public.store_partner_agreements
  ADD COLUMN fixed_fee_php_after numeric(12, 0) NULL
    CONSTRAINT store_partner_agreements_fixed_fee_php_after_check
      CHECK (fixed_fee_php_after IS NULL OR fixed_fee_php_after >= 0);

COMMENT ON COLUMN public.store_partner_agreements.fixed_fee_php_after IS
  '서명 당시 주문당 고정 수수료(PHP, store_partner_fee_percent_for_taxonomy.fixed_fee) — 표시·기록만';

-- 롤백 (revision 행·업종만 다른 같은 버전 행이 0건일 때만):
-- DROP INDEX public.store_partner_agreements_store_version_tax_uidx;
-- ALTER TABLE public.store_partner_agreements ADD CONSTRAINT store_partner_agreements_store_version_uidx UNIQUE (store_id, document_version);
-- ALTER TABLE public.store_partner_agreements DROP CONSTRAINT store_partner_agreements_source_check,
--   ADD CONSTRAINT store_partner_agreements_source_check CHECK (source IN ('application', 'reconsent'));
-- ALTER TABLE public.store_partner_agreements DROP COLUMN fixed_fee_php_after;
