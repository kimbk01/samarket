-- Supabase Security · Performance Advisor 정리 (project ckdosyydvgzqwpbwuhon)
-- 근거 CSV 3개 (observed 2026-12-05T18:45:26Z, Owner 「supabase 의 경고 애러 부분을 원인을 해결 해줘」 2026-12-06)
--
-- [보안 ERROR] rls_disabled_in_public 2
--   원인: 12-05 디픽 작업 백업 표 2개를 public 에 만들었다
--         (docs/audit/dipick-audit-2026-12-05/screen-shelf-cleanup.sql · screen-bottom-nav-drop.sql).
--         docs/data-backup-retention-ssot.md §2 「새 백업 표를 public 스키마에 만들지 않는다」 위반.
--   수정: 백업 스키마 backup_dipick_20261205 로 옮기고(원본 30일) archive.data_backups 에 압축본 등록(1년).
--
-- [보안 WARN] function_search_path_mutable 18
--   원인: SQL 함수 18개를 search_path 고정 없이 만들었다. 본문은 그대로, search_path 만 고정.
--
-- [보안 WARN] anon/authenticated_security_definer_function_executable 6 함수 × 2
--   원인: CREATE FUNCTION 기본 권한(PUBLIC EXECUTE) 과 이전 마이그레이션의 GRANT anon, authenticated.
--   - 트리거 함수 4개: 트리거는 EXECUTE 권한 없이 동작 → 고객 역할 EXECUTE 회수.
--   - trade_list_page · store_public_menu_open: 호출처는 서버 전용 키(service_role)뿐
--     (lib/supabase/resolve-posts-read-clients.ts 서비스 롤 우선 · lib/stores/try-supabase-stores.ts getSupabaseServer)
--     → 고객 역할 EXECUTE 회수, service_role 유지.
--
-- [성능 WARN] duplicate_index 7 — 같은 정의의 인덱스 중 1개만 남김 (남길 쪽 선정은 20270708150200 표 그대로).
-- [성능 WARN] multiple_permissive_policies 143 (45표)
--   같은 역할·같은 동작에 허용 정책이 여러 개 → 표·동작마다 정책 1개로 합침.
--   허용 정책은 원래 OR 로 합쳐지므로 결과 권한은 같다. 역할이 섞인 동작은 anon · authenticated 정책으로 나눔(§5).
-- [성능 WARN] auth_rls_initplan 293 — auth.uid() → ( SELECT auth.uid() AS uid) (행마다 다시 계산하지 않음, 결과 같음).
--   제외: 통화 표(이름에 call 포함) — AGENTS.md 통화 변경 규정(설계·Owner 승인 먼저).
--
-- [대시보드 전용 — SQL 아님] auth_leaked_password_protection: Supabase Auth → Password Security.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) 되돌림용 백업 — 바꾸기 전 public RLS 정책 정의 전체 (docs/data-backup-retention-ssot.md)
--    되돌림: payload 의 tablename·policyname·cmd·roles·qual·with_check 로 CREATE POLICY 재생성.
--    원본 백업 표가 없는 압축본 전용 → original_dropped_at 을 채운다(data_backups_original_is_backup_object_check).
-- ---------------------------------------------------------------------------
INSERT INTO archive.data_backups(label, source_schema, source_table, row_count, reason,
  original_created_on, keep_original_until, keep_archive_until, original_dropped_at, payload)
SELECT 'advisor_lints_20261206', 'pg_catalog', 'pg_policies', count(*),
  'Supabase 경고 정리 전 public RLS 정책 정의 (2026-12-06) · 원본 표 없음(압축본만)',
  DATE '2026-12-06', DATE '2026-12-06', DATE '2027-12-06', now(),
  coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.tablename, p.policyname), '[]'::jsonb)
FROM pg_policies p
WHERE p.schemaname = 'public'
  AND NOT EXISTS (SELECT 1 FROM archive.data_backups d WHERE d.label = 'advisor_lints_20261206');

