# Audeo X — Landing + Base de Tokens Avulsos (só preparação)

## Objetivo
- Landing page em `/` com identidade glassmorphism branco (pt-PT, responsiva), editor intacto em `/editor` e callback de login em `/auth/callback`.
- Preparar no Supabase o catálogo de pacotes, carteiras e ledger de tokens, com RLS e RPCs atómicas, **sem ligar consumo/exportação/publicação ainda**.

## Escopo
Inclui:
- Landing page + reestruturação de rotas.
- Migração SQL: `token_packages`, `user_wallets`, `token_transactions`, trigger de carteira, backfill, RLS/grants, RPCs `consume_tokens`/`credit_tokens` (service_role only) e helper privado.
- Build/lint, aplicação da migração (remota), verificação SQL e smoke tests de rotas.

Fora de escopo:
- Gateway de pagamento/Stripe, checkout, webhooks.
- Enforcing tokens na exportação/publicação; cota de 3 exportações grátis.
- Alterações na lógica do editor/publicação TikTok (bugs existentes ficam).
- Mudanças de schema novas em `profiles`/`tiktok_tokens`; aplicar/verificar a ACL `20261215130000` é pré-requisito, não escopo novo.

## Baseline (verificado)
- HEAD `dbb84e3`, working tree limpo.
- Rotas atuais: `/` e `/auth/callback` -> `Inicio` (editor); `/termos`, `/privacidade`; `*` -> `/`.
- `html,body,#app { overflow:hidden }` (editor é layout fixo); landing precisa de scroll próprio.
- `Inicio.tsx` faz `replaceState(..., "/")` no callback do TikTok (erro e sucesso; ~linhas 493/547) — mudar para `/editor`.
- Não há enforcement de quota/free exports no frontend; `free_exports_used` fica pronto.
- Decisões confirmadas: preparação apenas; RPCs `service_role` only.

### Pre-flight verificado nesta sessão
- `main` em `dbb84e3` e sincronizado com `origin/main`; working tree limpo (só `.kilo/` untracked).
- `20261215130000_tiktok_tokens_server_only.sql` existe e está commitado; o log da sessão indica aplicado. Confirmar com `npx supabase migration list`/SQL antes de considerar o schema concluído.
- `Inicio.tsx` não lê `tiktok_tokens` diretamente: usa `tiktok-status` (~linha 277). As únicas alterações de callback necessárias para a landing são os dois `replaceState(..., "/")` (~493/547) -> `/editor`.
- `TikTokExport.tsx` já tem botões condicionais (rascunho/direto) por modo, sem duplicação de UI.
- `tiktok-publish` commitado/pushado com init sem `chunk_size`/`total_chunk_count` e upload single PUT. Smoke test com token real ainda pendente; não registar tokens no plano ou commits.

## Decisões fixadas
1. Preparação apenas: nenhuma chamada a `consume_tokens` no export/publish; landing não consome tokens.
2. RPCs: `security definer`, `search_path = ''`, nomes qualificados; `revoke execute` de `PUBLIC, anon, authenticated`; `grant execute` só a `service_role`. Helper `_apply_token_ledger` também não exposto.
3. Carteira: trigger `after insert` em `auth.users` + backfill para utilizadores existentes; idempotente.
4. Botões "Comprar Pack": modal "Pagamentos em breve — os teus dados de pacote já estão preparados"; sem login/redirecionamento.
5. Landing sem bundle do visualizador: `Inicio` carregado via `React.lazy` + `Suspense` para `/editor` e `/auth/callback`.
6. Preços: placeholders no landing e no seed (`490`/`1190`/`2490` cents, EUR; `creator-60` popular; `stripe_price_id` null). Custos de consumo 1/2 tokens como constantes em `src/lib/pricing.ts` (futuramente ler `token_packages`/config quando checkout estiver ligado).
7. `/auth/callback` renderiza o editor e, após login, redireciona para `/editor`; erro também `/editor`.
8. Rota desconhecida -> `/`.
9. Copy pt-PT; sem itálicos/emojis; glassmorphism branco com sombras escuras; max-width 1200px; padding lateral 24px; secções 80–110px; navbar 72px; hero 82vh; grid 55/45 no desktop e stack em <960px.
10. Landing usa constantes de pacotes (espelhando o seed) no v1; futuramente ler `token_packages` quando checkout existir.

