-- 어드민 마켓 최종 감사 — 운영 DB 변경 (Owner 「승인, 자동 숨김 포함해서 진행해라」 2026-12-02)
-- 설계 docs/audit/admin-trade-market-final-audit-2026-12-02.md §1 D1·D12·D17 · §3 M2·M4 · §7 B1~B4
--
-- D1  admin_trade_post_set_stage: status 를 판매 단계에 맞춰 쓴다 (노출 중인 글이 옛 상태로 남던 결함).
--     숨김 글은 trg_posts_visibility_gate 가 hidden 으로 덮는다. sold_at 은 trg_posts_z_sold_at.
-- D17 같은 함수: 구매자 = 판매자 본인 · 없는/탈퇴 회원이면 invalid_buyer.
-- M4  같은 함수: 예약중 정정 때 예약 구매자(p_buyer_id) 지정.
-- D12 admin_trade_post_edit: 수정 키에 trade_type(product|job) — 주제를 바꿀 때 거래 종류를 맞춘다.
-- B1  탈퇴 회원 단일 정의 admin_trade_member_withdrawn(uuid) + 계산 열 admin_post_seller_withdrawn(posts)
--     (profiles 행 없음 · status='deleted' · deleted_at 있음 — trg_profiles_withdraw_clears_neighbor_follow 와 같은 탈퇴 조건)
-- M2  회원 탈퇴(행 삭제·탈퇴 표시) 시 그 회원의 노출 거래글을 관리자 숨김(사유 「판매자 탈퇴」) + 운영 기록(system).
-- B2  admin_trade_post_has_open_report 용 부분 색인 2개.
-- B3  채팅 신고 큐 합치기 단일 정의 admin_chat_report_queue_union(...) — 큐 페이지·기간 집계가 같이 쓴다.
--     admin_chat_report_queue_page 는 같은 인자·같은 결과(본문만 union 함수 사용).
--     admin_chat_report_period_counts(...) = 처리 대기·기간 접수·기간 처리 1회.
-- B4  admin_trade_deal_member_search(p_text, p_role, p_limit) — 거래 내역 이름 거름 1회.
--
-- 되돌리기: docs/audit/admin-trade-market-final-2026-12-02.rollback.sql

-- ───────── B1 탈퇴 회원 단일 정의 ─────────
create or replace function public.admin_trade_member_withdrawn(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select p_user_id is not null and not exists (
    select 1 from public.profiles pr
     where pr.id = p_user_id
       and pr.status is distinct from 'deleted'
       and pr.deleted_at is null
  );
$function$;
revoke all on function public.admin_trade_member_withdrawn(uuid) from public, anon, authenticated;
grant execute on function public.admin_trade_member_withdrawn(uuid) to service_role;

-- PostgREST 계산 열: posts?admin_post_seller_withdrawn=is.true
create or replace function public.admin_post_seller_withdrawn(p public.posts)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.admin_trade_member_withdrawn(p.user_id);
$function$;
revoke all on function public.admin_post_seller_withdrawn(public.posts) from public, anon, authenticated;
grant execute on function public.admin_post_seller_withdrawn(public.posts) to service_role;

-- ───────── M2 회원 탈퇴 → 노출 거래글 관리자 숨김 ─────────
create or replace function public.trade_posts_hide_on_member_withdraw()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_uid uuid := case when tg_op = 'DELETE' then old.id else new.id end;
  r record;
begin
  for r in
    update public.posts
       set moderation_state = 'admin_hidden',
           moderation_reason = '판매자 탈퇴',
           moderation_by = null,
           updated_at = now()
     where user_id = v_uid
       and community_topic_id is null
       and moderation_state = 'visible'
    returning id, status
  loop
    insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json)
    values ('system', null, 'trade_post', r.id::text, 'trade_post.hide',
            jsonb_build_object('moderation_state', 'visible'),
            jsonb_build_object('moderation_state', 'admin_hidden', 'status', r.status,
                               'reason', '판매자 탈퇴', 'source', 'member_withdraw', 'user_id', v_uid));
  end loop;
  return null;
end;
$function$;
revoke all on function public.trade_posts_hide_on_member_withdraw() from public, anon, authenticated;

drop trigger if exists trg_profiles_delete_hides_trade_posts on public.profiles;
create trigger trg_profiles_delete_hides_trade_posts
  after delete on public.profiles
  for each row execute function public.trade_posts_hide_on_member_withdraw();