-- ---------------------------------------------------------------------------
-- 1) 백업 표 2개 → 백업 스키마 + 보관 목록 등록
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_dipick_20261205;
REVOKE ALL ON SCHEMA backup_dipick_20261205 FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA backup_dipick_20261205 TO service_role;

DO $bk$
DECLARE
  v_t text;
BEGIN
  FOREACH v_t IN ARRAY ARRAY['backup_dipick_shelf_20261205', 'backup_delivery_bottom_nav_items_20261205'] LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA backup_dipick_20261205', v_t);
    END IF;
    IF to_regclass('backup_dipick_20261205.' || v_t) IS NULL THEN
      RAISE EXCEPTION 'backup table missing: %', v_t;
    END IF;
    EXECUTE format('ALTER TABLE backup_dipick_20261205.%I ENABLE ROW LEVEL SECURITY', v_t);
    EXECUTE format('REVOKE ALL ON TABLE backup_dipick_20261205.%I FROM PUBLIC, anon, authenticated', v_t);
    EXECUTE format('GRANT SELECT ON TABLE backup_dipick_20261205.%I TO service_role', v_t);
    IF NOT EXISTS (
      SELECT 1 FROM archive.data_backups
       WHERE source_schema = 'backup_dipick_20261205' AND source_table = v_t
    ) THEN
      EXECUTE format($ins$
        INSERT INTO archive.data_backups(label, source_schema, source_table, row_count, reason,
          original_created_on, keep_original_until, keep_archive_until, payload)
        SELECT 'backup_dipick_20261205', 'backup_dipick_20261205', %L, count(*),
          '디픽 화면 구성 정리 전 백업 (2026-12-05) · public 에서 백업 스키마로 이동 (Supabase 경고 정리 2026-12-06)',
          DATE '2026-12-05', DATE '2027-01-04', DATE '2027-12-05',
          coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
        FROM backup_dipick_20261205.%I x
      $ins$, v_t, v_t);
    END IF;
  END LOOP;
END
$bk$;

