alter table public.store_products
    add column if not exists deleted boolean not null default false;

drop policy if exists "Anyone can view active products" on public.store_products;
create policy "Anyone can view active products"
    on public.store_products for select to anon, authenticated
    using ((active and not deleted) or (select public.is_store_admin()));
