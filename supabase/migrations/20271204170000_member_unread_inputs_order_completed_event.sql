-- telRING 배지 감사 C안 보정 (독립 재감사 결함 1 · 2026-12-04)
-- 배지 입력의 주문 완료 시각을 목록과 같은 원장으로: 목록(`delivery-context-meta-lifecycle-enrich.ts`)은
-- `store_order_events` 의 최신 `order_completed` created_at 을 쓴다. `store_orders.completed_at` 은
-- 완료 이벤트 없는 주문(백업 521건 중 10건)에서 값이 있어, 목록은 안 숨기는데 배지만 빼는 차이가 생긴다.

create or replace function internal.store_order_completed_event_at(p_order_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select max(e.created_at)
    from public.store_order_events e
   where e.order_id = p_order_id and e.event_type = 'order_completed';
$$;

revoke all on function internal.store_order_completed_event_at(uuid) from public, anon, authenticated;

create or replace function internal.refresh_member_unread_room_input(p_user_id uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_unread integer;
  v_left timestamptz;
  v_room record;
  v_order_id text;
  v_buyer uuid;
  v_store uuid;
  v_owner uuid;
  v_order_status text;
  v_order_completed_at timestamptz;
  v_trade_flow text;
  v_trade_completed_at timestamptz;
begin
  if p_user_id is null or p_room_id is null then
    return;
  end if;

  select p.unread_count, p.left_at into v_unread, v_left
    from public.community_messenger_participants p
   where p.room_id = p_room_id and p.user_id = p_user_id;

  if not found or coalesce(v_unread, 0) <= 0 or v_left is not null then
    delete from public.member_unread_room_inputs where user_id = p_user_id and room_id = p_room_id;
    return;
  end if;

  select r.chat_domain, r.domain_identity_key, r.deleted_at, r.last_message
    into v_room
    from public.community_messenger_rooms r
   where r.id = p_room_id;

  v_order_id := null; v_buyer := null; v_store := null; v_owner := null;
  v_order_status := null; v_order_completed_at := null;
  v_trade_flow := null; v_trade_completed_at := null;

  if v_room.domain_identity_key like 'store_order:%' and v_room.domain_identity_key not like 'store_order:room:%' then
    v_order_id := nullif(btrim(split_part(substr(v_room.domain_identity_key, length('store_order:') + 1), ':', 1)), '');
    if v_order_id is not null then
      select o.buyer_user_id, o.store_id, o.order_status, internal.store_order_completed_event_at(o.id)
        into v_buyer, v_store, v_order_status, v_order_completed_at
        from public.store_orders o where o.id::text = v_order_id;
      if v_store is not null then
        select st.owner_user_id into v_owner from public.stores st where st.id = v_store;
      end if;
    end if;
  end if;

  if v_room.chat_domain = 'trade' then
    select pc.trade_flow_status, greatest(pc.seller_completed_at, pc.buyer_confirmed_at)
      into v_trade_flow, v_trade_completed_at
      from public.product_chats pc
     where pc.community_messenger_room_id = p_room_id
     order by pc.updated_at desc nulls last
     limit 1;
  end if;

  insert into public.member_unread_room_inputs as m
    (user_id, room_id, unread_count, chat_domain, domain_identity_key, room_deleted, last_message_has_content,
     order_id, order_buyer_user_id, order_store_id, store_owner_user_id,
     order_status, order_completed_at, trade_flow_status, trade_completed_at, updated_at)
  values
    (p_user_id, p_room_id, v_unread, v_room.chat_domain, v_room.domain_identity_key, v_room.deleted_at is not null,
     internal.cm_badge_text_has_content(v_room.last_message), v_order_id, v_buyer, v_store, v_owner,
     v_order_status, v_order_completed_at, v_trade_flow, v_trade_completed_at, now())
  on conflict (user_id, room_id) do update set
    unread_count = excluded.unread_count,
    chat_domain = excluded.chat_domain,
    domain_identity_key = excluded.domain_identity_key,
    room_deleted = excluded.room_deleted,
    last_message_has_content = excluded.last_message_has_content,
    order_id = excluded.order_id,
    order_buyer_user_id = excluded.order_buyer_user_id,
    order_store_id = excluded.order_store_id,
    store_owner_user_id = excluded.store_owner_user_id,
    order_status = excluded.order_status,
    order_completed_at = excluded.order_completed_at,
    trade_flow_status = excluded.trade_flow_status,
    trade_completed_at = excluded.trade_completed_at,
    updated_at = now();
end;
$$;

create or replace function internal.refresh_member_unread_room_inputs_for_order(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_buyer uuid;
  v_store uuid;
  v_owner uuid;
  v_status text;
  v_completed timestamptz;
begin
  if p_order_id is null or btrim(p_order_id) = '' then
    return;
  end if;
  select o.buyer_user_id, o.store_id, o.order_status, internal.store_order_completed_event_at(o.id)
    into v_buyer, v_store, v_status, v_completed
    from public.store_orders o where o.id::text = p_order_id;
  if v_store is not null then
    select st.owner_user_id into v_owner from public.stores st where st.id = v_store;
  end if;
  update public.member_unread_room_inputs m
     set order_buyer_user_id = v_buyer,
         order_store_id = v_store,
         store_owner_user_id = v_owner,
         order_status = v_status,
         order_completed_at = v_completed,
         updated_at = now()
   where m.order_id = p_order_id
     and (m.order_buyer_user_id is distinct from v_buyer
          or m.order_store_id is distinct from v_store
          or m.store_owner_user_id is distinct from v_owner
          or m.order_status is distinct from v_status
          or m.order_completed_at is distinct from v_completed);
end;
$$;

create or replace function internal.trg_member_unread_room_inputs_store_order_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.order_id is not null then
    perform internal.refresh_member_unread_room_inputs_for_order(old.order_id::text);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.order_id is not null then
    perform internal.refresh_member_unread_room_inputs_for_order(new.order_id::text);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_member_unread_room_inputs_store_order_events_ins on public.store_order_events;
drop trigger if exists trg_member_unread_room_inputs_store_order_events_upd on public.store_order_events;
drop trigger if exists trg_member_unread_room_inputs_store_order_events_del on public.store_order_events;

create trigger trg_member_unread_room_inputs_store_order_events_ins
after insert on public.store_order_events
for each row
when (new.event_type = 'order_completed')
execute function internal.trg_member_unread_room_inputs_store_order_events();

create trigger trg_member_unread_room_inputs_store_order_events_upd
after update of event_type, created_at, order_id on public.store_order_events
for each row
when (old.event_type = 'order_completed' or new.event_type = 'order_completed')
execute function internal.trg_member_unread_room_inputs_store_order_events();

create trigger trg_member_unread_room_inputs_store_order_events_del
after delete on public.store_order_events
for each row
when (old.event_type = 'order_completed')
execute function internal.trg_member_unread_room_inputs_store_order_events();

create or replace function public.member_unread_room_inputs_drift()
returns table (
  missing_in_table bigint,
  extra_in_table bigint,
  diff_unread bigint,
  diff_room bigint,
  diff_order bigint,
  diff_lifecycle bigint,
  total_rows bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with exp as (
    select p.user_id, p.room_id, p.unread_count, r.chat_domain, r.domain_identity_key,
           (r.deleted_at is not null) as room_deleted,
           internal.cm_badge_text_has_content(r.last_message) as has_content,
           case when r.domain_identity_key like 'store_order:%' and r.domain_identity_key not like 'store_order:room:%'
                then nullif(btrim(split_part(substr(r.domain_identity_key, length('store_order:') + 1), ':', 1)), '')
           end as order_id
      from public.community_messenger_participants p
      join public.community_messenger_rooms r on r.id = p.room_id
     where p.unread_count > 0 and p.left_at is null
  ), exp2 as (
    select e.*, o.buyer_user_id, o.store_id, st.owner_user_id, o.order_status, internal.store_order_completed_event_at(o.id) as order_completed_at,
           pc.trade_flow_status, pc.trade_completed_at
      from exp e
      left join public.store_orders o on o.id::text = e.order_id
      left join public.stores st on st.id = o.store_id
      left join lateral (
        select x.trade_flow_status, greatest(x.seller_completed_at, x.buyer_confirmed_at) as trade_completed_at
          from public.product_chats x
         where e.chat_domain = 'trade' and x.community_messenger_room_id = e.room_id
         order by x.updated_at desc nulls last
         limit 1
      ) pc on true
  )
  select
    count(*) filter (where m.user_id is null),
    count(*) filter (where e.user_id is null),
    count(*) filter (where e.user_id is not null and m.user_id is not null and m.unread_count <> e.unread_count),
    count(*) filter (where e.user_id is not null and m.user_id is not null and (
      m.room_deleted <> e.room_deleted
      or m.last_message_has_content <> e.has_content
      or m.chat_domain is distinct from e.chat_domain
      or m.domain_identity_key is distinct from e.domain_identity_key)),
    count(*) filter (where e.user_id is not null and m.user_id is not null and (
      m.order_id is distinct from e.order_id
      or m.order_buyer_user_id is distinct from e.buyer_user_id
      or m.order_store_id is distinct from e.store_id
      or m.store_owner_user_id is distinct from e.owner_user_id)),
    count(*) filter (where e.user_id is not null and m.user_id is not null and (
      m.order_status is distinct from e.order_status
      or m.order_completed_at is distinct from e.order_completed_at
      or m.trade_flow_status is distinct from e.trade_flow_status
      or m.trade_completed_at is distinct from e.trade_completed_at)),
    count(*)
  from exp2 e
  full join public.member_unread_room_inputs m on m.user_id = e.user_id and m.room_id = e.room_id;
$$;

revoke all on function public.member_unread_room_inputs_drift() from public, anon, authenticated;
grant execute on function public.member_unread_room_inputs_drift() to service_role;

-- 주문 연결 행만 다시 계산
do $$
declare
  r record;
begin
  for r in select m.user_id, m.room_id from public.member_unread_room_inputs m where m.order_id is not null loop
    perform internal.refresh_member_unread_room_input(r.user_id, r.room_id);
  end loop;
end;
$$;
