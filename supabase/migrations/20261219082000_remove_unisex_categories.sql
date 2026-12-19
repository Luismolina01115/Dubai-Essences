alter table public.store_products
    add column if not exists categories text[];

alter table public.store_products
    drop constraint if exists store_products_category_check;

update public.store_products
set categories = case
        when name in (
            'Rayhaan Kiss', 'Bahiya Ruby', 'Bahiya Garnet', 'Eau Brun',
            'Rayhaan Aquatica', 'Rayhaan Pacific Aura', 'Madera De Oro',
            'Liquid Brun', 'Radio Vintage', 'Veneno Bianco', 'Veneno Negro',
            'Vulcan Feu', 'Odyssey Mandarin Sky', 'Odyssey Limoni',
            'Ispiration', 'Musamam White', 'Ateeq Nusuk', 'Momentó',
            'Momentó Liquid Gold', 'Freeze', 'Freeze In Flames'
        ) then array['hombre'::text, 'mujer'::text]
        when name in (
            'Yara Tous', 'Yara Rosa', 'Yara Moi', 'Yara Elixir', 'Fakhar Woman',
            'Victoria', 'My Love', 'Lily Of Valencia', 'Baraccat Red',
            'Marshmallow Blush', 'Qissa Pink', 'Eshal Vanilla', 'Banana Bliss',
            'Pear Potion', 'Hawas Diva', 'CDN Milestone', 'Angham', 'Vulcan Baie',
            'Jasmere', 'Veneno Scarlet', 'Forbidden', 'Yara Candy Gift Set',
            'Yara Tous Gift Set', 'Yum Yum', 'Island Bliss', 'Bon Bon',
            'Nebras Elixir', 'Afeef', 'Eclaire', 'Eclaire Pistachio',
            'Odyssey Chocolate Dubai', 'CDN Untold', 'Odyssey Go Mango',
            'Ameerat Al Arab Prive', 'Petra', 'Ana Abiyedh Coral',
            'Khamrah Mira', 'Khamrah Qahwa', 'Khamrah Normal'
        ) then array['mujer'::text]
        when category = 'unisex' then array['hombre'::text, 'mujer'::text]
        when category in ('hombre', 'mujer') then array[category]
        else array['hombre'::text, 'mujer'::text]
    end,
    category = case
        when name in (
            'Rayhaan Kiss', 'Bahiya Ruby', 'Bahiya Garnet', 'Eau Brun',
            'Rayhaan Aquatica', 'Rayhaan Pacific Aura', 'Madera De Oro',
            'Liquid Brun', 'Radio Vintage', 'Veneno Bianco', 'Veneno Negro',
            'Vulcan Feu', 'Odyssey Mandarin Sky', 'Odyssey Limoni',
            'Ispiration', 'Musamam White', 'Ateeq Nusuk', 'Momentó',
            'Momentó Liquid Gold', 'Freeze', 'Freeze In Flames'
        ) then 'hombre/mujer'
        when name in (
            'Yara Tous', 'Yara Rosa', 'Yara Moi', 'Yara Elixir', 'Fakhar Woman',
            'Victoria', 'My Love', 'Lily Of Valencia', 'Baraccat Red',
            'Marshmallow Blush', 'Qissa Pink', 'Eshal Vanilla', 'Banana Bliss',
            'Pear Potion', 'Hawas Diva', 'CDN Milestone', 'Angham', 'Vulcan Baie',
            'Jasmere', 'Veneno Scarlet', 'Forbidden', 'Yara Candy Gift Set',
            'Yara Tous Gift Set', 'Yum Yum', 'Island Bliss', 'Bon Bon',
            'Nebras Elixir', 'Afeef', 'Eclaire', 'Eclaire Pistachio',
            'Odyssey Chocolate Dubai', 'CDN Untold', 'Odyssey Go Mango',
            'Ameerat Al Arab Prive', 'Petra', 'Ana Abiyedh Coral',
            'Khamrah Mira', 'Khamrah Qahwa', 'Khamrah Normal'
        ) then 'mujer'
        when category = 'unisex' then 'hombre'
        else category
    end,
    updated_at = now();

alter table public.store_products
    alter column categories set default array[]::text[];

alter table public.store_products
    add constraint store_products_category_check
    check (category in ('hombre', 'mujer', 'hombre/mujer'));
