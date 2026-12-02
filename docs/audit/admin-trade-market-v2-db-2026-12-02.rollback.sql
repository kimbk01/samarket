-- 되돌리기: 20271202240000_admin_trade_market_v2_db.sql 적용 전 운영 정의 (2026-12-02 pg_get_functiondef 로 읽은 본문과 같은 동작)
-- admin_trade_post_edit 적용 전 md5 41e69a82862f2be9d4c81c50ad78fb80 · admin_chat_report_queue_page 적용 전 md5 ae995270c433efdb03489258b9923d22
-- 주의: 되돌릴 때는 코드도 함께 되돌린다 — 판매 단계 정정·판매 취소·강제 완료 API 가 admin_trade_post_set_stage 를 부른다(DB 를 먼저 적용, 되돌리기는 코드와 함께).
drop function if exists public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, text, timestamptz, text, text);

-- ───────── D-2 ─────────
create or replace function public.admin_trade_post_edit(
  p_post_id uuid,
  p_actor_id uuid,
  p_patch jsonb,
  p_reason text,
  p_expected_updated_at timestamp with time zone,
  p_ip text default null::text,
  p_user_agent text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.posts%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_images text[];
  v_upd timestamptz;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if coalesce(length(trim(p_reason)), 0) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    return jsonb_build_object('ok', false, 'error', 'empty_patch');
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k
              where k not in ('title', 'content', 'price', 'trade_category_id', 'images', 'thumbnail_url',
                              'is_price_offer', 'is_free_share')) then
    return jsonb_build_object('ok', false, 'error', 'invalid_field');
  end if;

  select * into v_row from public.posts where id = p_post_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_expected_updated_at is null or v_row.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale_state');
  end if;

  if p_patch ? 'title' and coalesce(length(trim(p_patch->>'title')), 0) < 1 then
    return jsonb_build_object('ok', false, 'error', 'title_required');
  end if;
  if p_patch ? 'trade_category_id' and not exists (
    select 1 from public.categories where id = (p_patch->>'trade_category_id')::uuid and type = 'trade'
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_category');
  end if;
  if p_patch ? 'images' then
    if jsonb_typeof(p_patch->'images') <> 'array' then
      return jsonb_build_object('ok', false, 'error', 'invalid_images');
    end if;
    select coalesce(array_agg(value), '{}') into v_images from jsonb_array_elements_text(p_patch->'images');
  end if;

  v_before := jsonb_build_object(
    'title', v_row.title, 'content', v_row.content, 'price', v_row.price,
    'trade_category_id', v_row.trade_category_id, 'images', to_jsonb(v_row.images),
    'thumbnail_url', v_row.thumbnail_url, 'is_price_offer', v_row.is_price_offer, 'is_free_share', v_row.is_free_share);

  update public.posts set
    title = case when p_patch ? 'title' then left(trim(p_patch->>'title'), 200) else title end,
    content = case when p_patch ? 'content' then coalesce(p_patch->>'content', '') else content end,
    price = case when p_patch ? 'price' then nullif(p_patch->>'price', '')::numeric else price end,
    trade_category_id = case when p_patch ? 'trade_category_id' then (p_patch->>'trade_category_id')::uuid else trade_category_id end,
    images = case when p_patch ? 'images' then v_images else images end,
    thumbnail_url = case
      when p_patch ? 'thumbnail_url' then nullif(p_patch->>'thumbnail_url', '')
      when p_patch ? 'images' then v_images[1]
      else thumbnail_url end,
    is_price_offer = case when p_patch ? 'is_price_offer' then (p_patch->>'is_price_offer')::boolean else is_price_offer end,
    is_free_share = case when p_patch ? 'is_free_share' then (p_patch->>'is_free_share')::boolean else is_free_share end,
    updated_at = now()
  where id = p_post_id
  returning updated_at into v_upd;

  select jsonb_build_object(
    'title', title, 'content', content, 'price', price, 'trade_category_id', trade_category_id,
    'images', to_jsonb(images), 'thumbnail_url', thumbnail_url, 'is_price_offer', is_price_offer,
    'is_free_share', is_free_share)
    into v_after from public.posts where id = p_post_id;

  insert into public.trade_post_revisions (post_id, editor_id, before_json, after_json, reason)
  values (p_post_id, p_actor_id, v_before, v_after, left(trim(p_reason), 1000));

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values ('admin', p_actor_id, 'trade_post', p_post_id::text, 'trade_post.edit', v_before,
          v_after || jsonb_build_object('reason', left(trim(p_reason), 1000)), left(p_ip, 80), left(p_user_agent, 500));

  return jsonb_build_object('ok', true, 'updated_at', v_upd);
end;
$function$;

-- ───────── D-3 ─────────
create or replace function public.admin_chat_report_queue_page(
  p_sources text[], p_statuses jsonb, p_target uuid, p_q text, p_domain text, p_asc boolean, p_limit integer, p_offset integer
)
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  WITH params AS (
    SELECT coalesce(p_sources, ARRAY['messenger', 'trade_chat', 'trade_report']::text[]) AS sources,
           CASE WHEN p_statuses IS NULL OR jsonb_typeof(p_statuses -> 'messenger') <> 'array' THEN NULL
                ELSE ARRAY(SELECT jsonb_array_elements_text(p_statuses -> 'messenger')) END AS st_messenger,
           CASE WHEN p_statuses IS NULL OR jsonb_typeof(p_statuses -> 'trade_chat') <> 'array' THEN NULL
                ELSE ARRAY(SELECT jsonb_array_elements_text(p_statuses -> 'trade_chat')) END AS st_trade_chat,
           CASE WHEN p_statuses IS NULL OR jsonb_typeof(p_statuses -> 'trade_report') <> 'array' THEN NULL
                ELSE ARRAY(SELECT jsonb_array_elements_text(p_statuses -> 'trade_report')) END AS st_trade_report,
           nullif(btrim(coalesce(p_q, '')), '') AS q,
           nullif(btrim(coalesce(p_domain, '')), '') AS domain,
           coalesce(p_asc, false) AS asc_order,
           LEAST(100, GREATEST(1, coalesce(p_limit, 20))) AS lim,
           LEAST(100000, GREATEST(0, coalesce(p_offset, 0))) AS off
  ),
  q_users AS (
    SELECT p.id
      FROM public.profiles p, params pr
     WHERE pr.q IS NOT NULL
       AND (p.nickname ILIKE '%' || pr.q || '%' OR p.username ILIKE '%' || pr.q || '%')
  ),
  messenger AS (
    SELECT 'messenger'::text AS source, r.id, r.created_at, r.status AS raw_status,
           r.report_type AS target_type, r.reason_type AS reason_code, r.reason_detail,
           r.room_id, r.message_id, r.reporter_user_id AS reporter_id, r.reported_user_id,
           r.admin_note, r.handled_at, NULL::timestamptz AS updated_at, NULL::uuid AS target_id
      FROM public.community_messenger_reports r, params pr
     WHERE 'messenger' = ANY (pr.sources)
       AND (pr.st_messenger IS NULL OR r.status = ANY (pr.st_messenger))
       AND (pr.domain IS NULL OR EXISTS (
             SELECT 1 FROM public.community_messenger_rooms rm
              WHERE rm.id = r.room_id AND rm.chat_domain = pr.domain))
       AND (p_target IS NULL OR r.room_id = p_target OR r.reported_user_id = p_target OR r.reporter_user_id = p_target)
       AND (pr.q IS NULL OR EXISTS (
             SELECT 1 FROM q_users u WHERE u.id = r.reported_user_id OR u.id = r.reporter_user_id))
  ),
  trade_chat AS (
    SELECT 'trade_chat'::text, r.id, r.created_at, r.status,
           r.report_type, r.reason_type, r.reason_detail,
           r.room_id, r.message_id, r.reporter_user_id, r.reported_user_id,
           NULL::text, NULL::timestamptz, r.updated_at, NULL::uuid
      FROM public.chat_reports r, params pr
     WHERE 'trade_chat' = ANY (pr.sources)
       AND (pr.domain IS NULL OR pr.domain = 'trade')
       AND (pr.st_trade_chat IS NULL OR r.status = ANY (pr.st_trade_chat))
       AND (p_target IS NULL OR r.room_id = p_target OR r.reported_user_id = p_target OR r.reporter_user_id = p_target)
       AND (pr.q IS NULL OR EXISTS (
             SELECT 1 FROM q_users u WHERE u.id = r.reported_user_id OR u.id = r.reporter_user_id))
  ),
  trade_report AS (
    SELECT 'trade_report'::text, r.id, r.created_at, r.status,
           r.target_type, r.reason_code, r.reason_text,
           r.room_id, NULL::uuid, r.reporter_id, NULL::uuid,
           r.admin_note, r.resolved_at, NULL::timestamptz, r.target_id
      FROM public.reports r, params pr
     WHERE 'trade_report' = ANY (pr.sources)
       AND r.target_type IN ('chat_room', 'chat_message')
       AND (pr.domain IS NULL OR pr.domain = 'trade')
       AND (pr.st_trade_report IS NULL OR r.status = ANY (pr.st_trade_report))
       AND (p_target IS NULL OR r.room_id = p_target OR r.target_id = p_target OR r.reporter_id = p_target)
       AND (pr.q IS NULL OR EXISTS (SELECT 1 FROM q_users u WHERE u.id = r.reporter_id))
  ),
  unioned AS (
    SELECT u.*, (u.source || ':' || u.id::text) COLLATE "C" AS key
      FROM (SELECT * FROM messenger UNION ALL SELECT * FROM trade_chat UNION ALL SELECT * FROM trade_report) u
  ),
  paged AS (
    SELECT un.*
      FROM unioned un, params pr
     ORDER BY CASE WHEN pr.asc_order THEN un.created_at END ASC,
              CASE WHEN pr.asc_order THEN un.key END ASC,
              CASE WHEN NOT pr.asc_order THEN un.created_at END DESC,
              CASE WHEN NOT pr.asc_order THEN un.key END DESC
     LIMIT (SELECT lim FROM params)
    OFFSET (SELECT off FROM params)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM unioned),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'source', pg.source,
               'id', pg.id,
               'created_at', pg.created_at,
               'raw_status', pg.raw_status,
               'target_type', pg.target_type,
               'target_id', pg.target_id,
               'reason_code', pg.reason_code,
               'reason_detail', pg.reason_detail,
               'room_id', pg.room_id,
               'message_id', pg.message_id,
               'reporter_id', pg.reporter_id,
               'reported_user_id', pg.reported_user_id,
               'admin_note', pg.admin_note,
               'handled_at', pg.handled_at,
               'updated_at', pg.updated_at)
             ORDER BY CASE WHEN pr.asc_order THEN pg.created_at END ASC,
                      CASE WHEN pr.asc_order THEN pg.key END ASC,
                      CASE WHEN NOT pr.asc_order THEN pg.created_at END DESC,
                      CASE WHEN NOT pr.asc_order THEN pg.key END DESC)
        FROM paged pg, params pr
    ), '[]'::jsonb)
  );
$function$;