drop trigger if exists trg_profiles_withdraw_hides_trade_posts on public.profiles;
create trigger trg_profiles_withdraw_hides_trade_posts
  after update of status, deleted_at on public.profiles
  for each row
  when ((new.status = 'deleted' and old.status is distinct from 'deleted')
        or (new.deleted_at is not null and old.deleted_at is null))
  execute function public.trade_posts_hide_on_member_withdraw();

-- ───────── D1 · D17 · M4 판매 단계 ─────────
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

  select id, user_id, status, seller_listing_state, sold_buyer_id, reserved_buyer_id, sold_at,
         moderation_state, owner_state, updated_at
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
  -- D17: 구매자는 판매자 본인이 아니고 탈퇴하지 않은 회원
  if p_buyer_id is not null
     and (p_buyer_id = v_row.user_id or public.admin_trade_member_withdrawn(p_buyer_id)) then
    return jsonb_build_object('ok', false, 'error', 'invalid_buyer');
  end if;

  v_hide := p_action = 'cancel_sale' and v_row.moderation_state = 'visible';

  update public.posts
     set seller_listing_state = p_stage,
         -- D1: 판매 단계와 같은 판매 값 (노출 아님이면 노출 트리거가 hidden 으로 덮는다)
         status = case p_stage when 'completed' then 'sold' when 'reserved' then 'reserved' else 'active' end,
         sold_buyer_id = case when p_stage = 'completed' then p_buyer_id else null end,
         reserved_buyer_id = case when p_stage = 'reserved' then coalesce(p_buyer_id, reserved_buyer_id) else null end,
         moderation_state = case when v_hide then 'admin_hidden' else moderation_state end,
         moderation_reason = case when v_hide then left(trim(p_reason), 1000) else moderation_reason end,
         moderation_by = case when v_hide then p_actor_id else moderation_by end,
         updated_at = now()
   where id = p_post_id
  returning status, seller_listing_state, sold_buyer_id, reserved_buyer_id, sold_at, moderation_state, owner_state, updated_at
       into v_after;

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values (
    'admin', p_actor_id, 'trade_post', p_post_id::text, v_action,
    jsonb_build_object('status', v_row.status, 'seller_listing_state', v_row.seller_listing_state,
                       'sold_buyer_id', v_row.sold_buyer_id, 'reserved_buyer_id', v_row.reserved_buyer_id,
                       'sold_at', v_row.sold_at, 'moderation_state', v_row.moderation_state, 'owner_state', v_row.owner_state),
    jsonb_build_object('status', v_after.status, 'seller_listing_state', v_after.seller_listing_state,
                       'sold_buyer_id', v_after.sold_buyer_id, 'reserved_buyer_id', v_after.reserved_buyer_id,
                       'sold_at', v_after.sold_at, 'moderation_state', v_after.moderation_state, 'owner_state', v_after.owner_state,
                       'reason', left(trim(p_reason), 1000)),
    left(p_ip, 80), left(p_user_agent, 500)
  );

  return jsonb_build_object(
    'ok', true,
    'status', v_after.status,
    'seller_listing_state', v_after.seller_listing_state,
    'sold_buyer_id', v_after.sold_buyer_id,
    'reserved_buyer_id', v_after.reserved_buyer_id,
    'moderation_state', v_after.moderation_state,
    'hidden_now', v_hide,
    'updated_at', v_after.updated_at
  );
end;
$function$;

revoke all on function public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.admin_trade_post_set_stage(uuid, uuid, text, uuid, text, text, timestamptz, text, text) to service_role;