## Migração SQL
Arquivo: `supabase/migrations/20261217000000_token_packages_wallets.sql` (aditiva; não mexe em tabelas existentes).

Esqueleto essencial:
```sql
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
```

Seed:
```sql
insert into public.token_packages
  (slug, name, tokens_amount, price_cents, currency, is_popular, is_active, stripe_price_id)
values
  ('starter-20','Pack Inicial',20,490,'EUR',false,true,null),
  ('creator-60','Pack Criador',60,1190,'EUR',true,true,null),
  ('pro-150','Pack Pro',150,2490,'EUR',false,true,null)
on conflict (slug) do nothing;
```

RLS/grants:
- `enable row level security` nas 3 tabelas.
- `token_packages`: `revoke all` de `anon, authenticated`; `grant select` a `anon, authenticated`; `grant all` a `service_role`; política select `using (is_active = true)` para `anon, authenticated`.
- `user_wallets`: `revoke all` de `anon, authenticated`; `grant select` a `authenticated`; `grant all` a `service_role`; política select `auth.uid() = user_id` para `authenticated`. Sem policies de insert/update/delete para clientes.
- `token_transactions`: idem; select próprio para `authenticated`; `service_role` all.
- Não usar `force row level security`; o trigger/RPC é `security definer` owned by `postgres` (owner bypass).

Trigger/backfill:
```sql
create or replace function public.create_user_wallet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.user_wallets (user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end; $$;

revoke all on function public.create_user_wallet() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_user_wallet();

insert into public.user_wallets (user_id)
select id from auth.users
on conflict (user_id) do nothing;
```

Helper/RPC:
- `public._apply_token_ledger(p_user_id uuid, p_delta integer, p_type text, p_description text, p_reference_id text) returns integer` — `security definer`, `search_path = ''`: `SELECT balance_tokens ... FOR UPDATE`; se não existir, raise; `new_balance = balance + delta`; se `< 0`, raise `Saldo insuficiente`; insere linha em `token_transactions` com `balance_after`; atualiza `user_wallets`; retorna `new_balance`. Tudo numa transação (função RPC), então cliques/duplo-clique serializam por linha e não geram saldo negativo.
- `public.consume_tokens(p_user_id uuid, p_amount integer, p_type text, p_description text, p_reference_id text) returns integer` — exige `p_amount > 0` e `p_type in ('export_spend','tiktok_publish_spend')`); chama helper com `-p_amount`; retorna novo saldo.
- `public.credit_tokens(p_user_id uuid, p_amount integer, p_type text, p_description text, p_reference_id text) returns integer` — exige `p_amount > 0` e `p_type in ('purchase','bonus','refund')`); chama helper com `+p_amount`; retorna novo saldo.
- Revogar execute de `PUBLIC, anon, authenticated` nas 3 funções; grant execute só `service_role` (incluindo `_apply_token_ledger`).

## Landing Page (implementação)
Arquivos novos:
- `src/screens/Landing/Landing.tsx`
- `src/screens/Landing/landing.css`
- `src/lib/pricing.ts` (constantes: 3 pacotes + custos 1/2 tokens)

Rotas/entry (`src/screens/Inicio/index.tsx`):
- `/` -> `Landing`
- `/editor` -> `Inicio` via `React.lazy` + `Suspense` (fallback mínimo)
- `/auth/callback` -> `Inicio` via lazy + `Suspense`
- `/termos`, `/privacidade` mantidos
- `*` -> `Navigate to="/"`

`Inicio.tsx`: trocar os dois `replaceState(..., "/")` por `"/editor"` (erro e sucesso do callback). Não alterar o resto do editor.

