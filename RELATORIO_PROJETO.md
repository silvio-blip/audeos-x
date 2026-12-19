# Audeo X — Relatório Completo do Projeto

> Relatório gerado em: 19/12/2026  
> Projeto: Àudeos X (ref: `amzzyizrzweprjunxcji`)  
> Repositório: `https://github.com/silvio-blip/audeos-x.git`  
> Branch: `main`

---

## 1. Visão Geral

O **Audeo X** é um visualizador de áudio reativo que permite ao usuário carregar um arquivo de áudio, gerar um vídeo com efeitos visuais sincronizados com a frequência do som, exportar o vídeo em MP4 e publicá-lo diretamente no TikTok. O projeto roda no navegador (Vite + React + Three.js) e utiliza o Supabase como backend (Auth, banco de dados, Edge Functions).

---

## 2. Stack Tecnológica

| Camada | Tecnologia | Versão |
|--------|-----------|--------|
| Frontend | React | 18.2.0 |
| Roteamento | React Router DOM | 6.30.0 |
| Build tool | Vite | 7.3.1 |
| Gráficos 3D | Three.js | 0.187.0 |
| Animações | GSAP | 3.15.1 |
| CSS | Tailwind CSS | 3.4.16 |
| Tipagem | TypeScript | 5.9.3 |
| Backend / BaaS | Supabase | projeto `amzzyizrzweprjunxcji` |
| Edge Functions | Deno (Supabase Edge) | — |
| Função serverless (Vercel) | `@vercel/node` | 42.0.0 |
| Gerenciador de pacotes | npm / bun | — |

---

## 3. Estrutura de Pastas

```
visual de tudo !/                    # raiz do projeto
├── src/                             # código fonte do frontend
│   ├── screens/
│   │   ├── Inicio/                  # editor principal (visualizador + exportação)
│   │   └── (Landing — planejada, não implementada)
│   ├── components/
│   │   ├── TikTokExport.tsx         # componente de publicação no TikTok
│   │   ├── Sidebar/                 # seções da barra lateral
│   │   │   ├── AuthBar.tsx          # autenticação TikTok
│   │   │   ├── ExportSection.tsx    # seção de exportação/publicação
│   │   │   ├── FilesSection.tsx     # upload de áudio/imagem
│   │   │   ├── TransportSection.tsx # controles de reprodução
│   │   │   ├── VisualSection.tsx    # controles visuais
│   │   │   ├── FrequencySection.tsx # controles de frequência
│   │   │   └── ProfileSection.tsx   # perfil do usuário
│   │   └── ui/
│   ├── hooks/
│   │   ├── useVisualizer.ts         # lógica do visualizador Three.js
│   │   ├── useProfiles.ts           # perfil do usuário
│   │   └── ...
│   ├── lib/
│   │   ├── supabase.ts              # cliente Supabase
│   │   ├── settingsStorage.ts       # persistência local (localStorage)
│   │   └── pricing.ts               # (planejado) constantes de tokens
│   └── ...
├── supabase/                        # configuração do Supabase
│   ├── functions/                   # Edge Functions
│   │   ├── tiktok-auth/             # OAuth login + callback TikTok
│   │   ├── tiktok-callback/         # redireciona para tiktok-auth
│   │   ├── tiktok-status/           # verifica conexão TikTok
│   │   └── tiktok-publish/          # publicação de vídeo no TikTok
│   ├── migrations/                  # migrações SQL
│   │   ├── 20261214000000_profiles_rls.sql
│   │   ├── 20261214000001_tiktok_tokens_rls.sql
│   │   ├── 20261214000002_fix_profiles_tokens_access.sql
│   │   ├── 20261215130000_tiktok_tokens_server_only.sql
│   │   └── 20261217000000_token_packages_wallets.sql
│   └── .temp/                       # arquivos temporários da CLI
├── api/                             # funções serverless (Vercel)
│   └── tiktok-audio.ts              # proxy para extrair áudio do TikTok via TikWM
├── dist/                            # build de produção
├── public/                          # arquivos estáticos
├── static/                          # arquivos estáticos adicionais
├── .env                             # variáveis de ambiente
├── vercel.json                      # config de rotas da Vercel
├── vite.config.ts                   # config do Vite
├── tailwind.config.js               # config do Tailwind
├── package.json                     # dependências
└── tsconfig.json                    # config do TypeScript
```

---

## 4. Variáveis de Ambiente (`.env`)

```env
VITE_SUPABASE_URL=https://amzzyizrzweprjunxcji.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
VITE_TIKTOK_CLIENT_KEY=awv7oiquulmm5qls
VITE_TIKTOK_AUDIO_API_URL=/api/tiktok-audio
```

**Observação:** `VITE_TIKTOK_CLIENT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_URL` são configurados nas Edge Functions do Supabase (secrets), não no `.env` do frontend.

---

## 5. Banco de Dados (Supabase)

### Tabelas existentes

