-- Correção completa de acesso para as tabelas profiles e tiktok_tokens.
-- Garante: RLS habilitado + permissões de tabela para authenticated + políticas por dono
-- + recarrega o cache de schema do PostgREST (sem isto o 403 pode persistir).

-- ============ profiles ============
alter table public.profiles enable row level security;

grant select, insert, update, delete on public.profiles to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "profiles_delete_own" on public.profiles;

create policy "profiles_select_own"
  on public.profiles for select to authenticated
  using (auth.uid() = id);

create policy "profiles_insert_own"
  on public.profiles for insert to authenticated
  with check (auth.uid() = id);

create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "profiles_delete_own"
  on public.profiles for delete to authenticated
  using (auth.uid() = id);

-- ============ tiktok_tokens ============
alter table public.tiktok_tokens enable row level security;

grant select, insert, update, delete on public.tiktok_tokens to authenticated;

drop policy if exists "tiktok_tokens_select_own" on public.tiktok_tokens;
drop policy if exists "tiktok_tokens_insert_own" on public.tiktok_tokens;
drop policy if exists "tiktok_tokens_update_own" on public.tiktok_tokens;

create policy "tiktok_tokens_select_own"
  on public.tiktok_tokens for select to authenticated
  using (auth.uid() = user_id);

create policy "tiktok_tokens_insert_own"
  on public.tiktok_tokens for insert to authenticated
  with check (auth.uid() = user_id);

create policy "tiktok_tokens_update_own"
  on public.tiktok_tokens for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Recarrega o cache de schema/permissões do PostgREST
notify pgrst, 'reload schema';
