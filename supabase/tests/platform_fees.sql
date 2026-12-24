-- Pruebas de las tarifas de la plataforma, contra la base LOCAL.
--
--   docker exec -i supabase_db_RESTAURANTE-MIO psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -q -t < supabase/tests/platform_fees.sql
--
-- Cubre 20261203000100: la comisión congelada, la tarifa de servicio del
-- cliente, la tarifa por entrega del domiciliario y que cada peso que paga el
-- cliente termine en una sola parte. Cada bloque corre en su propia
-- transacción y termina en ROLLBACK. Imprime `OK` o `FALLO` por caso y se
-- detiene en el primer bloque con un FALLO.

create temp table if not exists guard_results (n serial, line text);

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

-- Compara y, si falla, muestra los dos valores.
create or replace function pg_temp.is(p_case text, p_got text, p_want text)
returns void
language sql as $$
  insert into guard_results(line)
  values (case when p_got is not distinct from p_want then 'OK     ' || p_case
    else format('FALLO  %s: %s, se esperaba %s', p_case, p_got, p_want) end);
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

create or replace function pg_temp.fees(p_service numeric, p_courier numeric)
returns void
language sql as $$
  update public.platform_settings
  set service_fee = p_service, courier_fee = p_courier where id;
$$;

-- Una tienda nueva por caso: su liquidación solo tiene ese pedido.
create or replace function pg_temp.new_store() returns uuid
language sql as $$
  insert into public.stores (owner_id, slug, name, status)
  values ('10000000-0000-4000-8000-000000000011',
    'prueba-' || left(gen_random_uuid()::text, 8), 'Prueba', 'active')
  returning id;
$$;

-- $40.000 de productos, $4.000 de cupón, $5.000 de crédito, $2.000 de propina.
create or replace function pg_temp.place(
  p_store uuid,
  p_type public.order_type,
  p_method public.payment_method,
  p_delivery_fee numeric default 5000
) returns uuid
language sql as $$
  insert into public.orders (store_id, customer_id, address_id, type,
    table_number, subtotal, merchant_discount, platform_discount, delivery_fee,
    tip, payment_method, payment_status, status, company_id)
  values (p_store, '10000000-0000-4000-8000-000000000021',
    case when p_type = 'delivery'
      then (select id from public.addresses
        where user_id = '10000000-0000-4000-8000-000000000021' limit 1) end,
    p_type, case when p_type = 'table' then 1 end,
    40000, 4000, 5000,
    case when p_type = 'delivery' then p_delivery_fee else 0 end, 2000,
    p_method,
    (case when p_method = 'cash' then 'pending' else 'paid' end)::public.payment_status,
    'ready',
    case when p_method = 'corporate' then (select id from public.companies limit 1) end)
  returning id;
$$;

create or replace function pg_temp.claim(p_order uuid, p_courier uuid)
returns void
language sql as $$
  update public.orders set courier_id = p_courier where id = p_order;
$$;

create or replace function pg_temp.deliver(p_order uuid) returns void
language sql as $$
  update public.orders set status = 'picked_up'
  where id = p_order and type = 'delivery';
  update public.orders
  set status = 'delivered', delivery_confirmed_by = 'merchant',
    delivery_confirmed_at = now()
  where id = p_order;
$$;

-- Deja a courier1 con exactamente `p_done` entregas completadas.
create or replace function pg_temp.set_completed(p_done integer) returns void
language sql as $$
  delete from public.courier_ledger;
  update public.orders set courier_id = null
  where courier_id = '10000000-0000-4000-8000-000000000031';
  insert into public.orders (store_id, type, status, subtotal, delivery_fee,
    courier_id, delivered_at)
  select '20000000-0000-4000-8000-000000000002', 'delivery', 'delivered',
    10000, 3000, '10000000-0000-4000-8000-000000000031',
    now() - interval '60 days'
  from generate_series(1, p_done);
$$;

create or replace function pg_temp.amounts(p_order uuid) returns text
language sql as $$
  select format('comisión %s, servicio %s, domiciliario %s, total %s',
    platform_fee::float8, service_fee::float8, courier_fee::float8, total::float8)
  from public.orders where id = p_order;
$$;

