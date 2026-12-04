-- telRING 배지 감사 A·C안 (Owner 「네, 모두 진행」 2026-12-04)
-- 설계: docs/audit/telring-badge-nickname-audit-2026-12-04.md §5
--
-- A: 주문 행이 지워지면 그 주문 채팅방을 소프트 삭제(deleted_at) — 기존 방 트리거가 입력 표 room_deleted 를 바꿔 배지·목록 둘 다 빠진다.
--    주문 구매자·매장 변경 / 매장 삭제도 입력 표 주문 칸이 따라간다.
-- C: 입력 표에 목록 숨김 판정에 쓰는 칸(주문 상태·주문 완료 시각·거래 진행 상태·거래 완료 시각)을 두고 원본 트리거로 맞춘다.
--    배지 계산(TS)이 목록과 같은 함수(shouldShowCommerceChatInList)로 숨김 방을 뺀다. 7일 판정은 읽을 때 한다.

alter table public.member_unread_room_inputs
  add column if not exists order_status text,
  add column if not exists order_completed_at timestamptz,
  add column if not exists trade_flow_status text,
  add column if not exists trade_completed_at timestamptz;

-- 1행 재계산 (기존 함수에 C 칸 추가)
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
      select o.buyer_user_id, o.store_id, o.order_status, o.completed_at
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

-- 주문 1건에 연결된 입력 행의 주문 칸을 원본에서 다시 쓴다(주문이 없으면 NULL)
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
  select o.buyer_user_id, o.store_id, o.order_status, o.completed_at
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

create index if not exists member_unread_room_inputs_order_idx
  on public.member_unread_room_inputs (order_id) where order_id is not null;

create or replace function internal.trg_member_unread_room_inputs_store_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- A: 주문이 지워지면 주문 채팅방도 소프트 삭제(방 트리거가 입력 표 room_deleted 갱신)
    update public.community_messenger_rooms r
       set deleted_at = now()
     where r.chat_domain = 'store_order'
       and r.domain_identity_key = 'store_order:' || old.id::text
       and r.deleted_at is null;
    perform internal.refresh_member_unread_room_inputs_for_order(old.id::text);
  else
    perform internal.refresh_member_unread_room_inputs_for_order(new.id::text);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_member_unread_room_inputs_store_orders_ins on public.store_orders;
drop trigger if exists trg_member_unread_room_inputs_store_orders_upd on public.store_orders;
drop trigger if exists trg_member_unread_room_inputs_store_orders_del on public.store_orders;

create trigger trg_member_unread_room_inputs_store_orders_ins
after insert on public.store_orders
for each row
execute function internal.trg_member_unread_room_inputs_store_orders();

create trigger trg_member_unread_room_inputs_store_orders_upd
after update of buyer_user_id, store_id, order_status, completed_at on public.store_orders
for each row
when (old.buyer_user_id is distinct from new.buyer_user_id
      or old.store_id is distinct from new.store_id
      or old.order_status is distinct from new.order_status
      or old.completed_at is distinct from new.completed_at)
execute function internal.trg_member_unread_room_inputs_store_orders();

create trigger trg_member_unread_room_inputs_store_orders_del
after delete on public.store_orders
for each row
execute function internal.trg_member_unread_room_inputs_store_orders();

-- 매장 삭제: 주인 칸 비움(기존 stores 트리거는 주인 변경만 따라갔다)
create or replace function internal.trg_member_unread_room_inputs_stores_del()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.member_unread_room_inputs m
     set store_owner_user_id = null, updated_at = now()
   where m.order_store_id = old.id and m.store_owner_user_id is not null;
  return null;
end;
$$;

drop trigger if exists trg_member_unread_room_inputs_stores_del on public.stores;
create trigger trg_member_unread_room_inputs_stores_del
after delete on public.stores
for each row
execute function internal.trg_member_unread_room_inputs_stores_del();

-- C: 거래 진행 상태·완료 시각 → 그 방의 입력 행
create or replace function internal.refresh_member_unread_room_inputs_trade_for_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flow text;
  v_completed timestamptz;
begin
  if p_room_id is null then
    return;
  end if;
  select pc.trade_flow_status, greatest(pc.seller_completed_at, pc.buyer_confirmed_at)
    into v_flow, v_completed
    from public.product_chats pc
   where pc.community_messenger_room_id = p_room_id
   order by pc.updated_at desc nulls last
   limit 1;
  update public.member_unread_room_inputs m
     set trade_flow_status = v_flow,
         trade_completed_at = v_completed,
         updated_at = now()
   where m.room_id = p_room_id
     and m.chat_domain = 'trade'
     and (m.trade_flow_status is distinct from v_flow or m.trade_completed_at is distinct from v_completed);
end;
$$;

create or replace function internal.trg_member_unread_room_inputs_product_chats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.community_messenger_room_id is not null then
    perform internal.refresh_member_unread_room_inputs_trade_for_room(old.community_messenger_room_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.community_messenger_room_id is not null then
    perform internal.refresh_member_unread_room_inputs_trade_for_room(new.community_messenger_room_id);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_member_unread_room_inputs_product_chats_ins on public.product_chats;
drop trigger if exists trg_member_unread_room_inputs_product_chats_upd on public.product_chats;
drop trigger if exists trg_member_unread_room_inputs_product_chats_del on public.product_chats;

create trigger trg_member_unread_room_inputs_product_chats_ins
after insert on public.product_chats
for each row
when (new.community_messenger_room_id is not null)
execute function internal.trg_member_unread_room_inputs_product_chats();

create trigger trg_member_unread_room_inputs_product_chats_upd
after update of trade_flow_status, seller_completed_at, buyer_confirmed_at, community_messenger_room_id on public.product_chats
for each row
when (old.trade_flow_status is distinct from new.trade_flow_status
      or old.seller_completed_at is distinct from new.seller_completed_at
      or old.buyer_confirmed_at is distinct from new.buyer_confirmed_at
      or old.community_messenger_room_id is distinct from new.community_messenger_room_id)
execute function internal.trg_member_unread_room_inputs_product_chats();

create trigger trg_member_unread_room_inputs_product_chats_del
after delete on public.product_chats
for each row
when (old.community_messenger_room_id is not null)
execute function internal.trg_member_unread_room_inputs_product_chats();

revoke all on function internal.refresh_member_unread_room_inputs_for_order(text) from public, anon, authenticated;
revoke all on function internal.refresh_member_unread_room_inputs_trade_for_room(uuid) from public, anon, authenticated;

-- 점검: 원본으로 다시 계산한 값과 표를 칸별로 비교. 계약 = 전부 0.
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
    select e.*, o.buyer_user_id, o.store_id, st.owner_user_id, o.order_status, o.completed_at as order_completed_at,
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

-- 기존 행 전체 재계산(새 칸 채움)
do $$
declare
  r record;
begin
  for r in select m.user_id, m.room_id from public.member_unread_room_inputs m loop
    perform internal.refresh_member_unread_room_input(r.user_id, r.room_id);
  end loop;
end;
$$;