Seções da landing:
1. **Navbar fixa 72px** (glass branco, sombra `0 12px 32px rgba(15,23,42,0.14)`): logo Àudeo X; links `Como funciona`, `Recursos`, `Preços`, `FAQ`; `Entrar` e `Abrir Editor` -> `/editor`. Links centrais ocultos <900px.
2. **Hero (min-height 82vh, grid 55/45 >=960px, stack <960):**
   - Esquerda: tag `Visualizador de Áudio Reativo`; headline `Transforma qualquer música em vídeos prontos para o TikTok.`; subheadline sobre carregar áudio, efeito reativo, exportação rápida e envio para TikTok, sem assinatura, tokens avulsos.
   - Botões: `Começar Grátis` -> `/editor` (com badge "3 exportações grátis") e `Ver Pacotes de Tokens` -> `#precos` (scroll suave).
   - Direita: mockup glass 9:16 com barras reativas animadas em CSS/SVG (sem imagem), sombra escura; `prefers-reduced-motion` desativa animação.
3. **Como Funciona (#como-funciona):** 3 passos horizontais no desktop, stack no mobile: Carrega a Música; Ajusta o Efeito; Exporta e Publica.
4. **Recursos (#recursos):** 4 itens (reatividade em tempo real, exportação rápida, publicação/transferência direta para TikTok, sem mensalidade com tokens avulsos); grelha 2x2 no desktop, 1 coluna no mobile; sem cartões dentro de cartões.
5. **Preços (#precos):** intro "Sem mensalidades. Compra tokens avulsos uma vez e usa quando quiseres."; legenda compacta: Exportação de Vídeo = 1 token; Exportação + Envio Direto TikTok = 2 tokens; 3 cards iguais (altura igual, botão alinhado na base): Pack Inicial 20 tokens €4,90; Pack Criador 60 tokens €11,90 + badge "Mais Popular"; Pack Pro 150 tokens €24,90. Botão `Comprar Pack` abre modal limpo "Pagamentos em breve — os teus dados de pacote já estão preparados" (com nome do pacote), fechável (Esc/overlay/x), sem lógica de pagamento.
6. **FAQ (#faq):** acordeão glass, 4 perguntas (tokens expiram? não; assinatura mensal? não; testar antes? sim, 3 exportações iniciais; ligação com TikTok?), um aberto por defeito, `aria-expanded`/`aria-controls`.
7. **Footer:** marca Audeo X, links Termos/Privacidade, botão `Abrir Editor` -> `/editor`.

Requisitos visuais/TC:
- Fundo `#F4F6F9`->`#FFFFFF`; cartões `rgba(255,255,255,0.72–0.85)`, `backdrop-filter: blur(18px)`, borda `1px solid rgba(255,255,255,0.9)`, sombra `0 12px 32px rgba(15,23,42,0.14)`.
- Primário `#0F172A` com texto branco; secundário glass; foco visível; sem itálicos/emojis; ícones SVG minimalistas.
- Landing root: `.lp-root { height:100dvh; overflow-y:auto; scroll-behavior:smooth }` (contorna o `overflow:hidden` global); `scroll-margin-top` nos anchors (~88px); respeitar `prefers-reduced-motion`.
- Sem carregar o chunk do visualizador na landing (lazy do editor); validar no Network.
- Copy da missão em pt-PT; preços como placeholders.

## Ordem de implementação
1. Criar migração SQL e aplicar: `npx supabase db push --remote --yes` (Docker não está local; push remoto funciona). Confirmar que a migração não conflita com estado atual.
2. Criar `src/lib/pricing.ts`, `Landing.tsx`, `landing.css`.
3. Refatorar `Inicio/index.tsx` (rotas + lazy + Suspense) e ajustar os 2 redirects do `Inicio.tsx` para `/editor`.
   - `React.lazy` exige default export: `lazy(() => import("./Inicio").then((m) => ({ default: m.Inicio })))` (o componente atual exporta `Inicio` nomeado).
4. `npm run build` e `npm run lint` (tsc noEmit); corrigir erros.
5. Verificação SQL e smoke tests (abaixo).
6. Resumo final: rotas/secções, tabelas/RLS/RPC, onde ligar checkout futuro (`stripe_price_id` + webhook -> `credit_tokens`; uso server-side -> `consume_tokens`).

## Validação
- `npm run build` sem erros; `npm run lint` (ou `npx tsc -p tsconfig.app.json --noEmit`) sem erros.
- `npx supabase db push --remote --yes` aplica `20261217000000_token_packages_wallets.sql`.
- Verificações SQL (read-only):
  - `select slug, tokens_amount, price_cents, is_popular, is_active from public.token_packages order by tokens_amount;` -> 3 linhas com os valores esperados.
  - `select tablename, rowsecurity from pg_tables where schemaname='public' and tablename in ('token_packages','user_wallets','token_transactions');` -> all true.
  - Políticas: `token_packages` select active; `user_wallets`/`token_transactions` select own; sem insert/update/delete para `anon/authenticated`.
  - Privilégios: `has_table_privilege('anon','public.token_packages','INSERT')` false; `has_table_privilege('authenticated','public.user_wallets','UPDATE')` false; `has_function_privilege('authenticated','public.consume_tokens(uuid,integer,text,text,text)','EXECUTE')` false; `has_function_privilege('service_role','public.consume_tokens(uuid,integer,text,text,text)','EXECUTE')` true.
  - Trigger `on_auth_user_created` em `auth.users`; carteiras de utilizadores existentes (backfill).
- Teste RPC opcional e seguro: usar utilizador de teste/staging (nunca utilizadores reais de produção); `credit_tokens` + `consume_tokens` com valores pequenos; confirmar saldo e linhas em `token_transactions`; repor/limpar. Sem ambiente de staging, validar definições/grants e deixar runtime test para a fase de checkout.
- Browser: `/` landing; `/editor` editor; `/auth/callback` login TikTok e retorno a `/editor`; `/termos`, `/privacidade`; rota desconhecida -> `/`; hard refresh; mobile (~390px) e desktop (~1440px); âncoras `#como-funciona`, `#recursos`, `#precos`, `#faq`; modal de compra; acordeão; sem erros de console; landing não carrega chunk do editor/visualizador; regressões no editor (login, exportação/publicação não devem piorar).

## Riscos/edge cases
- `overflow:hidden` global: garantir `.lp-root` como scroller e editor intacto; testar navegação landing -> editor.
- Lazy `Inicio`: `/auth/callback` deve rodar o callback mesmo lazy; fallback visível; sem tela branca.
- Mudança do callback para `/editor`: testar login real/callback; se OAuth voltar para `/auth/callback`, confirmar redirect final.
- Migração aditiva: backfill e trigger idempotentes; seed `on conflict do nothing`; sem `force RLS` para o owner/security definer.
- RPCs só `service_role`: nenhum cliente deve chamar; revogar execute de `PUBLIC/anon/authenticated`; helper privado também.
- `consume_tokens` concorrente: `FOR UPDATE` serializa; saldo insuficiente levanta e rollback; sem saldo negativo.
- `credit_tokens` só valores positivos; reembolso como crédito positivo com tipo `refund` (ajustar se outro fluxo for necessário).
- Promessa de 3 exportações grátis está no copy, mas não há enforcement agora (fora de escopo); `free_exports_used` fica pronto. Se quiser evitar promessa não implementada, ajustar copy na fase seguinte.
- Preços são placeholders; `stripe_price_id` null; landing usa constantes no v1 (risco de drift com o seed — alinhar quando checkout ligar).
- Supabase sem env/mock: landing deve funcionar sem consultas; se futuramente ler DB, ter fallback.
- `tiktok-publish`: smoke test com um token TikTok real e autorizado (nunca guardar o token no plano/commit). Confirmar que o `400 The total chunk count is invalid` desaparece e que o upload/publicagem avança; se persistir, inspecionar o payload init, `upload_url` e o portal do TikTok (client key/redirect URI).
- ACL `tiktok_tokens`: verificar `has_table_privilege` de `service_role` e ausência de grants/policies para `anon/authenticated`; se `20261215130000` não estiver aplicada, aplicar antes do restante.

## Critérios de aceitação
- `/` = landing; `/editor` = editor; `/auth/callback` = login e retorno a `/editor`; `/termos`/`/privacidade` intactos; desconhecida -> `/`.
- Build/lint passam; migração aplicada; 3 pacotes no seed; RLS/grants como especificado; RPCs service_role only; carteiras backfilladas; trigger ativo.
- ACL `tiktok_tokens` verificada (service_role CRUD; anon/authenticated sem acesso); smoke test TikTok registado com resultado (se possível).
- Landing responsiva, glassmorphism consistente, modal/acordeão funcionais, acessível e sem emojis/itálicos; sem regressões no editor.