-- Dónde termina la plata: quien la recibió, más lo que mueve su liquidación.
create or replace function pg_temp.split(p_order uuid) returns text
language sql as $$
  with o as (select * from public.orders where id = p_order),
  p as (
    select coalesce(sum(p.net), 0) as net from public.payouts p, o
    where p.store_id = o.store_id
  ),
  l as (
    select coalesce(sum(l.earnings - l.cash_collected), 0) as net
    from public.courier_ledger l where l.order_id = p_order
  ),
  holder as (
    select o.total,
      case when o.payment_method <> 'cash' then 'plataforma'
        when o.courier_id is null then 'comercio' else 'domiciliario' end as who
    from o
  )
  select format('comercio %s, domiciliario %s, plataforma %s',
    ((case when who = 'comercio' then total else 0 end) + p.net)::float8,
    ((case when who = 'domiciliario' then total else 0 end) + l.net)::float8,
    ((case when who = 'plataforma' then total else 0 end) - p.net - l.net)::float8)
  from holder, p, l;
$$;

create or replace function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Bogota')::date $$;

-- ---------------------------------------------------------------------------
-- 1. La comisión queda congelada con el pedido
-- ---------------------------------------------------------------------------
begin;
create temp table t on commit drop as
  select pg_temp.place('20000000-0000-4000-8000-000000000001', 'pickup', 'wompi') as id;
-- La Parrilla: 8 % + 5 % en línea sobre 36.000.
select pg_temp.is('comisión al crear', (select pg_temp.amounts(id) from t),
  'comisión 4680, servicio 0, domiciliario 0, total 33000');
update public.stores set commission_pct = 20, online_payment_pct = 10,
  founder_until = '2099-12-31'
where id = '20000000-0000-4000-8000-000000000001';
update public.orders set status = 'cancelled' where id = (select id from t);
select pg_temp.is('cambia la tarifa y luego el pedido: misma comisión',
  (select pg_temp.amounts(id) from t),
  'comisión 4680, servicio 0, domiciliario 0, total 33000');
update public.orders set platform_fee_pct = 0, service_fee = 999
where id = (select id from t);
select pg_temp.is('ni el servidor la reescribe',
  (select pg_temp.amounts(id) from t),
  'comisión 4680, servicio 0, domiciliario 0, total 33000');
update public.orders set merchant_discount = 0 where id = (select id from t);
select pg_temp.is('un cambio del descuento usa el porcentaje congelado',
  (select pg_temp.amounts(id) from t),
  'comisión 5200, servicio 0, domiciliario 0, total 37000');
update public.stores set commission_pct = 6, online_payment_pct = 5,
  founder_until = null where id = '20000000-0000-4000-8000-000000000001';

create temp table s on commit drop as select pg_temp.new_store() as store;
create temp table r on commit drop as
  select pg_temp.place((select store from s), 'pickup', 'wompi') as id;
select pg_temp.deliver((select id from r));
select count(*) from public.generate_payouts(pg_temp.today(), pg_temp.today());
update public.stores set commission_pct = 20 where id = (select store from s);
select pg_temp.is('reembolso de un pedido viejo',
  public.record_refund((select id from r), 'paid', 33000, 'other', 'bank_transfer',
    'prueba', '10000000-0000-4000-8000-000000000001'), 'ok');
select pg_temp.is('el reembolso no lo recalcula', (select pg_temp.amounts(id) from r),
  'comisión 3960, servicio 0, domiciliario 0, total 33000');
select count(*) from public.generate_payouts(pg_temp.today() + 1, pg_temp.today() + 7);
select pg_temp.is('la reversión devuelve lo mismo que se liquidó',
  (select sum(net)::float8::text from public.payouts where store_id = (select store from s)),
  '0');
select * from pg_temp.report();
rollback;
truncate guard_results;

