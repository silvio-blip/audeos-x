-- Permite ao usuário autenticado ler apenas os próprios tokens do TikTok
-- (necessário para o frontend verificar se a conexão está ativa).
alter table public.tiktok_tokens enable row level security;

drop policy if exists "tiktok_tokens_select_own" on public.tiktok_tokens;
drop policy if exists "tiktok_tokens_insert_own" on public.tiktok_tokens;
drop policy if exists "tiktok_tokens_update_own" on public.tiktok_tokens;

create policy "tiktok_tokens_select_own"
  on public.tiktok_tokens
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "tiktok_tokens_insert_own"
  on public.tiktok_tokens
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "tiktok_tokens_update_own"
  on public.tiktok_tokens
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
