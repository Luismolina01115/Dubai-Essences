create table if not exists public.store_admins (
    user_id uuid primary key references auth.users (id) on delete cascade,
    created_at timestamptz not null default now()
);

alter table public.store_admins enable row level security;

drop policy if exists "Admins can read their own role" on public.store_admins;
create policy "Admins can read their own role"
    on public.store_admins for select to authenticated
    using (user_id = (select auth.uid()));

create or replace function public.is_store_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.store_admins
        where user_id = (select auth.uid())
    );
$$;

revoke all on function public.is_store_admin() from public;
grant execute on function public.is_store_admin() to anon, authenticated;

create table if not exists public.store_products (
    id text primary key,
    name text not null unique,
    category text not null check (category in ('hombre', 'mujer', 'unisex')),
    description text not null default '',
    image text,
    price numeric(10, 2) check (price is null or price >= 0),
    stock integer not null default 0 check (stock >= 0),
    active boolean not null default true,
    updated_at timestamptz not null default now()
);

alter table public.store_products enable row level security;

drop policy if exists "Anyone can view active products" on public.store_products;
create policy "Anyone can view active products"
    on public.store_products for select to anon, authenticated
    using (active or (select public.is_store_admin()));

drop policy if exists "Admins can manage products" on public.store_products;
create policy "Admins can manage products"
    on public.store_products for all to authenticated
    using ((select public.is_store_admin()))
    with check ((select public.is_store_admin()));

create table if not exists public.store_content (
    key text primary key,
    value text not null,
    updated_at timestamptz not null default now()
);

alter table public.store_content enable row level security;

drop policy if exists "Anyone can view store content" on public.store_content;
create policy "Anyone can view store content"
    on public.store_content for select to anon, authenticated
    using (true);

drop policy if exists "Admins can manage store content" on public.store_content;
create policy "Admins can manage store content"
    on public.store_content for all to authenticated
    using ((select public.is_store_admin()))
    with check ((select public.is_store_admin()));

insert into public.store_content (key, value)
values
    ('hero_intro', 'Fragancias creadas para acompañar momentos inolvidables, con un estilo elegante, íntimo y memorables.'),
    ('manifesto_title', 'Fragancias con algo que decir.'),
    ('manifesto_text', 'Cada perfume cuenta una historia: la de una piel, una noche, un recuerdo. Aquí el lujo vive en la sutileza y la intensidad se convierte en presencia.')
on conflict (key) do nothing;

create table if not exists public.store_orders (
    id uuid primary key default gen_random_uuid(),
    customer_id uuid references auth.users (id) on delete set null,
    customer_name text not null,
    customer_email text not null,
    status text not null default 'pending',
    items jsonb not null default '[]'::jsonb,
    total numeric(10, 2) not null default 0 check (total >= 0),
    created_at timestamptz not null default now()
);

alter table public.store_orders enable row level security;

drop policy if exists "Customers can view their own orders" on public.store_orders;
create policy "Customers can view their own orders"
    on public.store_orders for select to authenticated
    using (customer_id = (select auth.uid()));

drop policy if exists "Admins can view orders" on public.store_orders;
create policy "Admins can view orders"
    on public.store_orders for select to authenticated
    using ((select public.is_store_admin()));

create table if not exists public.store_conversations (
    id uuid primary key default gen_random_uuid(),
    customer_id uuid not null unique references auth.users (id) on delete cascade,
    customer_name text not null default 'Cliente',
    customer_email text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.store_conversations enable row level security;

drop policy if exists "Customers and admins can view conversations" on public.store_conversations;
create policy "Customers and admins can view conversations"
    on public.store_conversations for select to authenticated
    using (
        customer_id = (select auth.uid())
        or (select public.is_store_admin())
    );

drop policy if exists "Customers can start their own conversation" on public.store_conversations;
create policy "Customers can start their own conversation"
    on public.store_conversations for insert to authenticated
    with check (customer_id = (select auth.uid()));

create or replace function public.set_store_conversation_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    select
        coalesce(raw_user_meta_data ->> 'name', email, 'Cliente'),
        coalesce(email, '')
    into new.customer_name, new.customer_email
    from auth.users
    where id = new.customer_id;
    return new;
end;
$$;

drop trigger if exists store_conversations_set_customer on public.store_conversations;
create trigger store_conversations_set_customer
    before insert on public.store_conversations
    for each row execute function public.set_store_conversation_customer();
revoke all on function public.set_store_conversation_customer() from public;

drop policy if exists "Admins can update conversations" on public.store_conversations;
create policy "Admins can update conversations"
    on public.store_conversations for update to authenticated
    using ((select public.is_store_admin()))
    with check ((select public.is_store_admin()));

create table if not exists public.store_messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.store_conversations (id) on delete cascade,
    sender_id uuid not null references auth.users (id) on delete cascade,
    body text not null check (length(trim(body)) > 0 and length(body) <= 4000),
    created_at timestamptz not null default now()
);

alter table public.store_messages enable row level security;

drop policy if exists "Conversation members can view messages" on public.store_messages;
create policy "Conversation members can view messages"
    on public.store_messages for select to authenticated
    using (
        (select public.is_store_admin())
        or exists (
            select 1
            from public.store_conversations
            where id = conversation_id
              and customer_id = (select auth.uid())
        )
    );

drop policy if exists "Conversation members can send messages" on public.store_messages;
create policy "Conversation members can send messages"
    on public.store_messages for insert to authenticated
    with check (
        sender_id = (select auth.uid())
        and (
            (select public.is_store_admin())
            or exists (
                select 1
                from public.store_conversations
                where id = conversation_id
                  and customer_id = (select auth.uid())
            )
        )
    );

create or replace function public.touch_store_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.store_conversations
    set updated_at = new.created_at
    where id = new.conversation_id;
    return new;
end;
$$;

drop trigger if exists store_messages_touch_conversation on public.store_messages;
create trigger store_messages_touch_conversation
    after insert on public.store_messages
    for each row execute function public.touch_store_conversation();
revoke all on function public.touch_store_conversation() from public;

do $$
begin
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'store_messages'
    ) then
        alter publication supabase_realtime add table public.store_messages;
    end if;
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'store_conversations'
    ) then
        alter publication supabase_realtime add table public.store_conversations;
    end if;
end;
$$;

grant select on public.store_admins to authenticated;
grant select on public.store_products to anon, authenticated;
grant insert, update, delete on public.store_products to authenticated;
grant select on public.store_content to anon, authenticated;
grant insert, update, delete on public.store_content to authenticated;
grant select on public.store_orders to authenticated;
grant select, insert, update on public.store_conversations to authenticated;
grant select, insert on public.store_messages to authenticated;

-- After applying this migration, grant the existing store account access:
-- insert into public.store_admins (user_id)
-- select id from auth.users where email = 'admin@example.com'
-- on conflict do nothing;