-- ---------------------------------------------------------------------------
-- 2. Con las dos tarifas en 0, los números de siempre
-- ---------------------------------------------------------------------------
begin;
select pg_temp.set_completed(50);
create temp table t on commit drop as
select c.*, pg_temp.new_store() as store, null::uuid as id
from (values
  ('domicilio en línea, domiciliario', 'delivery', 'wompi', true),
  ('domicilio en línea, el comercio entrega', 'delivery', 'wompi', false),
  ('domicilio en efectivo, domiciliario', 'delivery', 'cash', true),
  ('domicilio en efectivo, el comercio entrega', 'delivery', 'cash', false),
  ('para recoger en línea', 'pickup', 'wompi', false),
  ('para recoger en efectivo', 'pickup', 'cash', false),
  ('mesa en efectivo', 'table', 'cash', false)
) c(name, type, method, courier);
update t set id = pg_temp.place(store, type::public.order_type, method::public.payment_method);
select pg_temp.claim(id, '10000000-0000-4000-8000-000000000031') from t where courier;
select pg_temp.deliver(id) from t;
select count(*) from public.generate_payouts(pg_temp.today(), pg_temp.today());
select pg_temp.is('en 0: ' || t.name, pg_temp.amounts(t.id) || ' | ' || pg_temp.split(t.id), w.want)
from t join (values
  ('domicilio en línea, domiciliario', 'comisión 3960, servicio 0, domiciliario 0, total 38000 | comercio 32040, domiciliario 7000, plataforma -1040'),
  ('domicilio en línea, el comercio entrega', 'comisión 3960, servicio 0, domiciliario 0, total 38000 | comercio 39040, domiciliario 0, plataforma -1040'),
  ('domicilio en efectivo, domiciliario', 'comisión 2160, servicio 0, domiciliario 0, total 38000 | comercio 33840, domiciliario 7000, plataforma -2840'),
  ('domicilio en efectivo, el comercio entrega', 'comisión 2160, servicio 0, domiciliario 0, total 38000 | comercio 40840, domiciliario 0, plataforma -2840'),
  ('para recoger en línea', 'comisión 3960, servicio 0, domiciliario 0, total 33000 | comercio 34040, domiciliario 0, plataforma -1040'),
  ('para recoger en efectivo', 'comisión 2160, servicio 0, domiciliario 0, total 33000 | comercio 35840, domiciliario 0, plataforma -2840'),
  ('mesa en efectivo', 'comisión 0, servicio 0, domiciliario 0, total 33000 | comercio 38000, domiciliario 0, plataforma -5000')
) w(name, want) using (name);
select pg_temp.is('en 0: ninguna liquidación cobra tarifas',
  (select sum(service_fees)::float8::text from public.payouts), '0');
select * from pg_temp.report();
rollback;
truncate guard_results;

-- ---------------------------------------------------------------------------
-- 3. Con tarifas de 1.500 y 500: conservación, efectivo y reembolsos
-- ---------------------------------------------------------------------------
begin;
select pg_temp.set_completed(50);
select pg_temp.fees(1500, 500);
create temp table t on commit drop as
select c.*, pg_temp.new_store() as store, null::uuid as id
from (values
  ('domicilio en línea, domiciliario', 'delivery', 'wompi', true),
  ('domicilio en línea, el comercio entrega', 'delivery', 'wompi', false),
  ('domicilio en efectivo, domiciliario', 'delivery', 'cash', true),
  ('domicilio en efectivo, el comercio entrega', 'delivery', 'cash', false),
  ('para recoger en línea', 'pickup', 'wompi', false),
  ('para recoger en efectivo', 'pickup', 'cash', false),
  ('mesa en efectivo', 'table', 'cash', false),
  ('mesa en línea', 'table', 'wompi', false),
  ('empresa, domiciliario', 'delivery', 'corporate', true)
) c(name, type, method, courier);
update t set id = pg_temp.place(store, type::public.order_type, method::public.payment_method);
select pg_temp.claim(id, '10000000-0000-4000-8000-000000000031') from t where courier;

-- 39.500 en mano − (7.000 − 500) suyos: lo que debería al entregar.
select pg_temp.is('efectivo en curso usa el neto',
  public.courier_cash_in_progress('10000000-0000-4000-8000-000000000031')::float8::text,
  '33000');

select pg_temp.deliver(id) from t;
select count(*) from public.generate_payouts(pg_temp.today(), pg_temp.today());
select pg_temp.is(t.name, pg_temp.amounts(t.id) || ' | ' || pg_temp.split(t.id), w.want)
from t join (values
  ('domicilio en línea, domiciliario', 'comisión 3960, servicio 1500, domiciliario 500, total 39500 | comercio 32040, domiciliario 6500, plataforma 960'),
  ('domicilio en línea, el comercio entrega', 'comisión 3960, servicio 1500, domiciliario 0, total 39500 | comercio 39040, domiciliario 0, plataforma 460'),
  ('domicilio en efectivo, domiciliario', 'comisión 2160, servicio 1500, domiciliario 500, total 39500 | comercio 33840, domiciliario 6500, plataforma -840'),
  ('domicilio en efectivo, el comercio entrega', 'comisión 2160, servicio 1500, domiciliario 0, total 39500 | comercio 40840, domiciliario 0, plataforma -1340'),
  ('para recoger en línea', 'comisión 3960, servicio 1500, domiciliario 0, total 34500 | comercio 34040, domiciliario 0, plataforma 460'),
  ('para recoger en efectivo', 'comisión 2160, servicio 1500, domiciliario 0, total 34500 | comercio 35840, domiciliario 0, plataforma -1340'),
  ('mesa en efectivo', 'comisión 0, servicio 0, domiciliario 0, total 33000 | comercio 38000, domiciliario 0, plataforma -5000'),
  ('mesa en línea', 'comisión 1800, servicio 0, domiciliario 0, total 33000 | comercio 36200, domiciliario 0, plataforma -3200'),
  ('empresa, domiciliario', 'comisión 3960, servicio 0, domiciliario 500, total 38000 | comercio 32040, domiciliario 6500, plataforma -540')
) w(name, want) using (name);

