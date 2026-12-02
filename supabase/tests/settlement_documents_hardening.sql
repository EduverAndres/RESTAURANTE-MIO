-- Pruebas de 20261202000400_settlement_documents_and_hardening.sql, contra la
-- base LOCAL:
--
--   docker exec -i supabase_db_RESTAURANTE-MIO psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -q -t < supabase/tests/settlement_documents_hardening.sql
--
-- Mismo formato que order_state_machine.sql: cada bloque en su transacción,
-- con ROLLBACK; una línea `OK` o `FALLO` por caso, y el script se detiene en
-- el primer bloque con un FALLO.
--
-- Usuarios del seed (supabase/seed.sql):
--   admin     10000000-0000-4000-8000-000000000001
--   owner1    10000000-0000-4000-8000-000000000011
--   cliente1  10000000-0000-4000-8000-000000000021
--   courier1  10000000-0000-4000-8000-000000000031

create temp table if not exists guard_results (n serial, line text);

-- Corre `p_sql` como la sesión de `p_uid`. Un UPDATE o SELECT que RLS filtra
-- (0 filas) cuenta como rechazo.
create or replace function pg_temp.expect(
  p_case text, p_allowed boolean, p_uid uuid, p_sql text
) returns void
language plpgsql as $$
declare
  v_rows integer;
  v_ok boolean;
  v_note text := '';
begin
  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    execute p_sql;
    get diagnostics v_rows = row_count;
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '', true);
    v_ok := p_allowed = (v_rows > 0);
    if not p_allowed and v_rows = 0 then v_note := ' (0 filas)'; end if;
  exception when others then
    v_ok := not p_allowed;
    v_note := ' -> ' || sqlerrm;
  end;
  insert into guard_results(line)
  values ((case when v_ok then 'OK     ' else 'FALLO  ' end) || p_case || v_note);
end $$;

create or replace function pg_temp.check(p_case text, p_ok boolean)
returns void
language sql as $$
  insert into guard_results(line)
  values ((case when p_ok then 'OK     ' else 'FALLO  ' end) || p_case);
$$;

create or replace function pg_temp.report() returns setof text
language plpgsql as $$
begin
  return query select line from guard_results order by n;
  if exists (select 1 from guard_results where line like 'FALLO%') then
    raise exception 'Hay casos en FALLO: %',
      (select string_agg(line, ' | ') from guard_results where line like 'FALLO%');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Permisos de funciones
-- ---------------------------------------------------------------------------
begin;
select pg_temp.check('next_short_code: el navegador ya no la ejecuta',
  not has_function_privilege('anon', 'public.next_short_code()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.next_short_code()', 'EXECUTE'));
select pg_temp.check('next_short_code: el servidor sí',
  has_function_privilege('service_role', 'public.next_short_code()', 'EXECUTE'));
select pg_temp.check('user_role_of: sin llamadas anónimas',
  not has_function_privilege('anon', 'public.user_role_of(uuid)', 'EXECUTE'));
select pg_temp.check('user_role_of: las políticas de usuarios autenticados la siguen usando',
  has_function_privilege('authenticated', 'public.user_role_of(uuid)', 'EXECUTE'));
select pg_temp.check('can_edit_order_items: nadie desde el navegador',
  not has_function_privilege('anon', 'public.can_edit_order_items(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.can_edit_order_items(uuid)', 'EXECUTE'));
select pg_temp.check('admin_courier_balances: solo el servidor',
  not has_function_privilege('authenticated', 'public.admin_courier_balances()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_courier_balances()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.admin_courier_balances()', 'EXECUTE'));
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Crear tiendas
-- ---------------------------------------------------------------------------
begin;
select pg_temp.expect('cliente: crear una tienda', false,
  '10000000-0000-4000-8000-000000000021',
  $$insert into public.stores (name, slug, owner_id)
    values ('Tienda pirata', 'tienda-pirata-test', '10000000-0000-4000-8000-000000000021')$$);
select pg_temp.expect('domiciliario: crear una tienda', false,
  '10000000-0000-4000-8000-000000000031',
  $$insert into public.stores (name, slug, owner_id)
    values ('Otra tienda', 'otra-tienda-test', '10000000-0000-4000-8000-000000000031')$$);
select pg_temp.expect('comerciante: crear su tienda', true,
  '10000000-0000-4000-8000-000000000011',
  $$insert into public.stores (name, slug, owner_id)
    values ('Sucursal norte', 'sucursal-norte-test', '10000000-0000-4000-8000-000000000011')$$);
