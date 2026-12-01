-- Pré-requisito: mesa-pedidos-transacionais.sql e a proteção de revisão do caixa.
-- Execute este arquivo inteiro no SQL Editor do Supabase antes de usar a extensão.
begin;

create table if not exists public.whatsapp_order_requests (
    request_id uuid primary key,
    employee_id text not null,
    request jsonb not null,
    order_data jsonb not null,
    created_at timestamptz not null default now()
);
alter table public.whatsapp_order_requests enable row level security;
revoke all on public.whatsapp_order_requests from public, anon, authenticated;

create or replace function public.submit_whatsapp_order(
    p_request_id uuid,
    p_employee_id text,
    p_pin text,
    p_order jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    employee record;
    existing public.whatsapp_order_requests%rowtype;
    state jsonb;
    item jsonb;
    detail jsonb;
    details jsonb;
    items jsonb := '[]'::jsonb;
    result jsonb;
    revision bigint;
    updated_revision bigint;
    order_id bigint;
    created_at_ms bigint;
    quantity numeric;
    price numeric;
    subtotal numeric := 0;
    fee numeric := 0;
    change_for numeric;
    address text := '';
    neighborhood text := '';
    payment text;
    general_note text;
begin
    select id, name into employee from public.usuarios
    where id::text = p_employee_id and active = true
        and role in ('ADMIN', 'GERENTE', 'CAIXA') and pin::text = p_pin;
    if not found then
        raise exception 'Funcionário ou PIN inválido.' using errcode = '28000';
    end if;
    if p_request_id is null or jsonb_typeof(p_order) is distinct from 'object'
        or coalesce(p_order ->> 'tipo', '') not in ('DELIVERY', 'RETIRADA')
        or jsonb_typeof(p_order -> 'cliente') is distinct from 'object'
        or length(trim(coalesce(p_order #>> '{cliente,nome}', ''))) not between 1 and 120
        or length(regexp_replace(coalesce(p_order #>> '{cliente,telefone}', ''), '[^0-9]', '', 'g')) not between 10 and 11
        or jsonb_typeof(p_order -> 'itens') is distinct from 'array'
        or jsonb_typeof(p_order -> 'pagamento') is distinct from 'object' then
        raise exception 'Dados do pedido inválidos.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_order -> 'itens') not between 1 and 100 then
        raise exception 'O pedido deve conter entre 1 e 100 itens.' using errcode = '22023';
    end if;
    if p_order ->> 'tipo' = 'DELIVERY' then
        if jsonb_typeof(p_order -> 'endereco') is distinct from 'object'
            or length(trim(coalesce(p_order #>> '{endereco,rua}', ''))) not between 1 and 150
            or length(trim(coalesce(p_order #>> '{endereco,numero}', ''))) not between 1 and 30
            or length(trim(coalesce(p_order #>> '{endereco,bairro}', ''))) not between 1 and 100
            or jsonb_typeof(p_order #> '{endereco,taxa}') is distinct from 'number'
            or length(coalesce(p_order #>> '{endereco,complemento}', '')) > 150
            or length(coalesce(p_order #>> '{endereco,ponto_referencia}', '')) > 150 then
            raise exception 'Endereço de delivery inválido.' using errcode = '22023';
        end if;
        fee := (p_order #>> '{endereco,taxa}')::numeric;
        if fee not in (6, 7, 8, 9, 10) then
            raise exception 'Taxa de entrega inválida.' using errcode = '22023';
        end if;
        address := trim(p_order #>> '{endereco,rua}') || ', ' || trim(p_order #>> '{endereco,numero}');
        if trim(coalesce(p_order #>> '{endereco,complemento}', '')) <> '' then
            address := address || ' · ' || trim(p_order #>> '{endereco,complemento}');
        end if;
        if trim(coalesce(p_order #>> '{endereco,ponto_referencia}', '')) <> '' then
            address := address || ' · Referência: ' || trim(p_order #>> '{endereco,ponto_referencia}');
        end if;
        neighborhood := trim(p_order #>> '{endereco,bairro}');
    end if;
    payment := case p_order #>> '{pagamento,metodo}'
        when 'DINHEIRO' then 'Dinheiro' when 'PIX' then 'PIX'
        when 'CARTAO' then 'Cartão' else null end;
    if payment is null or length(coalesce(p_order ->> 'observacoes', '')) > 500 then
        raise exception 'Pagamento ou observações inválidos.' using errcode = '22023';
    end if;
    general_note := trim(coalesce(p_order ->> 'observacoes', ''));

    for item in select value from jsonb_array_elements(p_order -> 'itens') loop
        if jsonb_typeof(item) is distinct from 'object'
            or jsonb_typeof(item -> 'nome') is distinct from 'string'
            or length(trim(item ->> 'nome')) not between 1 and 200
            or jsonb_typeof(item -> 'quantidade') is distinct from 'number'
            or jsonb_typeof(item -> 'preco') is distinct from 'number'
            or length(coalesce(item ->> 'descricao', '')) > 500
            or length(coalesce(item ->> 'categoria', '')) > 100 then
            raise exception 'Item inválido.' using errcode = '22023';
        end if;
        quantity := (item ->> 'quantidade')::numeric;
        price := (item ->> 'preco')::numeric;
        if quantity <> trunc(quantity) or quantity not between 1 and 100
            or price <= 0 or price > 100000 or price <> round(price, 2) then
            raise exception 'Quantidade ou preço inválido.' using errcode = '22023';
        end if;
        details := '[]'::jsonb;
        if item ? 'pizza' then
            if jsonb_typeof(item -> 'pizza') is distinct from 'object'
                or jsonb_typeof(item #> '{pizza,sabores}') is distinct from 'array'
                or jsonb_typeof(item #> '{pizza,acrescimos}') is distinct from 'array'
                or jsonb_array_length(item #> '{pizza,sabores}') not between 1 and 4
                or jsonb_array_length(item #> '{pizza,acrescimos}') > 30 then
                raise exception 'Detalhes da pizza inválidos.' using errcode = '22023';
            end if;
            for detail in select value from jsonb_array_elements(item #> '{pizza,sabores}') loop
                if jsonb_typeof(detail) is distinct from 'string'
                    or (detail #>> '{}') !~ '^[sd]:.{1,100}$' then
                    raise exception 'Sabor inválido.' using errcode = '22023';
                end if;
                details := details || jsonb_build_array(substr(detail #>> '{}', 3));
            end loop;
            for detail in select value from jsonb_array_elements(item #> '{pizza,acrescimos}') loop
                if jsonb_typeof(detail) is distinct from 'string'
                    or length(trim(detail #>> '{}')) not between 1 and 100 then
                    raise exception 'Acréscimo inválido.' using errcode = '22023';
                end if;
                details := details || jsonb_build_array('+ ' || (detail #>> '{}'));
            end loop;
        end if;
        subtotal := subtotal + quantity * price;
        items := items || jsonb_build_array(jsonb_build_object(
            'name', trim(item ->> 'nome'), 'category', coalesce(item ->> 'categoria', 'Outros'),
            'qty', quantity, 'price', price, 'det', details,
            'obs', trim(coalesce(item ->> 'descricao', ''))));
    end loop;
    if general_note <> '' then
        items := jsonb_set(items, '{0,obs}', to_jsonb(
            concat_ws(' · ', nullif(items #>> '{0,obs}', ''), 'Pedido: ' || general_note)));
    end if;
    if p_order #> '{pagamento,valor_recebido}' is not null
        and p_order #> '{pagamento,valor_recebido}' <> 'null'::jsonb then
        if payment <> 'Dinheiro' or jsonb_typeof(p_order #> '{pagamento,valor_recebido}') is distinct from 'number' then
            raise exception 'Valor de troco inválido.' using errcode = '22023';
        end if;
        change_for := (p_order #>> '{pagamento,valor_recebido}')::numeric;
        if change_for <= subtotal + fee or change_for > 1000000 or change_for <> round(change_for, 2) then
            raise exception 'O valor para troco deve ser maior que o total.' using errcode = '22023';
        end if;
    end if;
    if subtotal + fee > 1000000 then
        raise exception 'Total do pedido excede o limite.' using errcode = '22023';
    end if;

    select data into state from public.app_state where id = 'gp_state' for update;
    if not found then raise exception 'Estado do caixa não encontrado.' using errcode = 'P0002'; end if;
    select * into existing from public.whatsapp_order_requests where request_id = p_request_id;
    if found then
        if existing.employee_id <> p_employee_id or existing.request <> p_order then
            raise exception 'Identificador de pedido já utilizado.' using errcode = '23505';
        end if;
        return existing.order_data;
    end if;
    if jsonb_typeof(state -> '_revision') is distinct from 'number'
        or jsonb_typeof(state -> 'orders') is distinct from 'array' then
        raise exception 'Proteção de sincronização ou pedidos do caixa indisponíveis.' using errcode = '40001';
    end if;
    revision := (state ->> '_revision')::bigint;
    select greatest(
        coalesce((state ->> 'seq')::bigint, 1),
        coalesce(max((o ->> 'id')::bigint) filter (where o ->> 'id' ~ '^[0-9]{1,15}$'), 0) + 1
    ) into order_id from jsonb_array_elements(state -> 'orders') o;
    if order_id > 9007199254740990 then
        raise exception 'Número de pedido fora do limite permitido.' using errcode = '22023';
    end if;
    created_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
    result := jsonb_build_object(
        'id', order_id, 'type', case when p_order ->> 'tipo' = 'DELIVERY' then 'DELIVERY' else 'BALCAO' end,
        'serviceType', case when p_order ->> 'tipo' = 'RETIRADA' then 'RETIRADA' else '' end,
        'mesa', null, 'cli', trim(p_order #>> '{cliente,nome}'), 'tel', p_order #>> '{cliente,telefone}',
        'end', address, 'bairro', neighborhood, 'items', items, 'taxa', fee, 'svc', 0,
        'svcPct', coalesce((state #>> '{menu,svc}')::numeric, 10), 'sub', subtotal,
        'total', subtotal + fee, 'by', employee.name, 'byId', employee.id,
        'payPref', payment, 'at', created_at_ms, 'status', 'PENDENTE', 'paid', false,
        'printRequested', true, 'onlineOrderPrint', true, 'whatsappRequestId', p_request_id);
    if payment = 'Dinheiro' then
        result := result || jsonb_build_object('needsChange', change_for is not null);
        if change_for is not null then result := result || jsonb_build_object('cashChangeFor', change_for); end if;
    end if;
    state := jsonb_set(state, '{orders}', (state -> 'orders') || jsonb_build_array(result));
    state := jsonb_set(state, '{seq}', to_jsonb(order_id + 1), true);
    update public.app_state set data = state where id = 'gp_state'
    returning (data ->> '_revision')::bigint into updated_revision;
    if updated_revision is distinct from revision + 1 then
        raise exception 'O banco não confirmou a proteção de sincronização.' using errcode = '40001';
    end if;
    insert into public.whatsapp_order_requests (request_id, employee_id, request, order_data)
    values (p_request_id, p_employee_id, p_order, result);
    return result;
end;
$$;

revoke all on function public.submit_whatsapp_order(uuid, text, text, jsonb) from public;
grant execute on function public.submit_whatsapp_order(uuid, text, text, jsonb) to anon, authenticated;
commit;