-- ---------------------------------------------------------------------------
-- 2) search_path 고정 (본문 변경 없음)
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.cm_room_last_system_meta_from_message(text, jsonb) SET search_path = pg_catalog, public;
ALTER FUNCTION archive.is_backup_object(text, text) SET search_path = pg_catalog, archive;
ALTER FUNCTION internal.cm_badge_text_has_content(text) SET search_path = pg_catalog, internal;
ALTER FUNCTION public.admin_finance_arch(anyelement, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.apple_iap_sandbox_point_cap() SET search_path = pg_catalog, public;
ALTER FUNCTION public.store_fee_relief_json(public.store_fee_reliefs) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_store_coupon_redemptions(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_store_sale_fee_obligations(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_store_commission_adjustments(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_coin_withdrawal_requests(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_business_cash_accounts(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_store_economic_point_accounts(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_gift_certificate_revenue_ledger(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_gift_certificate_conversion_requests(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_point_ledger(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_point_charge_requests(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_store_orders(boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_finance_src_gift_certificate_redemptions(boolean) SET search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------
-- 3) SECURITY DEFINER 함수 고객 역할 EXECUTE 회수
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.cm_rooms_fill_last_message_meta() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.platform_popup_outside_app_audit() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.store_order_events_set_cancel_kind() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stores_ensure_delivery_menu_assignment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.store_public_menu_open(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trade_list_page(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_public_menu_open(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.trade_list_page(jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) 중복 인덱스 — 남길 인덱스가 있고 정의(이름 제외)가 같을 때만 삭제
--    고유 인덱스는 남길 쪽도 고유일 때만 삭제(고유성 유지). 제약 연결 인덱스는 삭제하지 않음.
-- 롤백:
--   CREATE INDEX IF NOT EXISTS idx_chat_rooms_related_community_post ON public.chat_rooms USING btree (related_community_post_id) WHERE (related_community_post_id IS NOT NULL);
--   CREATE UNIQUE INDEX IF NOT EXISTS community_messenger_friendships_pair_idx ON public.community_messenger_friendships USING btree (LEAST(requester_user_id, addressee_user_id), GREATEST(requester_user_id, addressee_user_id));
--   CREATE INDEX IF NOT EXISTS idx_community_sections_active_order ON public.community_sections USING btree (is_active, sort_order);
--   CREATE INDEX IF NOT EXISTS idx_point_promotion_orders_domain_created ON public.point_promotion_orders USING btree (domain, created_at DESC);
--   CREATE INDEX IF NOT EXISTS idx_product_chat_messages_created ON public.product_chat_messages USING btree (product_chat_id, created_at);
--   CREATE INDEX IF NOT EXISTS idx_sanctions_active ON public.sanctions USING btree (user_id, end_at);
--   CREATE UNIQUE INDEX IF NOT EXISTS store_categories_slug_uniq ON public.store_categories USING btree (slug);
-- ---------------------------------------------------------------------------
DO $dup$
DECLARE
  v_pair text[];
  v_drop regclass;
  v_keep regclass;
  v_pairs text[][] := ARRAY[
    ARRAY['idx_chat_rooms_related_community_post', 'chat_rooms_related_community_post_id_idx'],
    ARRAY['community_messenger_friendships_pair_idx', 'community_messenger_friendships_pair_uidx'],
    ARRAY['idx_community_sections_active_order', 'idx_community_sections_active_sort'],
    ARRAY['idx_point_promotion_orders_domain_created', 'point_promotion_orders_domain_created_idx'],
    ARRAY['idx_product_chat_messages_created', 'idx_product_chat_messages_room_created'],
    ARRAY['idx_sanctions_active', 'idx_sanctions_user_end'],
    ARRAY['store_categories_slug_uniq', 'store_categories_slug_unique']
  ];
BEGIN
  FOREACH v_pair SLICE 1 IN ARRAY v_pairs LOOP
    v_drop := to_regclass('public.' || v_pair[1]);
    v_keep := to_regclass('public.' || v_pair[2]);
    IF v_drop IS NULL THEN CONTINUE; END IF;
    IF v_keep IS NULL
       OR EXISTS (SELECT 1 FROM pg_constraint WHERE conindid = v_drop)
       OR replace(pg_get_indexdef(v_drop), v_pair[1], '#') IS DISTINCT FROM replace(pg_get_indexdef(v_keep), v_pair[2], '#')
    THEN
      RAISE NOTICE 'duplicate index skipped: % (keep %)', v_pair[1], v_pair[2];
      CONTINUE;
    END IF;
    EXECUTE format('DROP INDEX IF EXISTS public.%I', v_pair[1]);
  END LOOP;
END
$dup$;

-- ---------------------------------------------------------------------------
-- 5) 겹친 허용 정책 합치기 — 표·동작·역할마다 정책 1개
--    정책 하나 = (역할, USING, WITH CHECK). FOR ALL 은 4동작으로 나눔.
--    INSERT/UPDATE 의 WITH CHECK 가 비어 있으면 USING 을 그대로 씀(Postgres 기본 동작과 같음).
--    - 이 동작의 정책 역할이 모두 같으면: 그 역할로 정책 1개 (USING·CHECK 를 OR 로 합침).
--    - 역할이 섞여 있으면(public · authenticated 등): anon · authenticated 각각 정책 1개.
--      각 역할 정책에는 그 역할에 원래 적용되던 정책만 넣는다(anon 에는 public·anon 정책만).
--      public 표 권한을 가진 역할은 anon · authenticated · service_role · postgres 뿐이라(운영 조회 2026-12-06,
--      information_schema.role_table_grants) 권한 결과가 같다. 역할 조건을 식 안에 넣지 않는 이유:
--      Postgres 는 정책 식의 함수 실행 권한을 분기와 상관없이 먼저 검사해 비회원이 internal 함수 권한 오류를 받는다.
-- ---------------------------------------------------------------------------
DO $merge$
DECLARE
  v_tables text[] := ARRAY[
    'business_cash_charge_requests','categories','category_settings','chat_reports','comments',
    'community_messenger_friendships','community_messenger_message_reactions','community_messenger_message_user_hides',
    'community_messenger_reports','delivery_ad_operations_cases','delivery_ad_operations_messages',
    'delivery_ad_operations_threads','delivery_riders','dibay_items','feed_ad_requests','member_admin_note_threads',
    'my_page_banners','my_page_sections','my_services','notification_room_overrides','notification_sound_assets',
    'notification_sound_events','notification_sound_mappings','open_chat_bans','open_chat_notices',
    'platform_event_owner_requests','platform_popup_user_suppressions','point_charge_requests','point_promotion_orders',
    'post_ads','price_offers','reports','reputation_logs','store_categories','store_inquiries','store_order_deliveries',
    'store_order_events','store_orders','store_product_categories','store_products','store_sales_permissions',
    'store_topics','stores','support_guidance_entries','user_settings'
  ];
  v_cmds text[] := ARRAY['SELECT','INSERT','UPDATE','DELETE'];
  v_t text; v_c text; v_r text; v_p record;
  v_mixed boolean; v_targets text[]; v_roles_sql text; v_name text;
  v_use text[]; v_chk text[]; v_u text; v_k text; v_sql text[]; v_drop text[]; v_s text;
BEGIN
  FOREACH v_t IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_t) IS NULL THEN
      RAISE EXCEPTION 'merge: table missing %', v_t;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=v_t AND permissive <> 'PERMISSIVE') THEN
      RAISE EXCEPTION 'merge: restrictive policy on % — stop', v_t;
    END IF;
    v_sql := ARRAY[]::text[];
    v_drop := ARRAY[]::text[];

    FOREACH v_c IN ARRAY v_cmds LOOP
      -- 이 동작에 정책이 2개 이상일 때만 합침
      IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename=v_t AND cmd IN (v_c,'ALL')) < 2 THEN
        CONTINUE;
      END IF;

      SELECT count(DISTINCT (SELECT array_agg(DISTINCT r ORDER BY r) FROM unnest(roles) r)) > 1
        INTO v_mixed
        FROM pg_policies WHERE schemaname='public' AND tablename=v_t AND cmd IN (v_c,'ALL');

      IF v_mixed THEN
        IF EXISTS (SELECT 1 FROM pg_policies, unnest(roles) r
                    WHERE schemaname='public' AND tablename=v_t AND cmd IN (v_c,'ALL')
                      AND r NOT IN ('public','anon','authenticated')) THEN
          RAISE EXCEPTION 'merge: % % has roles other than public/anon/authenticated — stop', v_t, v_c;
        END IF;
        v_targets := ARRAY['anon','authenticated'];
      ELSE
        v_targets := ARRAY[NULL::text];
      END IF;

      FOREACH v_r IN ARRAY v_targets LOOP
        v_use := ARRAY[]::text[];
        v_chk := ARRAY[]::text[];
        v_roles_sql := NULL;
        FOR v_p IN
          SELECT policyname, roles, qual, with_check
            FROM pg_policies WHERE schemaname='public' AND tablename=v_t AND cmd IN (v_c,'ALL')
             AND (v_r IS NULL OR 'public' = ANY(roles) OR v_r = ANY(roles))
           ORDER BY policyname
        LOOP
          IF v_r IS NULL THEN
            v_roles_sql := (SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ' ORDER BY r)
                              FROM unnest(v_p.roles) r);
          END IF;
          IF v_c IN ('SELECT','UPDATE','DELETE') THEN
            v_u := v_p.qual;
            IF v_u IS NULL THEN RAISE EXCEPTION 'merge: % % % has no USING', v_t, v_c, v_p.policyname; END IF;
            v_u := format('(%s)', v_u);
            IF NOT v_u = ANY(v_use) THEN v_use := v_use || v_u; END IF;
          END IF;
          IF v_c IN ('INSERT','UPDATE') THEN
            v_k := coalesce(v_p.with_check, v_p.qual);
            IF v_k IS NULL THEN RAISE EXCEPTION 'merge: % % % has no CHECK', v_t, v_c, v_p.policyname; END IF;
            v_k := format('(%s)', v_k);
            IF NOT v_k = ANY(v_chk) THEN v_chk := v_chk || v_k; END IF;
          END IF;
          IF NOT v_p.policyname = ANY(v_drop) THEN v_drop := v_drop || v_p.policyname::text; END IF;
        END LOOP;
        IF cardinality(v_use) + cardinality(v_chk) = 0 THEN
          CONTINUE; -- 이 역할에 원래 적용되던 정책 없음 → 만들지 않음(원래도 거부)
        END IF;
        v_name := v_t || '_' || lower(v_c) || CASE WHEN v_r IS NULL THEN '' WHEN v_r = 'anon' THEN '_anon' ELSE '_auth' END || '_rls';
        v_sql := v_sql || format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s%s%s',
          v_name, v_t, v_c, coalesce(quote_ident(v_r), v_roles_sql),
          CASE WHEN cardinality(v_use) > 0 THEN ' USING (' || array_to_string(v_use, ' OR ') || ')' ELSE '' END,
          CASE WHEN cardinality(v_chk) > 0 THEN ' WITH CHECK (' || array_to_string(v_chk, ' OR ') || ')' ELSE '' END);
      END LOOP;
    END LOOP;

    -- 나뉜 FOR ALL 정책의 나머지 동작(합칠 필요 없던 동작)은 그 정책 하나로 다시 만든다
    FOR v_p IN
      SELECT policyname, roles, qual, with_check FROM pg_policies
       WHERE schemaname='public' AND tablename=v_t AND cmd='ALL' AND policyname = ANY(v_drop)
    LOOP
      FOREACH v_c IN ARRAY v_cmds LOOP
        IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename=v_t AND cmd IN (v_c,'ALL')) >= 2 THEN
          CONTINUE; -- 위에서 합쳤음
        END IF;
        v_roles_sql := (SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ' ORDER BY r)
                          FROM unnest(v_p.roles) r);
        v_sql := v_sql || format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s%s%s',
          v_t || '_' || lower(v_c) || '_rls', v_t, v_c, v_roles_sql,
          CASE WHEN v_c IN ('SELECT','UPDATE','DELETE') THEN format(' USING (%s)', v_p.qual) ELSE '' END,
          CASE WHEN v_c IN ('INSERT','UPDATE') THEN format(' WITH CHECK (%s)', coalesce(v_p.with_check, v_p.qual)) ELSE '' END);
      END LOOP;
    END LOOP;

    FOREACH v_s IN ARRAY v_drop LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', v_s, v_t);
    END LOOP;
    FOREACH v_s IN ARRAY v_sql LOOP
      EXECUTE v_s;
    END LOOP;
  END LOOP;
END
$merge$;

-- ---------------------------------------------------------------------------
-- 6) auth.uid() → ( SELECT auth.uid() AS uid) — 통화 표 제외
-- ---------------------------------------------------------------------------
DO $initplan$
DECLARE
  v_p record;
  v_q text;
  v_c text;
  v_re constant text := '(?<!SELECT )auth\.uid\(\)';
  v_to constant text := '( SELECT auth.uid() AS uid)';
BEGIN
  FOR v_p IN
    SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename !~ 'call'
       AND (coalesce(qual,'') ~ v_re OR coalesce(with_check,'') ~ v_re)
  LOOP
    v_q := CASE WHEN v_p.qual IS NULL THEN NULL ELSE regexp_replace(v_p.qual, v_re, v_to, 'g') END;
    v_c := CASE WHEN v_p.with_check IS NULL THEN NULL ELSE regexp_replace(v_p.with_check, v_re, v_to, 'g') END;
    EXECUTE format('ALTER POLICY %I ON public.%I%s%s', v_p.policyname, v_p.tablename,
      CASE WHEN v_q IS NOT NULL THEN ' USING (' || v_q || ')' ELSE '' END,
      CASE WHEN v_c IS NOT NULL THEN ' WITH CHECK (' || v_c || ')' ELSE '' END);
  END LOOP;
END
$initplan$;

COMMIT;
