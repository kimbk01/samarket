-- DIPICK 어드민 최종 감사 (2026-12-02) C-3 · E-6 — 입점 심사 목록(GET /api/admin/stores?page=)의
-- 상태 칩 숫자 7번(전체 + 상태 6개 head count)을 1번으로, 메뉴·옵션 수를 options_json 전체 전송 없이 DB 에서 센다.
-- Design: docs/audit/dipick-admin-final-audit-2026-12-02.md §C-3.
--
-- New functions only. Read-only (no writes). service_role only
-- (same grant pattern as admin_delivery_alert_summary, 20271203120000).
-- TS callers fall back to the previous separate queries when a function is missing (42883 / PGRST202).

-- 1) 상태별 매장 수 — 예전 head count 와 같은 조건:
--    검색 = store_name·slug·phone·kakao_id·application_request_note ilike '%term%'
--           + (term 이 uuid 면) id·owner_user_id·store_category_id·store_topic_id 일치
--           + 사장님 닉네임·핸들로 찾은 owner id 목록 (`buildAdminStoresSearchOrFilter` 와 같음)
--    거름 = store_kind·1차/2차 업종 (`applyAdminStoresExtraFilters`) · 입점 심사 범위면 샘플 제외 (`applyAdminStoresReviewScope`)
--    결과 = { all, pending, under_review, revision_requested, approved, rejected, suspended }
CREATE OR REPLACE FUNCTION public.admin_store_approval_status_counts(
  p_term text DEFAULT NULL,
  p_owner_ids uuid[] DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_topic_id uuid DEFAULT NULL,
  p_exclude_sample boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH s AS (
    SELECT st.approval_status
    FROM public.stores st
    WHERE (p_kind IS NULL OR st.store_kind = p_kind)
      AND (p_category_id IS NULL OR st.store_category_id = p_category_id)
      AND (p_topic_id IS NULL OR st.store_topic_id = p_topic_id)
      AND (NOT coalesce(p_exclude_sample, false) OR st.store_kind <> 'sample')
      AND (
        coalesce(btrim(p_term), '') = ''
        OR st.store_name ILIKE '%' || p_term || '%'
        OR st.slug ILIKE '%' || p_term || '%'
        OR st.phone ILIKE '%' || p_term || '%'
        OR st.kakao_id ILIKE '%' || p_term || '%'
        OR st.application_request_note ILIKE '%' || p_term || '%'
        OR (
          p_term ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (
            st.id::text = lower(p_term)
            OR st.owner_user_id::text = lower(p_term)
            OR st.store_category_id::text = lower(p_term)
            OR st.store_topic_id::text = lower(p_term)
          )
        )
        OR (p_owner_ids IS NOT NULL AND st.owner_user_id = ANY (p_owner_ids))
      )
  )
  SELECT jsonb_build_object(
    'all', count(*),
    'pending', count(*) FILTER (WHERE approval_status = 'pending'),
    'under_review', count(*) FILTER (WHERE approval_status = 'under_review'),
    'revision_requested', count(*) FILTER (WHERE approval_status = 'revision_requested'),
    'approved', count(*) FILTER (WHERE approval_status = 'approved'),
    'rejected', count(*) FILTER (WHERE approval_status = 'rejected'),
    'suspended', count(*) FILTER (WHERE approval_status = 'suspended')
  )
  FROM s;
$$;

REVOKE ALL ON FUNCTION public.admin_store_approval_status_counts(text, uuid[], text, uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_approval_status_counts(text, uuid[], text, uuid, uuid, boolean)
  TO service_role;

-- 2) 매장별 메뉴·옵션 수 — 예전 `summarizeAdminStoreMenuStats` 와 같은 계산:
--    메뉴 수 = 삭제(deleted) 아닌 상품 수, 옵션 수 = options_json 그룹별 options 배열 길이 합.
CREATE OR REPLACE FUNCTION public.admin_store_menu_stats(p_store_ids uuid[])
RETURNS TABLE (store_id uuid, menu_count integer, option_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.store_id,
    count(*)::integer AS menu_count,
    coalesce(sum((
      SELECT coalesce(sum(
        CASE WHEN jsonb_typeof(g -> 'options') = 'array' THEN jsonb_array_length(g -> 'options') ELSE 0 END
      ), 0)
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p.options_json) = 'array' THEN p.options_json ELSE '[]'::jsonb END
      ) AS g
    )), 0)::integer AS option_count
  FROM public.store_products p
  WHERE p.store_id = ANY (p_store_ids)
    AND p.product_status IS DISTINCT FROM 'deleted'
  GROUP BY p.store_id;
$$;

REVOKE ALL ON FUNCTION public.admin_store_menu_stats(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_store_menu_stats(uuid[]) TO service_role;