-- Lo que le queda a la plataforma es exactamente lo que dicen los pedidos.
select pg_temp.is('conservación en todos los pedidos',
  (select sum(case when o.payment_method <> 'cash' then o.total else 0 end
      - p.net
      - coalesce(l.earnings - l.cash_collected, 0))::float8::text
   from t join public.orders o on o.id = t.id
   join public.payouts p on p.store_id = t.store
   left join public.courier_ledger l on l.order_id = t.id),
  (select sum(platform_fee + service_fee + courier_fee - platform_discount)::float8::text
   from public.orders where id in (select id from t)));

select pg_temp.is('solo debe la tarifa quien recibió el efectivo',
  (select string_agg(t.name, '; ' order by t.name) from t
   join public.payouts p on p.store_id = t.store where p.service_fees = 1500),
  'domicilio en efectivo, el comercio entrega; para recoger en efectivo');

-- El reembolso total devuelve la comisión y la tarifa de servicio.
select pg_temp.is('reembolso: ' || t.name,
  public.record_refund(t.id, o.payment_status, o.total, 'other', 'bank_transfer',
    'prueba', '10000000-0000-4000-8000-000000000001'), 'ok')
from t join public.orders o on o.id = t.id where t.type <> 'table';
select count(*) from public.generate_payouts(pg_temp.today() + 1, pg_temp.today() + 7);
select pg_temp.is('tras el reembolso el comercio queda en cero: ' || t.name,
  (select format('%s / %s', sum(p.net - p.carried_in)::float8, sum(p.service_fees)::float8)
   from public.payouts p where p.store_id = t.store), '0 / 0')
from t where t.type <> 'table';
select pg_temp.is('el domiciliario conserva su ganancia tras el reembolso',
  (select sum(earnings)::float8::text from public.courier_ledger), '19500');

-- Un cambio de la tarifa no toca los pedidos que ya existen.
select pg_temp.fees(3000, 900);
update public.orders set notes = 'x' where id in (select id from t);
select pg_temp.is('subir las tarifas no recalcula pedidos',
  (select format('%s / %s', sum(service_fee)::float8, sum(courier_fee)::float8)
   from public.orders where id in (select id from t)), '9000 / 1500');
select * from pg_temp.report();
rollback;
truncate guard_results;

-- ---------------------------------------------------------------------------
-- 4. La tarifa del domiciliario: entregas 20 y 21, tope, soltar y volver a tomar
-- ---------------------------------------------------------------------------
begin;
select pg_temp.fees(0, 500);
select pg_temp.set_completed(19);
create temp table t on commit drop as
  select 'n20' as k, pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'wompi') as id
  union all select 'n21', pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'wompi')
  union all select 'barato', pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'wompi', 300)
  union all select 'otro', pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'wompi');
create or replace function pg_temp.fee_of(p_key text) returns text
language plpgsql as $$
begin
  return (select o.courier_fee::float8::text
    from public.orders o join t on t.id = o.id where t.k = p_key);
end $$;

select pg_temp.expect('el domiciliario toma su entrega 20', true,
  '10000000-0000-4000-8000-000000000031',
  format('update public.orders set courier_id = %L where id = %L',
    '10000000-0000-4000-8000-000000000031', (select id from t where k = 'n20')));
select pg_temp.is('la entrega 20 no paga', pg_temp.fee_of('n20'), '0');
select pg_temp.deliver((select id from t where k = 'n20'));

select pg_temp.expect('el domiciliario toma su entrega 21', true,
  '10000000-0000-4000-8000-000000000031',
  format('update public.orders set courier_id = %L where id = %L',
    '10000000-0000-4000-8000-000000000031', (select id from t where k = 'n21')));
