-- 되돌리기: 20271202260000_admin_trade_market_final.sql (웹 코드도 같이 되돌릴 것 — 웹이 새 함수를 부른다)
-- 1) 새 트리거·함수·색인 제거
drop trigger if exists trg_profiles_delete_hides_trade_posts on public.profiles;
drop trigger if exists trg_profiles_withdraw_hides_trade_posts on public.profiles;
drop function if exists public.trade_posts_hide_on_member_withdraw();
drop function if exists public.admin_post_seller_withdrawn(public.posts);
drop function if exists public.admin_chat_report_period_counts(text, timestamptz, timestamptz, jsonb, jsonb);
drop function if exists public.admin_trade_deal_member_search(text, text, integer);
drop index if exists public.idx_reports_open_product_id;
drop index if exists public.idx_reports_open_target_id_no_product;
-- 2) 이전 정의 복원 (20271202240000 그대로: set_stage · edit · queue_page)
-- ───────── D-1 ─────────
create or replace function public.admin_trade_post_set_stage(
  p_post_id uuid,
  p_actor_id uuid,
  p_stage text,
  p_buyer_id uuid,
  p_reason text,
  p_action text default null,
  p_expected_updated_at timestamptz default null,
  p_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row record;
  v_after record;
  v_action text;
  v_hide boolean;
begin
  if (select auth.role()) is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_actor_id is null or p_stage not in ('inquiry', 'reserved', 'completed') then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;
  if coalesce(length(trim(p_reason)), 0) < 2 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  -- 기록 이름: 판매 단계 정정(sale_stage_*) · 판매 취소(cancel_sale = 판매중 + 노출 중이면 관리자 숨김) · 강제 완료(force_complete)
  v_action := case
    when p_action is null then 'trade_post.sale_stage_' || p_stage
    when p_action = 'cancel_sale' and p_stage = 'inquiry' then 'trade_post.cancel_sale'
    when p_action = 'force_complete' and p_stage = 'completed' then 'trade_post.force_complete'
    else null end;
  if v_action is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_action');
  end if;
  if p_stage = 'completed' and p_buyer_id is null then
    return jsonb_build_object('ok', false, 'error', 'need_sold_buyer');
  end if;

  select id, status, seller_listing_state, sold_buyer_id, reserved_buyer_id, sold_at, moderation_state, owner_state, updated_at
    into v_row
    from public.posts
   where id = p_post_id and community_topic_id is null
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_expected_updated_at is not null and v_row.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale_state');
  end if;

  v_hide := p_action = 'cancel_sale' and v_row.moderation_state = 'visible';

  update public.posts
     set seller_listing_state = p_stage,
         sold_buyer_id = case when p_stage = 'completed' then p_buyer_id else null end,
         reserved_buyer_id = case when p_stage = 'reserved' then reserved_buyer_id else null end,
         moderation_state = case when v_hide then 'admin_hidden' else moderation_state end,
         moderation_reason = case when v_hide then left(trim(p_reason), 1000) else moderation_reason end,
         moderation_by = case when v_hide then p_actor_id else moderation_by end,
         updated_at = now()
   where id = p_post_id
  returning status, seller_listing_state, sold_buyer_id, sold_at, moderation_state, owner_state, updated_at into v_after;

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values (
    'admin', p_actor_id, 'trade_post', p_post_id::text, v_action,
    jsonb_build_object('status', v_row.status, 'seller_listing_state', v_row.seller_listing_state,
                       'sold_buyer_id', v_row.sold_buyer_id, 'sold_at', v_row.sold_at,
                       'moderation_state', v_row.moderation_state, 'owner_state', v_row.owner_state),
    jsonb_build_object('status', v_after.status, 'seller_listing_state', v_after.seller_listing_state,
                       'sold_buyer_id', v_after.sold_buyer_id, 'sold_at', v_after.sold_at,
                       'moderation_state', v_after.moderation_state, 'owner_state', v_after.owner_state,
                       'reason', left(trim(p_reason), 1000)),
    left(p_ip, 80), left(p_user_agent, 500)
  );

  return jsonb_build_object(
    'ok', true,
    'status', v_after.status,
    'seller_listing_state', v_after.seller_listing_state,
    'sold_buyer_id', v_after.sold_buyer_id,
    'moderation_state', v_after.moderation_state,
    'hidden_now', v_hide,
    'updated_at', v_after.updated_at
  );
end;
$function$;

revoke all on function public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, text, timestamptz, text, text) to service_role;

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
  v_meta jsonb;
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
                              'is_price_offer', 'is_free_share',
                              -- 재감사 v2 D-2: 주제별 칸(meta 병합) · 지역
                              'meta', 'region', 'city', 'trade_lgu_id', 'pay_type', 'pay_amount')) then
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
  if p_patch ? 'meta' then
    if jsonb_typeof(p_patch->'meta') <> 'object' then
      return jsonb_build_object('ok', false, 'error', 'invalid_meta');
    end if;
    -- 보낸 키만 바꾼다 (null 값 = 그 키 삭제 · 원래 null 이던 키도 함께 정리). 허용 키는 서버(API)가 주제 칸 정의로 거른다.
    v_meta := (case when jsonb_typeof(v_row.meta) = 'object' then v_row.meta else '{}'::jsonb end) || (p_patch->'meta');
    v_meta := (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(v_meta) where value <> 'null'::jsonb);
  end if;

  v_before := jsonb_build_object(
    'title', v_row.title, 'content', v_row.content, 'price', v_row.price,
    'trade_category_id', v_row.trade_category_id, 'images', to_jsonb(v_row.images),
    'thumbnail_url', v_row.thumbnail_url, 'is_price_offer', v_row.is_price_offer, 'is_free_share', v_row.is_free_share,
    'meta', v_row.meta, 'region', v_row.region, 'city', v_row.city, 'trade_lgu_id', v_row.trade_lgu_id,
    'pay_type', v_row.pay_type, 'pay_amount', v_row.pay_amount);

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
    meta = case when p_patch ? 'meta' then v_meta else meta end,
    region = case when p_patch ? 'region' then nullif(trim(p_patch->>'region'), '') else region end,
    city = case when p_patch ? 'city' then nullif(trim(p_patch->>'city'), '') else city end,
    trade_lgu_id = case when p_patch ? 'trade_lgu_id' then nullif(trim(p_patch->>'trade_lgu_id'), '') else trade_lgu_id end,
    -- meta 와 같은 값을 담는 열(일자리 급여 종류·급여) — 열을 읽는 목록과 어긋나지 않게 (D-2 보완)
    pay_type = case when p_patch ? 'pay_type' then nullif(trim(p_patch->>'pay_type'), '') else pay_type end,
    pay_amount = case when p_patch ? 'pay_amount' then nullif(p_patch->>'pay_amount', '')::numeric else pay_amount end,
    updated_at = now()
  where id = p_post_id
  returning updated_at into v_upd;

  select jsonb_build_object(
    'title', title, 'content', content, 'price', price, 'trade_category_id', trade_category_id,
    'images', to_jsonb(images), 'thumbnail_url', thumbnail_url, 'is_price_offer', is_price_offer,
    'is_free_share', is_free_share, 'meta', meta, 'region', region, 'city', city, 'trade_lgu_id', trade_lgu_id,
    'pay_type', pay_type, 'pay_amount', pay_amount)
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
       -- 재감사 v2 D-3: domain=trade 이면 거래 방의 신고만 — 방 = room_id(없고 채팅방 신고면 target_id, 큐 화면 변환 list-chat-report-queue 와 같은 규칙).
       -- 거래 방 = 거래 채팅(product_chats) · 옛 거래 채팅방(chat_rooms item_trade) · 거래 메신저 방(chat_domain='trade')
       AND (pr.domain IS NULL OR (pr.domain = 'trade' AND (
             EXISTS (SELECT 1 FROM public.product_chats pc WHERE pc.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END))
             OR EXISTS (SELECT 1 FROM public.chat_rooms cr WHERE cr.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END) AND cr.room_type = 'item_trade')
             OR EXISTS (SELECT 1 FROM public.community_messenger_rooms rm
                         WHERE rm.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END) AND rm.chat_domain = 'trade'))))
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
-- 3) queue_page 가 더는 쓰지 않으면 union·탈퇴 판정 함수 제거 (set_stage 이전 정의는 탈퇴 판정을 쓰지 않음)
drop function if exists public.admin_chat_report_queue_union(text[], jsonb, uuid, text, text);
drop function if exists public.admin_trade_member_withdrawn(uuid);