-- ───────── D12 수정 함수: trade_type ─────────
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
                              'meta', 'region', 'city', 'trade_lgu_id', 'pay_type', 'pay_amount',
                              -- 최종 감사 D12: 주제를 바꿀 때 거래 종류(물품·일자리)
                              'trade_type')) then
    return jsonb_build_object('ok', false, 'error', 'invalid_field');
  end if;
  if p_patch ? 'trade_type' and coalesce(p_patch->>'trade_type', '') not in ('product', 'job') then
    return jsonb_build_object('ok', false, 'error', 'invalid_trade_type');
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
    v_meta := (case when jsonb_typeof(v_row.meta) = 'object' then v_row.meta else '{}'::jsonb end) || (p_patch->'meta');
    v_meta := (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(v_meta) where value <> 'null'::jsonb);
  end if;

  v_before := jsonb_build_object(
    'title', v_row.title, 'content', v_row.content, 'price', v_row.price,
    'trade_category_id', v_row.trade_category_id, 'images', to_jsonb(v_row.images),
    'thumbnail_url', v_row.thumbnail_url, 'is_price_offer', v_row.is_price_offer, 'is_free_share', v_row.is_free_share,
    'meta', v_row.meta, 'region', v_row.region, 'city', v_row.city, 'trade_lgu_id', v_row.trade_lgu_id,
    'pay_type', v_row.pay_type, 'pay_amount', v_row.pay_amount, 'trade_type', v_row.trade_type);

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
    pay_type = case when p_patch ? 'pay_type' then nullif(trim(p_patch->>'pay_type'), '') else pay_type end,
    pay_amount = case when p_patch ? 'pay_amount' then nullif(p_patch->>'pay_amount', '')::numeric else pay_amount end,
    trade_type = case when p_patch ? 'trade_type' then p_patch->>'trade_type' else trade_type end,
    updated_at = now()
  where id = p_post_id
  returning updated_at into v_upd;

  select jsonb_build_object(
    'title', title, 'content', content, 'price', price, 'trade_category_id', trade_category_id,
    'images', to_jsonb(images), 'thumbnail_url', thumbnail_url, 'is_price_offer', is_price_offer,
    'is_free_share', is_free_share, 'meta', meta, 'region', region, 'city', city, 'trade_lgu_id', trade_lgu_id,
    'pay_type', pay_type, 'pay_amount', pay_amount, 'trade_type', trade_type)
    into v_after from public.posts where id = p_post_id;

  insert into public.trade_post_revisions (post_id, editor_id, before_json, after_json, reason)
  values (p_post_id, p_actor_id, v_before, v_after, left(trim(p_reason), 1000));

  insert into public.audit_logs (actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent)
  values ('admin', p_actor_id, 'trade_post', p_post_id::text, 'trade_post.edit', v_before,
          v_after || jsonb_build_object('reason', left(trim(p_reason), 1000)), left(p_ip, 80), left(p_user_agent, 500));

  return jsonb_build_object('ok', true, 'updated_at', v_upd);
end;
$function$;

-- ───────── B2 「신고됨」 계산 열 색인 ─────────
create index if not exists idx_reports_open_product_id
  on public.reports (product_id)
  where status in ('pending', 'reviewing') and target_type in ('product', 'post') and product_id is not null;
create index if not exists idx_reports_open_target_id_no_product
  on public.reports (target_id)
  where status in ('pending', 'reviewing') and target_type in ('product', 'post') and product_id is null;

-- ───────── B3 채팅 신고 큐 단일 정의 ─────────
create or replace function public.admin_chat_report_queue_union(
  p_sources text[], p_statuses jsonb, p_target uuid, p_q text, p_domain text
)
returns table (
  source text, id uuid, created_at timestamptz, raw_status text, target_type text, reason_code text,
  reason_detail text, room_id uuid, message_id uuid, reporter_id uuid, reported_user_id uuid,
  admin_note text, handled_at timestamptz, updated_at timestamptz, target_id uuid
)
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
           nullif(btrim(coalesce(p_domain, '')), '') AS domain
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
       AND (pr.domain IS NULL OR (pr.domain = 'trade' AND (
             EXISTS (SELECT 1 FROM public.product_chats pc WHERE pc.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END))
             OR EXISTS (SELECT 1 FROM public.chat_rooms cr WHERE cr.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END) AND cr.room_type = 'item_trade')
             OR EXISTS (SELECT 1 FROM public.community_messenger_rooms rm
                         WHERE rm.id = coalesce(r.room_id, CASE WHEN r.target_type = 'chat_room' THEN r.target_id END) AND rm.chat_domain = 'trade'))))
       AND (pr.st_trade_report IS NULL OR r.status = ANY (pr.st_trade_report))
       AND (p_target IS NULL OR r.room_id = p_target OR r.target_id = p_target OR r.reporter_id = p_target)
       AND (pr.q IS NULL OR EXISTS (SELECT 1 FROM q_users u WHERE u.id = r.reporter_id))
  )
  SELECT * FROM messenger UNION ALL SELECT * FROM trade_chat UNION ALL SELECT * FROM trade_report;
