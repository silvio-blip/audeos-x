-- Habilita Row Level Security na tabela profiles
alter table public.profiles enable row level security;

-- Remove políticas existentes (idempotência)
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "profiles_delete_own" on public.profiles;

-- SELECT: usuário autenticado pode ler apenas o próprio perfil
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

-- INSERT: usuário autenticado pode inserir apenas o próprio perfil
create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

-- UPDATE: usuário autenticado pode atualizar apenas o próprio perfil
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- DELETE: usuário autenticado pode remover apenas o próprio perfil
create policy "profiles_delete_own"
  on public.profiles
  for delete
  to authenticated
  using (auth.uid() = id);
