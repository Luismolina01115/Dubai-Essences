alter table public.store_orders
    add column if not exists customer_phone text not null default '',
    add column if not exists customer_address text not null default '',
    add column if not exists privacy_accepted_at timestamptz;

create or replace function public.create_guest_store_order(
    p_customer_name text,
    p_customer_email text,
    p_customer_phone text,
    p_customer_address text,
    p_items jsonb,
    p_privacy_accepted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_item record;
    v_order_id uuid;
    v_product_id text;
    v_product_name text;
    v_product_price numeric(10, 2);
    v_product_stock integer;
    v_quantity integer;
    v_items jsonb := '[]'::jsonb;
    v_total numeric(10, 2) := 0;
begin
    if p_privacy_accepted is not true then
        raise exception using errcode = '22023', message = 'Privacy consent is required';
    end if;

    if length(btrim(coalesce(p_customer_name, ''))) not between 2 and 120 then
        raise exception using errcode = '22023', message = 'Customer name is invalid';
    end if;
    if length(btrim(coalesce(p_customer_email, ''))) > 254
       or btrim(coalesce(p_customer_email, '')) !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
        raise exception using errcode = '22023', message = 'Customer email is invalid';
    end if;
    if length(btrim(coalesce(p_customer_phone, ''))) not between 6 and 40 then
        raise exception using errcode = '22023', message = 'Customer phone is invalid';
    end if;
    if length(btrim(coalesce(p_customer_address, ''))) not between 5 and 500 then
        raise exception using errcode = '22023', message = 'Customer address is invalid';
    end if;

    if coalesce(jsonb_typeof(p_items), '') <> 'array' then
        raise exception using errcode = '22023', message = 'Order items must be an array';
    end if;
    if jsonb_array_length(p_items) not between 1 and 20 then
        raise exception using errcode = '22023', message = 'Order item count is invalid';
    end if;
    if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where jsonb_typeof(entry.value) <> 'object'
           or length(btrim(coalesce(entry.value ->> 'product_id', ''))) not between 1 and 160
           or coalesce(entry.value ->> 'quantity', '') !~ '^[1-9][0-9]{0,2}$'
    ) then
        raise exception using errcode = '22023', message = 'Order item data is invalid';
    end if;
    if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        group by btrim(entry.value ->> 'product_id')
        having count(*) > 1
    ) then
        raise exception using errcode = '22023', message = 'Duplicate products are not allowed';
    end if;

    for v_item in
        select entry.value
        from jsonb_array_elements(p_items) as entry(value)
    loop
        v_product_id := btrim(v_item.value ->> 'product_id');
        v_quantity := (v_item.value ->> 'quantity')::integer;
        if v_quantity > 99 then
            raise exception using errcode = '22023', message = 'Product quantity is invalid';
        end if;

        select product.id, product.name, product.price, product.stock
        into v_product_id, v_product_name, v_product_price, v_product_stock
        from public.store_products as product
        where product.id = v_product_id
          and product.active
          and not product.deleted
        for update;

        if not found or v_product_price is null then
            raise exception using errcode = '22023', message = 'A product is no longer available';
        end if;
        if v_product_stock < v_quantity then
            raise exception using errcode = '22023', message = 'A product has insufficient stock';
        end if;

        v_items := v_items || jsonb_build_array(jsonb_build_object(
            'product_id', v_product_id,
            'name', v_product_name,
            'price', v_product_price,
            'quantity', v_quantity
        ));
        v_total := v_total + (v_product_price * v_quantity);
    end loop;

    insert into public.store_orders (
        customer_name,
        customer_email,
        customer_phone,
        customer_address,
        privacy_accepted_at,
        status,
        items,
        total
    )
    values (
        btrim(p_customer_name),
        lower(btrim(p_customer_email)),
        btrim(p_customer_phone),
        btrim(p_customer_address),
        now(),
        'pending',
        v_items,
        v_total
    )
    returning id into v_order_id;

    return jsonb_build_object(
        'orderId', v_order_id,
        'items', v_items,
        'total', v_total
    );
end;
$$;

revoke all on function public.create_guest_store_order(text, text, text, text, jsonb, boolean)
    from public, anon, authenticated;
grant execute on function public.create_guest_store_order(text, text, text, text, jsonb, boolean)
    to service_role;
