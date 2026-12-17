-- ============================================================
-- Audeo X — pacotes de tokens, carteiras e ledger
-- Preparação apenas: nada liga consumo/exportação/publicação ainda.
-- ============================================================

create table if not exists public.token_packages (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  tokens_amount integer not null check (tokens_amount > 0),
  price_cents integer not null check (price_cents >= 0),
  currency text not null default 'EUR',
  is_popular boolean not null default false,
  is_active boolean not null default true,
  stripe_price_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.user_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance_tokens integer not null default 0 check (balance_tokens >= 0),
  free_exports_used integer not null default 0 check (free_exports_used >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.token_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('purchase','export_spend','tiktok_publish_spend','bonus','refund')),
  amount integer not null check (amount <> 0),
  balance_after integer not null,
  reference_id text,
  description text not null,
  created_at timestamptz not null default now()
);

create index if not exists token_transactions_user_created_idx
  on public.token_transactions (user_id, created_at desc);

create index if not exists token_packages_active_idx
  on public.token_packages (is_active) where is_active;

-- Seed de pacotes (placeholders; stripe_price_id ainda null)
insert into public.token_packages
  (slug, name, tokens_amount, price_cents, currency, is_popular, is_active, stripe_price_id)
values
  ('starter-20', 'Pack Inicial', 20, 490, 'EUR', false, true, null),
  ('creator-60', 'Pack Criador', 60, 1190, 'EUR', true, true, null),
  ('pro-150', 'Pack Pro', 150, 2490, 'EUR', false, true, null)
on conflict (slug) do nothing;

-- ============================ RLS / grants ============================

alter table public.token_packages enable row level security;
alter table public.user_wallets enable row level security;
alter table public.token_transactions enable row level security;

revoke all on public.token_packages from anon, authenticated;
grant select on public.token_packages to anon, authenticated;
grant all on public.token_packages to service_role;

revoke all on public.user_wallets from anon, authenticated;
grant select on public.user_wallets to authenticated;
grant all on public.user_wallets to service_role;

revoke all on public.token_transactions from anon, authenticated;
grant select on public.token_transactions to authenticated;
grant all on public.token_transactions to service_role;

drop policy if exists "token_packages_select_active" on public.token_packages;
create policy "token_packages_select_active"
  on public.token_packages
  for select
  to anon, authenticated
  using (is_active = true);

drop policy if exists "user_wallets_select_own" on public.user_wallets;
create policy "user_wallets_select_own"
  on public.user_wallets
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "token_transactions_select_own" on public.token_transactions;
create policy "token_transactions_select_own"
  on public.token_transactions
  for select
  to authenticated
  using (auth.uid() = user_id);

-- ======================= Carteira no signup =======================

create or replace function public.create_user_wallet()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.create_user_wallet() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.create_user_wallet();

-- Backfill para utilizadores existentes
insert into public.user_wallets (user_id)
select id from auth.users
on conflict (user_id) do nothing;

-- ========================= Ledger / RPCs =========================

create or replace function public._apply_token_ledger(
  p_user_id uuid,
  p_delta integer,
  p_type text,
  p_description text,
  p_reference_id text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance integer;
  v_new_balance integer;
begin
  if p_user_id is null then
    raise exception 'user_id é obrigatório';
  end if;

  if p_delta = 0 then
    raise exception 'delta não pode ser zero';
  end if;

  if p_type is null or p_description is null or p_description = '' then
    raise exception 'type e description são obrigatórios';
  end if;

  select balance_tokens
  into v_balance
  from public.user_wallets
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'Carteira não encontrada para o utilizador %', p_user_id;
  end if;

  v_new_balance := v_balance + p_delta;

  if v_new_balance < 0 then
    raise exception 'Saldo insuficiente (% tokens)', v_balance;
  end if;

  insert into public.token_transactions (
    user_id,
    type,
    amount,
    balance_after,
    reference_id,
    description
  ) values (
    p_user_id,
    p_type,
    p_delta,
    v_new_balance,
    p_reference_id,
    p_description
  );

  update public.user_wallets
  set balance_tokens = v_new_balance,
      updated_at = now()
  where user_id = p_user_id;

  return v_new_balance;
end;
$$;

create or replace function public.consume_tokens(
  p_user_id uuid,
  p_amount integer,
  p_type text,
  p_description text,
  p_reference_id text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'p_amount deve ser > 0';
  end if;

  if p_type not in ('export_spend', 'tiktok_publish_spend') then
    raise exception 'tipo de consumo inválido: %', p_type;
  end if;

  return public._apply_token_ledger(
    p_user_id,
    -p_amount,
    p_type,
    p_description,
    p_reference_id
  );
end;
$$;

create or replace function public.credit_tokens(
  p_user_id uuid,
  p_amount integer,
  p_type text,
  p_description text,
  p_reference_id text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'p_amount deve ser > 0';
  end if;

  if p_type not in ('purchase', 'bonus', 'refund') then
    raise exception 'tipo de crédito inválido: %', p_type;
  end if;

  return public._apply_token_ledger(
    p_user_id,
    p_amount,
    p_type,
    p_description,
    p_reference_id
  );
end;
$$;

-- Só service_role (Edge Functions / webhook futuro) executa os RPCs.
revoke all on function public._apply_token_ledger(uuid, integer, text, text, text)
  from public, anon, authenticated;
revoke all on function public.consume_tokens(uuid, integer, text, text, text)
  from public, anon, authenticated;
revoke all on function public.credit_tokens(uuid, integer, text, text, text)
  from public, anon, authenticated;

grant execute on function public._apply_token_ledger(uuid, integer, text, text, text)
  to service_role;
grant execute on function public.consume_tokens(uuid, integer, text, text, text)
  to service_role;
grant execute on function public.credit_tokens(uuid, integer, text, text, text)
  to service_role;

notify pgrst, 'reload schema';