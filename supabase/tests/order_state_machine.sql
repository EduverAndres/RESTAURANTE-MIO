-- Pruebas de permisos y RLS del ciclo del domicilio, contra la base LOCAL.
--
--   docker exec -i supabase_db_RESTAURANTE-MIO psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -q -t < supabase/tests/order_state_machine.sql
--
-- Cada bloque corre en su propia transacción y termina en ROLLBACK: no deja
-- datos. Cada caso suplanta una sesión real (rol `authenticated` + claims del
-- JWT) solo mientras corre la sentencia probada e imprime una línea `OK` o
-- `FALLO`; el script se detiene (código de salida distinto de cero) en el
-- primer bloque con un caso en FALLO.
--
-- Usuarios del seed (supabase/seed.sql):
--   cliente1  10000000-0000-4000-8000-000000000021
--   owner1    10000000-0000-4000-8000-000000000011  (dueño de La Parrilla)
--   courier1  10000000-0000-4000-8000-000000000031

-- Las filas viven solo dentro de cada transacción: se imprimen y se revisan
-- al final de cada bloque, antes del ROLLBACK.
create temp table if not exists guard_results (n serial, line text);

-- Toma un pedido del seed y lo deja en el estado pedido. Corre como postgres.
create or replace function pg_temp.stage(
  p_status public.order_status,
  p_type public.order_type,
  p_courier uuid,
  p_method public.payment_method default 'cash',
  p_payment public.payment_status default 'pending'
) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  select id into v_id from public.orders
  where store_id = '20000000-0000-4000-8000-000000000001'
  order by created_at limit 1;
  update public.orders set
    status = p_status, type = p_type, courier_id = p_courier,
    customer_id = '10000000-0000-4000-8000-000000000021',
    payment_method = p_method, payment_status = p_payment,
    address_id = case when p_type = 'delivery'
      then coalesce(address_id, (select id from public.addresses
        where user_id = '10000000-0000-4000-8000-000000000021' limit 1))
      else address_id end,
    table_number = case when p_type = 'table' then coalesce(table_number, 1) end,
    delivery_confirmed_by = null, delivery_confirmed_at = null
  where id = v_id;
  return v_id;
end $$;

-- courier1 aprobado y con documentos vigentes.
create or replace function pg_temp.activate_courier() returns void
language sql as $$
  insert into public.courier_profiles (user_id, status, vehicle_type, plate,
    document_number, city, license_expires_on, soat_expires_on)
  values ('10000000-0000-4000-8000-000000000031', 'approved', 'motorcycle',
    'ABC12D', '1234567890', 'Barranquilla', '2030-01-01', '2030-01-01')
  on conflict (user_id) do update set status = 'approved',
    license_expires_on = '2030-01-01', soat_expires_on = '2030-01-01';
$$;

-- Corre `p_sql` como la sesión de `p_uid` y anota si debía pasar o no. Un
-- UPDATE o SELECT que RLS filtra (0 filas) cuenta como rechazo.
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
    -- El rol y los claims vuelven solos: el bloque se revierte entero.
    v_ok := not p_allowed;
    v_note := ' -> ' || sqlerrm;
  end;
  insert into guard_results(line)
  values ((case when v_ok then 'OK     ' else 'FALLO  ' end) || p_case || v_note);
end $$;

-- Imprime el bloque y corta el script si algo falló.
create or replace function pg_temp.report() returns setof text
language plpgsql as $$
begin
  return query select line from guard_results order by n;
  if exists (select 1 from guard_results where line like 'FALLO%') then
    raise exception 'Hay casos en FALLO: %',
      (select string_agg(line, ' | ') from guard_results where line like 'FALLO%');
  end if;
end $$;

-- Atajo: un UPDATE sobre el pedido de prueba del bloque.
-- plpgsql, not sql: `t_case` only exists inside each block.
create or replace function pg_temp.upd(p_set text) returns text
language plpgsql as $$
begin
  return format('update public.orders set %s where id = %L', p_set,
    (select id from t_case));
end $$;

-- ---------------------------------------------------------------------------
-- Cliente
-- ---------------------------------------------------------------------------
begin;
select pg_temp.activate_courier();
create temp table t_case as select pg_temp.stage('pending', 'delivery', null) as id;
select pg_temp.expect('cliente: autoasignarse y marcar entregado (C2)', false,
  '10000000-0000-4000-8000-000000000021',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000021', status = 'delivered'$$));
select pg_temp.expect('cliente: autoasignarse sin cambiar estado (C2)', false,
  '10000000-0000-4000-8000-000000000021',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000021'$$));
select pg_temp.expect('cliente: cancelar su pedido pendiente', true,
  '10000000-0000-4000-8000-000000000021', pg_temp.upd($$status = 'cancelled'$$));
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as select pg_temp.stage('accepted', 'delivery', null) as id;
select pg_temp.expect('cliente: cancelar un pedido ya aceptado', false,
  '10000000-0000-4000-8000-000000000021', pg_temp.upd($$status = 'cancelled'$$));
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Restaurante
-- ---------------------------------------------------------------------------
begin;
create temp table t_case as
  select pg_temp.stage('pending', 'delivery', null, 'wompi', 'pending') as id;
select pg_temp.expect('restaurante: aceptar un pago en línea sin confirmar (H3)', false,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'accepted'$$));
select pg_temp.expect('restaurante: rechazar un pago en línea sin confirmar', true,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'cancelled'$$));
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as select pg_temp.stage('pending', 'delivery', null) as id;
select pg_temp.expect('restaurante: aceptar un pedido en efectivo', true,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'accepted'$$));
select pg_temp.expect('restaurante: saltar de aceptado a listo', false,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'ready'$$));
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as
  select pg_temp.stage('ready', 'delivery', '10000000-0000-4000-8000-000000000031') as id;