| Tabela | Descrição | Acesso |
|--------|-----------|--------|
| `profiles` | Perfis de usuários (incluindo `tiktok_id`, `display_name`, `avatar_url`, `provider`) | `authenticated`: só a própria linha; `service_role`: CRUD total |
| `tiktok_tokens` | Tokens de acesso do TikTok por usuário | SERVER-ONLY: apenas `service_role` (Edge Functions) |
| `token_packages` | Pacotes de tokens à venda (starter-20, creator-60, pro-150) | `anon/authenticated`: SELECT apenas pacotes ativos; `service_role`: total |
| `user_wallets` | Carteira de tokens por usuário (`balance_tokens`, `free_exports_used`) | `authenticated`: SELECT própria linha; `service_role`: total |
| `token_transactions` | Ledger de transações de tokens | `authenticated`: SELECT própria linha; `service_role`: total |

### Migrações aplicadas

1. `20261214000000_profiles_rls.sql` — RLS na tabela `profiles`
2. `20261214000001_tiktok_tokens_rls.sql` — RLS inicial em `tiktok_tokens`
3. `20261214000002_fix_profiles_tokens_access.sql` — correção de ACL
4. `20261215130000_tiktok_tokens_server_only.sql` — `tiktok_tokens` server-only (service_role apenas)
5. `20261217000000_token_packages_wallets.sql` — pacotes, carteiras, ledger, trigger de carteira, RPCs `consume_tokens`/`credit_tokens`

### RPCs (apenas `service_role`)

| Função | Descrição |
|--------|-----------|
| `_apply_token_ledger` | Helper interno: aplica delta no saldo, grava transação, atualiza carteira |
| `consume_tokens` | Consome tokens (exportação ou publicação TikTok) |
| `credit_tokens` | Credita tokens (compra, bônus, reembolso) |

### Trigger

- `on_auth_user_created` — após inserir usuário em `auth.users`, cria carteira automaticamente (idempotente)
- Backfill já executado para usuários existentes

---

## 6. Edge Functions (Supabase)

Todas deployadas no projeto `amzzyizrzweprjunxcji` (produção).

### 6.1 tiktok-auth (versão 22)

**Caminho:** `supabase/functions/tiktok-auth/index.ts`  
**URL:** `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth`

Fluxo OAuth v2 do TikTok. Detecta automaticamente login vs callback pela presença do parâmetro `code`.

**Funcionalidades:**
- Redireciona o usuário para autorização no TikTok (`user.info.basic, video.upload, video.publish`)
- Recebe o código de autorização e troca por `access_token` + `refresh_token`
- Busca dados do usuário na API do TikTok (`/v2/user/info/`)
- Cria ou atualiza usuário no Supabase Auth (email sintético se o TikTok não retornar email)
- Salva tokens na tabela `tiktok_tokens` (server-only)
- Gera link mágico do Supabase (`magiclink`) e verifica via `verifyOtp` para obter sessão real
- Redireciona de volta ao frontend com `access_token`, `refresh_token`, `user_id`, etc.
- Serve arquivos de verificação do TikTok Developer Portal (`.txt`)

**Variáveis de ambiente necessárias (secrets do Supabase):**
- `TIKTOK_CLIENT_KEY` = `awv7oiquulmm5qls`
- `TIKTOK_CLIENT_SECRET` (configurar no dashboard)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_ANON_KEY`

**Callback URI registrada no TikTok:**
`https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth`

### 6.2 tiktok-callback (versão 7)

**Caminho:** `supabase/functions/tiktok-callback/index.ts`  
**URL:** `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-callback`

Função legada de compatibilidade. Apenas redireciona para `tiktok-auth` preservando `code`/`state`/erro.

### 6.3 tiktok-status (versão 2)

**Caminho:** `supabase/functions/tiktok-status/index.ts`  
**URL:** `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-status`

Verifica se o usuário tem token TikTok válido armazenado. Retorna `{ connected, expires_at }`. Nunca expõe tokens ao cliente.

**Autenticação:** Requer JWT válido do Supabase no header `Authorization`.

### 6.4 tiktok-publish (versão 22)

**Caminho:** `supabase/functions/tiktok-publish/index.ts`  
**URL:** `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish`

Publica vídeo no TikTok via Content Posting API v2.

**Modos de operação:**
1. `action: "init"` — inicia publicação, obtém `publish_id` e `upload_url`, retorna plano de chunks
2. `action: "upload"` (stream binário) — envia chunk de vídeo diretamente para o `upload_url` do TikTok
3. `action: "status"` — consulta estado da publicação no TikTok

**Modos de publicação:**
- `draft` — envia como rascunho para a Caixa de Entrada (Inbox) do TikTok
- `direct` — publica diretamente no perfil (requer auditoria do app pelo TikTok)

**Recursos:**
- Refresh automático de token expirado
- Chunked upload (5 MB chunks, até 500 MB de vídeo)
- Fallback para modo privado (`SELF_ONLY`) se direct post não permitido
- Validação de URL do TikTok para upload
- CORS configurado

---

## 7. Função Serverless (Vercel) — `api/tiktok-audio.ts`

**URL:** `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-audio` (via proxy do frontend)  
**Caminho local:** `api/tiktok-audio.ts`

Proxy que extrai a URL direta do áudio de um vídeo do TikTok usando a API pública do TikWM (`https://www.tikwm.com/api/`). Recebe a URL do TikTok, consulta o TikWM, faz fetch do áudio e devolve o stream com CORS.