select pg_temp.is('la entrega 21 paga', pg_temp.fee_of('n21'), '500');

select pg_temp.claim((select id from t where k = 'barato'), '10000000-0000-4000-8000-000000000031');
select pg_temp.is('nunca pasa del valor del domicilio', pg_temp.fee_of('barato'), '300');
select pg_temp.deliver((select id from t where k = 'barato'));
select pg_temp.is('la propina queda completa',
  (select l.earnings::float8::text from public.courier_ledger l join t on t.id = l.order_id where t.k = 'barato'),
  '2000');

select pg_temp.fees(0, 700);
select pg_temp.is('tomado con 500, sigue en 500', pg_temp.fee_of('n21'), '500');
update public.orders set courier_id = null where id = (select id from t where k = 'n21');
select pg_temp.is('suelto no tiene tarifa', pg_temp.fee_of('n21'), '0');
select pg_temp.claim((select id from t where k = 'n21'), '10000000-0000-4000-8000-000000000031');
select pg_temp.is('al volver a tomarlo, la tarifa vigente', pg_temp.fee_of('n21'), '700');
select pg_temp.claim((select id from t where k = 'n21'), '10000000-0000-4000-8000-000000000032');
select pg_temp.is('reasignado a uno con menos de 20: no paga', pg_temp.fee_of('n21'), '0');
select pg_temp.deliver((select id from t where k = 'n21'));
select pg_temp.is('el libro guarda el neto',
  (select l.earnings::float8::text from public.courier_ledger l join t on t.id = l.order_id where t.k = 'n21'),
  '7000');

-- El tope de efectivo: 40.000 − 9.000 + 7.000 = 38.000 en mano, 31.700 ajenos.
select pg_temp.fees(0, 700);
delete from public.courier_ledger;
update public.platform_settings set courier_cash_debt_cap = 31699 where id;
create temp table c on commit drop as
  select pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'cash') as id;
select pg_temp.expect('el tope cuenta la tarifa', false,
  '10000000-0000-4000-8000-000000000031',
  format('update public.orders set courier_id = %L where id = %L',
    '10000000-0000-4000-8000-000000000031', (select id from c)));
update public.platform_settings set courier_cash_debt_cap = 31700 where id;
select pg_temp.expect('justo en el tope lo puede tomar', true,
  '10000000-0000-4000-8000-000000000031',
  format('update public.orders set courier_id = %L where id = %L',
    '10000000-0000-4000-8000-000000000031', (select id from c)));
select * from pg_temp.report();
rollback;
truncate guard_results;

-- ---------------------------------------------------------------------------
-- 5. Quién puede escribir y qué valores se aceptan
-- ---------------------------------------------------------------------------
begin;
select pg_temp.fees(1500, 500);
create temp table t on commit drop as
  select pg_temp.place('20000000-0000-4000-8000-000000000001', 'delivery', 'cash') as id;
select pg_temp.expect(format('%s no escribe %s', u.who, col), false, u.id,
  format('update public.orders set %s = 0 where id = %L', col, (select id from t)))
from (values
  ('cliente', '10000000-0000-4000-8000-000000000021'::uuid),
  ('comercio', '10000000-0000-4000-8000-000000000011'),
  ('domiciliario', '10000000-0000-4000-8000-000000000031'),
  ('admin en el navegador', '10000000-0000-4000-8000-000000000001')
) u(who, id), unnest(array['service_fee', 'courier_fee', 'platform_fee_pct']) col;
select pg_temp.expect('comercio no escribe la configuración', false,
  '10000000-0000-4000-8000-000000000011',
  'update public.platform_settings set service_fee = 0');
select pg_temp.expect('cualquiera lee la configuración', true,
  '10000000-0000-4000-8000-000000000021',
  'select service_fee, courier_fee from public.platform_settings');

do $$
declare
  v record;
  v_ok boolean;
begin
  for v in select * from (values
    ('service_fee', '-1'), ('service_fee', '1500.5'), ('service_fee', '10001'),
    ('courier_fee', '-1'), ('courier_fee', '0.5'), ('courier_fee', '5001')
  ) x(col, val) loop
    begin
      execute format('update public.platform_settings set %I = %s', v.col, v.val);
      v_ok := false;
    exception when check_violation then
      v_ok := true;
    end;
    perform pg_temp.is(format('%s = %s se rechaza', v.col, v.val), v_ok::text, 'true');
  end loop;
end $$;
select * from pg_temp.report();
rollback;
truncate guard_results;