select pg_temp.expect('restaurante: marcar recogido un pedido que tomó un domiciliario (H4)', false,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'picked_up'$$));
select pg_temp.expect('restaurante: marcar entregado desde listo (salto)', false,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'delivered'$$));
select pg_temp.expect('restaurante: reasignar el domiciliario', false,
  '10000000-0000-4000-8000-000000000011',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000011'$$));
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as select pg_temp.stage('ready', 'delivery', null) as id;
select pg_temp.expect('restaurante: reparto propio, de listo a en camino sin domiciliario', true,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'picked_up'$$));
select pg_temp.expect('restaurante: cerrar su reparto propio como entregado', true,
  '10000000-0000-4000-8000-000000000011',
  pg_temp.upd($$status = 'delivered', delivery_confirmed_by = 'merchant', delivery_confirmed_at = now()$$));
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as select pg_temp.stage('delivered', 'delivery', null) as id;
select pg_temp.expect('restaurante: reescribir delivered_at (C1)', false,
  '10000000-0000-4000-8000-000000000011',
  pg_temp.upd($$delivered_at = now() + interval '30 days'$$));
select pg_temp.expect('restaurante: reabrir un pedido entregado', false,
  '10000000-0000-4000-8000-000000000011', pg_temp.upd($$status = 'picked_up'$$));
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Domiciliario
-- ---------------------------------------------------------------------------
begin;
select pg_temp.activate_courier();
-- Pagado en línea: el tope de efectivo del domiciliario (otra regla, ya
-- probada en su migración) no interviene en este bloque.
create temp table t_case as
  select pg_temp.stage('ready', 'delivery', null, 'mock', 'paid') as id;