select pg_temp.expect('comerciante: crear una tienda a nombre de otro', false,
  '10000000-0000-4000-8000-000000000011',
  $$insert into public.stores (name, slug, owner_id)
    values ('Ajena', 'ajena-test', '10000000-0000-4000-8000-000000000021')$$);
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Documentos del domiciliario
-- ---------------------------------------------------------------------------
begin;
select pg_temp.check('bucket courier-documents: privado, 5 MB, fotos y PDF',
  exists (select 1 from storage.buckets where id = 'courier-documents'
    and public = false and file_size_limit = 5242880
    and allowed_mime_types @> array['image/jpeg', 'application/pdf']));
select pg_temp.expect('domiciliario: subir a su carpeta', true,
  '10000000-0000-4000-8000-000000000031',
  $$insert into storage.objects (bucket_id, name)
    values ('courier-documents', '10000000-0000-4000-8000-000000000031/id-1.jpg')$$);
select pg_temp.expect('domiciliario: subir a la carpeta de otro', false,
  '10000000-0000-4000-8000-000000000031',
  $$insert into storage.objects (bucket_id, name)
    values ('courier-documents', '10000000-0000-4000-8000-000000000021/id-1.jpg')$$);
select pg_temp.expect('cliente: subir a su propia carpeta de documentos', false,
  '10000000-0000-4000-8000-000000000021',
  $$insert into storage.objects (bucket_id, name)
    values ('courier-documents', '10000000-0000-4000-8000-000000000021/id-1.jpg')$$);
select pg_temp.expect('domiciliario: ver su documento', true,
  '10000000-0000-4000-8000-000000000031',
  $$select 1 from storage.objects where bucket_id = 'courier-documents'
    and name = '10000000-0000-4000-8000-000000000031/id-1.jpg'$$);
select pg_temp.expect('cliente: ver el documento de un domiciliario', false,
  '10000000-0000-4000-8000-000000000021',
  $$select 1 from storage.objects where bucket_id = 'courier-documents'$$);
select pg_temp.expect('comerciante: ver el documento de un domiciliario', false,
  '10000000-0000-4000-8000-000000000011',
  $$select 1 from storage.objects where bucket_id = 'courier-documents'$$);
select pg_temp.expect('admin: ver el documento de un domiciliario', true,
  '10000000-0000-4000-8000-000000000001',
  $$select 1 from storage.objects where bucket_id = 'courier-documents'$$);
select pg_temp.expect('domiciliario: borrar su documento por la API', false,
  '10000000-0000-4000-8000-000000000031',
  $$delete from storage.objects where bucket_id = 'courier-documents'$$);
select pg_temp.expect('domiciliario: renombrar su documento por la API', false,
  '10000000-0000-4000-8000-000000000031',
  $$update storage.objects set name = '10000000-0000-4000-8000-000000000031/x.jpg'
    where bucket_id = 'courier-documents'$$);
select * from pg_temp.report();
rollback;

begin;
insert into public.courier_profiles (user_id, status, vehicle_type)
values ('10000000-0000-4000-8000-000000000031', 'pending', 'motorcycle')
on conflict (user_id) do nothing;
do $$
begin
  begin
    update public.courier_profiles
    set id_document_path = '10000000-0000-4000-8000-000000000021/id-1.jpg'
    where user_id = '10000000-0000-4000-8000-000000000031';
    perform pg_temp.check('perfil: guardar un documento fuera de su carpeta', false);
  exception when check_violation then
    perform pg_temp.check('perfil: un documento fuera de su carpeta se rechaza', true);
  end;
end $$;
update public.courier_profiles
set id_document_path = '10000000-0000-4000-8000-000000000031/id-1.jpg'
where user_id = '10000000-0000-4000-8000-000000000031';
select pg_temp.check('perfil: un documento en su carpeta se guarda',
  exists (select 1 from public.courier_profiles
    where user_id = '10000000-0000-4000-8000-000000000031'
      and id_document_path is not null));
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Qué datos del cliente ve el domiciliario
-- ---------------------------------------------------------------------------
begin;
-- Solo el pedido de prueba relaciona a courier1 con cliente1.
update public.orders set courier_id = null
where courier_id = '10000000-0000-4000-8000-000000000031';
create temp table t_case as
  select id from public.orders
  where store_id = '20000000-0000-4000-8000-000000000001'
  order by created_at limit 1;
update public.orders set
  type = 'delivery', status = 'picked_up',
  courier_id = '10000000-0000-4000-8000-000000000031',
  customer_id = '10000000-0000-4000-8000-000000000021',
  address_id = coalesce(address_id, (select id from public.addresses
    where user_id = '10000000-0000-4000-8000-000000000021' limit 1))
