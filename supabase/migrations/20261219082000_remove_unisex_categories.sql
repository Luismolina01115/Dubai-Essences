alter table public.store_products
    add column if not exists categories text[];

update public.store_products
set categories = case
        when category = 'unisex' then array['hombre'::text, 'mujer'::text]
        when category in ('hombre', 'mujer') then array[category]
        else array['hombre'::text, 'mujer'::text]
    end,
    category = case
        when category = 'unisex' then 'hombre'
        else category
    end,
    updated_at = now();

alter table public.store_products
    alter column categories set default array[]::text[];

alter table public.store_products
    drop constraint if exists store_products_category_check;

alter table public.store_products
    add constraint store_products_category_check
    check (category in ('hombre', 'mujer'));