---

## 8. Rotas da Aplicação

| Rota | Comportamento |
|------|---------------|
| `/` | Editor principal (`Inicio`) |
| `/auth/callback` | Callback de login TikTok — redireciona para `/editor` após login |
| `/termos` | Página de termos |
| `/privacidade` | Página de privacidade |
| `*` (qualquer outra) | Redireciona para `/` |

**Nota:** Uma landing page separada foi planejada no plano `.kilo/plans/1797068573302-audeo-x-landing-tokens-plan.md` mas ainda não foi implementada.

---

## 9. Fluxo de Publicação no TikTok

1. Usuário faz login com TikTok via `tiktok-auth`
2. Tokens são salvos em `tiktok_tokens` (server-only)
3. Usuário seleciona modo: "Rascunho (Inbox)" ou "Publicar Diretamente"
4. Frontend chama `tiktok-publish` com `action: "init"` → obtém `publish_id` e `upload_url`
5. Frontend envia chunks do vídeo via `action: "upload"` (stream binário)
6. Frontend consulta status via `action: "status"` até concluir (`PUBLISH_COMPLETE`, `SEND_TO_USER_INBOX` ou `FAILED`)

---

## 10. Estado do Deploy

### Edge Functions (Supabase)

| Função | Versão | Estado |
|--------|--------|--------|
| tiktok-auth | 22 | ATIVA |
| tiktok-callback | 7 | ATIVA |
| tiktok-status | 2 | ATIVA |
| tiktok-publish | 22 | ATIVA |

### Git

- Último commit: `956fc4d` — "deploy: TikTok Edge Functions no Supabase e prepara landing/tokens"
- Branch: `main`
- Repositório remoto: `https://github.com/silvio-blip/audeos-x.git`
- Push realizado com sucesso

---

## 11. Problemas Conhecidos e Soluções

### Erro 400 ao publicar vídeo diretamente

**Causa provável:** O app do TikTok ainda não passou na auditoria (Direct Post review). Em modo sandbox, apenas publicação como rascunho (Inbox) ou modo privado (`SELF_ONLY`) é permitida.

**Solução:**
- Use o botão **"Enviar como Rascunho (Inbox)"** em vez de "Publicar Diretamente"
- Ou altere a conta TikTok para **Privada** (só você vê) para permitir direct post
- Ou aguarde a aprovação do app no TikTok Developer Portal

**Outras causas possíveis:**
- Token do TikTok expirado → fazer login novamente
- Vídeo não atende aos requisitos do TikTok (formato, duração, resolução)

**Onde verificar logs:** https://supabase.com/dashboard/project/amzzyizrzweprjunxcji/functions

---

## 12. Próximos Passos Recomendados

1. **Configurar secrets no Supabase:** `TIKTOK_CLIENT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_URL` nas Edge Functions
2. **Implementar Landing Page:** conforme planejado em `.kilo/plans/1797068573302-audeo-x-landing-tokens-plan.md`
3. **Ligar checkout/Stripe:** para venda de pacotes de tokens (`stripe_price_id` ainda está null)
4. **Enforcing de tokens:** conectar `consume_tokens` nas rotas de exportação e publicação
5. **Smoke test com token real:** validar fluxo completo de publicação no TikTok

---

## 13. Arquivos Chave

| Arquivo | Descrição |
|---------|-----------|
| `src/screens/Inicio/Inicio.tsx` | Editor principal (1.643 linhas) — visualizador, exportação, publicação TikTok |
| `src/components/TikTokExport.tsx` | Componente de UI para publicação no TikTok |
| `supabase/functions/tiktok-auth/index.ts` | Edge Function OAuth TikTok (407 linhas) |
| `supabase/functions/tiktok-publish/index.ts` | Edge Function publicação TikTok (641 linhas) |
| `supabase/functions/tiktok-status/index.ts` | Edge Function status conexão TikTok (78 linhas) |
| `supabase/functions/tiktok-callback/index.ts` | Edge Function callback legacy (24 linhas) |
| `api/tiktok-audio.ts` | Proxy extração áudio TikTok (Vercel) |
| `supabase/migrations/20261217000000_token_packages_wallets.sql` | Pacotes, carteiras, ledger, RPCs |
| `supabase/migrations/20261215130000_tiktok_tokens_server_only.sql` | ACL server-only `tiktok_tokens` |
| `.env` | Variáveis de ambiente do frontend |
| `vercel.json` | Config de rotas da Vercel |

---

*Relatório gerado automaticamente com base na análise do repositório local.*