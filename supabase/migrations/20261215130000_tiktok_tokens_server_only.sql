-- Correção de permissões (2026-12-15): "permission denied for table tiktok_tokens"
--
-- Causa-raiz encontrada em produção (ACL real das tabelas):
--   tiktok_tokens/profiles: postgres=arwdDxtm, anon=arwdDxtm,
--                           authenticated=arwdDxtm, service_role=Dxtm
-- O service_role NÃO tinha SELECT/INSERT/UPDATE/DELETE. BYPASSRLS não concede
-- privilégios de tabela, por isso o upsert das Edge Functions (service_role)
-- falhava com 42501 "permission denied for table tiktok_tokens" no callback.
--
-- Desenho final:
--   * tiktok_tokens: SERVER-ONLY. Só service_role (Edge Functions) lê/escreve.
--     anon/authenticated sem GRANT e sem políticas (RLS deny-by-default).
--     O frontend nunca lê tokens; usa a Edge Function `tiktok-status`.
--   * profiles: authenticated só acede à própria linha (auth.uid() = id);
--     anon sem acesso; service_role com CRUD (usado no callback TikTok).

-- ============================ tiktok_tokens ============================
revoke all on public.tiktok_tokens from anon, authenticated, public;

grant select, insert, update, delete on public.tiktok_tokens to service_role;

alter table public.tiktok_tokens enable row level security;

-- Remove todas as políticas existentes (inclui as permissivas "qual = true"
-- criadas fora das migrações). Sem políticas + sem GRANT = deny-by-default
-- para anon/authenticated. service_role tem BYPASSRLS e não precisa de políticas.
do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'tiktok_tokens'
  loop
    execute format('drop policy %I on public.tiktok_tokens', pol.policyname);
  end loop;
end $$;

-- ============================== profiles ===============================
revoke all on public.profiles from anon, public;

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.profiles to service_role;

alter table public.profiles enable row level security;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy %I on public.profiles', pol.policyname);
  end loop;
end $$;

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

-- Recarrega o cache de schema/permissões do PostgREST
notify pgrst, 'reload schema';