select pg_temp.expect('domiciliario: tomar y cancelar en el mismo cambio (A3)', false,
  '10000000-0000-4000-8000-000000000031',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000031', status = 'cancelled'$$));
select pg_temp.expect('domiciliario activo: tomar un pedido listo y pagado', true,
  '10000000-0000-4000-8000-000000000031',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000031'$$));
select pg_temp.expect('domiciliario: marcar recogido su pedido', true,
  '10000000-0000-4000-8000-000000000031', pg_temp.upd($$status = 'picked_up'$$));
select pg_temp.expect('domiciliario: marcar entregado sin código', false,
  '10000000-0000-4000-8000-000000000031', pg_temp.upd($$status = 'delivered'$$));
select pg_temp.expect('domiciliario: cancelar después de recoger (H1)', false,
  '10000000-0000-4000-8000-000000000031', pg_temp.upd($$status = 'cancelled'$$));
select * from pg_temp.report();
rollback;

begin;
select pg_temp.activate_courier();
create temp table t_case as
  select pg_temp.stage('ready', 'delivery', null, 'wompi', 'pending') as id;
select pg_temp.expect('domiciliario: tomar un pedido en línea sin pago confirmado (H8)', false,
  '10000000-0000-4000-8000-000000000031',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000031'$$));
select * from pg_temp.report();
rollback;

begin;
select pg_temp.activate_courier();
update public.courier_profiles set soat_expires_on = '2020-01-01'
  where user_id = '10000000-0000-4000-8000-000000000031';
create temp table t_case as select pg_temp.stage('ready', 'delivery', null) as id;
select pg_temp.expect('domiciliario con SOAT vencido: tomar un pedido', false,
  '10000000-0000-4000-8000-000000000031',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000031'$$));
select * from pg_temp.report();
rollback;

begin;
-- Sin perfil aprobado (ni el cliente, aunque se haga pasar por domiciliario).
create temp table t_case as select pg_temp.stage('ready', 'delivery', null) as id;
select pg_temp.expect('cliente: tomar un pedido del pool', false,
  '10000000-0000-4000-8000-000000000021',
  pg_temp.upd($$courier_id = '10000000-0000-4000-8000-000000000021'$$));
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Ubicación del domiciliario
-- ---------------------------------------------------------------------------
begin;
create temp table t_case as
  select pg_temp.stage('picked_up', 'delivery', '10000000-0000-4000-8000-000000000031') as id;
insert into public.courier_locations (courier_id, lat, lng, updated_at)
values ('10000000-0000-4000-8000-000000000031', 11.0, -74.8, now())
on conflict (courier_id) do update set updated_at = now();
select pg_temp.expect('cliente: ve la ubicación fresca de su domiciliario', true,
  '10000000-0000-4000-8000-000000000021',
  $$select 1 from public.courier_locations where courier_id = '10000000-0000-4000-8000-000000000031'$$);
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as
  select pg_temp.stage('picked_up', 'delivery', '10000000-0000-4000-8000-000000000031') as id;
-- Borrar e insertar: el trigger set_updated_at pisaría la fecha en un UPDATE.
delete from public.courier_locations
  where courier_id = '10000000-0000-4000-8000-000000000031';
insert into public.courier_locations (courier_id, lat, lng, updated_at)
values ('10000000-0000-4000-8000-000000000031', 11.0, -74.8, now() - interval '2 hours');
select pg_temp.expect('cliente: no ve una ubicación de hace 2 horas', false,
  '10000000-0000-4000-8000-000000000021',
  $$select 1 from public.courier_locations where courier_id = '10000000-0000-4000-8000-000000000031'$$);
select * from pg_temp.report();
rollback;

begin;
create temp table t_case as
  select pg_temp.stage('delivered', 'delivery', '10000000-0000-4000-8000-000000000031') as id;
-- Ningún otro pedido en curso de este domiciliario.
update public.orders set courier_id = null
  where courier_id = '10000000-0000-4000-8000-000000000031'
    and status in ('ready', 'picked_up') and id <> (select id from t_case);
insert into public.courier_locations (courier_id, lat, lng, updated_at)
values ('10000000-0000-4000-8000-000000000031', 11.0, -74.8, now())
on conflict (courier_id) do update set updated_at = now();
select pg_temp.expect('cliente: no ve al domiciliario cuando el pedido ya se entregó', false,
  '10000000-0000-4000-8000-000000000021',
  $$select 1 from public.courier_locations where courier_id = '10000000-0000-4000-8000-000000000031'$$);
select * from pg_temp.report();
rollback;

begin;
select pg_temp.expect('cliente: publicar una ubicación como si fuera domiciliario', false,
  '10000000-0000-4000-8000-000000000021',
  $$insert into public.courier_locations (courier_id, lat, lng) values ('10000000-0000-4000-8000-000000000021', 1, 1)$$);
select * from pg_temp.report();
rollback;

-- ---------------------------------------------------------------------------
-- Código de entrega (servidor)
-- ---------------------------------------------------------------------------
begin;
create temp table t_case as
  select pg_temp.stage('picked_up', 'delivery', '10000000-0000-4000-8000-000000000031') as id;
insert into public.delivery_codes (order_id, code) values ((select id from t_case), '4821')
on conflict (order_id) do update set code = '4821', attempts = 0, locked_at = null;
create temp table t_out (step int, outcome text, attempts int, retry_at timestamptz);
insert into t_out select 1, * from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '0000', 3, 10);
insert into t_out select 2, * from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '0000', 3, 10);
insert into t_out select 3, * from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '0000', 3, 10);
insert into t_out select 4, * from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '4821', 3, 10);
insert into guard_results(line)
select case
  when string_agg(outcome, ',' order by step) = 'mismatch,mismatch,locked,locked'
    and bool_and(retry_at is not null) filter (where outcome = 'locked')
  then 'OK     código: 3 incorrectos bloquean, y bloqueado rechaza incluso el correcto'
  else 'FALLO  código: secuencia ' || string_agg(outcome, ',' order by step) end
from t_out;
-- El bloqueo vence: once minutos después el código correcto entrega.
update public.delivery_codes set locked_at = now() - interval '11 minutes'
  where order_id = (select id from t_case);
insert into guard_results(line)
select case when outcome = 'ok' then 'OK     código: vencido el bloqueo, el correcto entrega'
  else 'FALLO  código: tras el bloqueo devolvió ' || outcome end
from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '4821', 3, 10);
insert into guard_results(line)
select case when status = 'delivered' and delivery_confirmed_by = 'code'
  then 'OK     código: el pedido queda entregado y registrado como código'
  else 'FALLO  código: el pedido quedó en ' || status end
from public.orders where id = (select id from t_case);
insert into guard_results(line)
select case when outcome = 'already_delivered'
  then 'OK     código: una segunda confirmación no entrega dos veces'
  else 'FALLO  código: la doble confirmación devolvió ' || outcome end
from public.confirm_delivery_with_code(
  (select id from t_case), '10000000-0000-4000-8000-000000000031', '4821', 3, 10);
insert into guard_results(line)
select case when count(*) <= 1 then 'OK     ledger: a lo sumo una fila de ganancia por la entrega'
  else 'FALLO  ledger: ' || count(*) || ' filas' end
from public.courier_ledger where order_id = (select id from t_case);
select * from pg_temp.report();
rollback;

begin;
select pg_temp.expect('domiciliario: llamar la RPC del código desde el navegador', false,
  '10000000-0000-4000-8000-000000000031',
  $$select * from public.confirm_delivery_with_code(gen_random_uuid(), gen_random_uuid(), '0000', 5, 10)$$);
select * from pg_temp.report();
rollback;