$function$;
revoke all on function public.admin_chat_report_queue_union(text[], jsonb, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_chat_report_queue_union(text[], jsonb, uuid, text, text) to service_role;

-- 같은 인자·같은 결과 — 합치기만 단일 정의로
create or replace function public.admin_chat_report_queue_page(
  p_sources text[], p_statuses jsonb, p_target uuid, p_q text, p_domain text, p_asc boolean, p_limit integer, p_offset integer
)
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  WITH params AS (
    SELECT coalesce(p_asc, false) AS asc_order,
           LEAST(100, GREATEST(1, coalesce(p_limit, 20))) AS lim,
           LEAST(100000, GREATEST(0, coalesce(p_offset, 0))) AS off
  ),
  unioned AS (
    SELECT u.*, (u.source || ':' || u.id::text) COLLATE "C" AS key
      FROM public.admin_chat_report_queue_union(p_sources, p_statuses, p_target, p_q, p_domain) u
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

-- 처리 대기·기간 접수·기간 처리 — 상태 묶음은 TS 계약(chatReportRawStatuses)을 원천별로 넘긴다.
-- 처리 시각 = 큐 화면 변환(mapChatReportQueueRpcRow)과 같은 규칙:
--   messenger·trade_report = handled_at, trade_chat = 처리 완료·기각 상태면 updated_at.
create or replace function public.admin_chat_report_period_counts(
  p_domain text, p_from timestamptz, p_to timestamptz, p_open_statuses jsonb, p_handled_statuses jsonb
)
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  WITH u AS (
    SELECT * FROM public.admin_chat_report_queue_union(NULL, NULL, NULL, NULL, p_domain)
  ),
  x AS (
    SELECT u.*,
           (jsonb_typeof(p_open_statuses -> u.source) = 'array'
              AND (p_open_statuses -> u.source) ? u.raw_status) AS is_open,
           CASE WHEN u.source = 'trade_chat'
                THEN CASE WHEN jsonb_typeof(p_handled_statuses -> 'trade_chat') = 'array'
                               AND (p_handled_statuses -> 'trade_chat') ? lower(u.raw_status)
                          THEN u.updated_at END
                ELSE u.handled_at END AS done_at
      FROM u
  )
  SELECT jsonb_build_object(
    'open', count(*) FILTER (WHERE is_open),
    'received', count(*) FILTER (WHERE (p_from IS NULL OR created_at >= p_from) AND (p_to IS NULL OR created_at < p_to)),
    'processed', count(*) FILTER (WHERE done_at IS NOT NULL AND (p_from IS NULL OR done_at >= p_from) AND (p_to IS NULL OR done_at < p_to))
  ) FROM x;
$function$;
revoke all on function public.admin_chat_report_period_counts(text, timestamptz, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.admin_chat_report_period_counts(text, timestamptz, timestamptz, jsonb, jsonb) to service_role;

-- ───────── B4 거래 내역 이름 거름 ─────────
-- 그 역할(판매자·구매자)로 거래 채팅에 나온 회원 중 닉네임·표시명·아이디가 맞는 회원 id (최대 p_limit + 1 → 넘침 판단)
create or replace function public.admin_trade_deal_member_search(p_text text, p_role text, p_limit integer default 150)
returns uuid[]
language sql
stable security definer
set search_path to 'public'
as $function$
  WITH q AS (
    SELECT '%' || replace(replace(replace(btrim(coalesce(p_text, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat
  ),
  ids AS (
    SELECT DISTINCT CASE WHEN p_role = 'buyer' THEN pc.buyer_id ELSE pc.seller_id END AS uid
      FROM public.product_chats pc
     WHERE p_role IN ('seller', 'buyer')
  )
  SELECT coalesce(array_agg(m.uid), '{}'::uuid[]) FROM (
    SELECT i.uid
      FROM ids i
      JOIN public.profiles pr ON pr.id = i.uid, q
     WHERE i.uid IS NOT NULL
       AND btrim(coalesce(p_text, '')) <> ''
       AND (pr.nickname ILIKE q.pat OR pr.display_name ILIKE q.pat OR pr.username ILIKE q.pat)
     ORDER BY i.uid
     LIMIT LEAST(1000, GREATEST(1, coalesce(p_limit, 150))) + 1
  ) m;
$function$;
revoke all on function public.admin_trade_deal_member_search(text, text, integer) from public, anon, authenticated;
grant execute on function public.admin_trade_deal_member_search(text, text, integer) to service_role;