where id = (select id from t_case);
select pg_temp.expect('domiciliario: ve al cliente de la entrega en curso', true,
  '10000000-0000-4000-8000-000000000031',
  $$select 1 from public.profiles where id = '10000000-0000-4000-8000-000000000021'$$);
update public.orders set status = 'delivered', delivered_at = now() - interval '2 days'
where id = (select id from t_case);
select pg_temp.expect('domiciliario: ve al cliente de una entrega de hace 2 días', true,
  '10000000-0000-4000-8000-000000000031',
  $$select 1 from public.profiles where id = '10000000-0000-4000-8000-000000000021'$$);
update public.orders set delivered_at = now() - interval '8 days'
where id = (select id from t_case);
select pg_temp.expect('domiciliario: ya no ve al cliente de una entrega de hace 8 días', false,
  '10000000-0000-4000-8000-000000000031',
  $$select 1 from public.profiles where id = '10000000-0000-4000-8000-000000000021'$$);
select pg_temp.expect('restaurante: sigue viendo a su cliente', true,
  '10000000-0000-4000-8000-000000000011',
  $$select 1 from public.profiles where id = '10000000-0000-4000-8000-000000000021'$$);
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Liquidación en días de Bogotá, sin hueco desde la última ventana UTC
-- ---------------------------------------------------------------------------
begin;
-- Una tienda nueva con una liquidación heredada en días UTC (lunes 7 al
-- domingo 13 de enero de 2030) y tres entregas en efectivo para recoger:
--   A  domingo 13, 21:00 Bogotá = 14 a las 02:00Z: entre el fin UTC (00:00Z)
--      y el corte de Bogotá (05:00Z). El cambio de zona no puede perderla.
--   B  domingo 20, 22:00 Bogotá = 21 a las 03:00Z: semana del 14 al 20.
--   C  lunes 21, 01:00 Bogotá = 21 a las 06:00Z: ya es la semana siguiente.
insert into public.stores (id, name, slug, owner_id)
values ('20000000-0000-4000-8000-0000000000f1', 'Ventanas', 'ventanas-test',
  '10000000-0000-4000-8000-000000000011');
insert into public.payouts (store_id, period_start, period_end, window_start, window_end)
values ('20000000-0000-4000-8000-0000000000f1', '2030-01-07', '2030-01-13',
  '2030-01-07T00:00:00Z', '2030-01-14T00:00:00Z');
insert into public.orders (store_id, type, status, payment_method, subtotal, delivered_at)
values
  ('20000000-0000-4000-8000-0000000000f1', 'pickup', 'delivered', 'cash', 10000, '2030-01-14T02:00:00Z'),
  ('20000000-0000-4000-8000-0000000000f1', 'pickup', 'delivered', 'cash', 20000, '2030-01-21T03:00:00Z'),
  ('20000000-0000-4000-8000-0000000000f1', 'pickup', 'delivered', 'cash', 40000, '2030-01-21T06:00:00Z');
create temp table t_run1 as select * from public.generate_payouts('2030-01-14', '2030-01-20');
select pg_temp.check('liquidación: arranca donde terminó la ventana UTC anterior',
  exists (select 1 from public.payouts
    where store_id = '20000000-0000-4000-8000-0000000000f1'
      and period_start = '2030-01-14'
      and window_start = '2030-01-14T00:00:00Z'));
select pg_temp.check('liquidación: corta a medianoche de Bogotá (05:00Z)',
  exists (select 1 from public.payouts
    where store_id = '20000000-0000-4000-8000-0000000000f1'
      and period_start = '2030-01-14'
      and window_end = '2030-01-21T05:00:00Z'));
select pg_temp.check('liquidación: incluye A y B, deja C para la semana siguiente',
  (select gross from public.payouts
    where store_id = '20000000-0000-4000-8000-0000000000f1'
      and period_start = '2030-01-14') = 30000);
create temp table t_run2 as select * from public.generate_payouts('2030-01-21', '2030-01-27');
select pg_temp.check('liquidación: la semana siguiente continúa sin hueco y recoge C',
  exists (select 1 from public.payouts
    where store_id = '20000000-0000-4000-8000-0000000000f1'
      and period_start = '2030-01-21'
      and window_start = '2030-01-21T05:00:00Z'
      and window_end = '2030-01-28T05:00:00Z'
      and gross = 40000));
select * from pg_temp.report();
rollback;
