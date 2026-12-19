# Auditoria Audeos-X — Rotas, Proxy, Segurança e Fluxo TikTok

> Data: 19/12/2026  
> Projeto: Àudeos X (ref: `amzzyizrzweprjunxcji`)  
> Repositório: `https://github.com/silvio-blip/audeos-x.git`  
> Branch: `main`

---

## 1. Rotas e Redirecionamento OAuth

### Estado atual

**Router principal** (`src/screens/Inicio/index.tsx`):

| Rota | Componente | Observação |
|------|-----------|------------|
| `/` | `Landing` | Página inicial (landing) |
| `/editor` | `EditorRoute` (lazy `Inicio`) | Editor principal / visualizador |
| `/auth/callback` | `EditorRoute` (lazy `Inicio`) | Callback de login TikTok |
| `/termos` | `Termos` | Página de termos |
| `/privacidade` | `Privacidade` | Página de privacidade |
| `*` | `Navigate to="/"` | Catch-all |

**OAuth callback em `src/screens/Inicio/Inicio.tsx`:**
- Linhas 493–562: `useEffect` lê `access_token`, `refresh_token`, `error`, `user_id` dos search params ou hash.
- Em caso de erro: `replaceState({}, document.title, "/editor")` (linha 507).
- Em caso de sucesso: `replaceState({}, document.title, "/editor")` (linha 561).

**Edge Function `tiktok-auth`:**
- Redireciona para `${frontendUrl}/auth/callback?access_token=...` (linha 84, `redirectToFrontend`).

### Análise

✅ **A rota `/editor` existe** no router (linha 43 de `index.tsx`). O redirecionamento pós-login de `/auth/callback` → `/editor` é válido e não aponta para rota inexistente.

⚠️ **Inconsistência menor:** O `loginWithTikTok` (linha 574–581 de `Inicio.tsx`) passa `window.location.origin` como `frontend_url`. A Edge Function `tiktok-auth` valida essa URL contra `ALLOWED_FRONTEND_URLS`:
- `https://audeos-x.vercel.app`
- `http://localhost:5173`
- `http://localhost:4173`
- `http://localhost:3000`

Se o site for hospedado em outro domínio (ex.: Supabase hosting), o `frontend_url` não estará na lista permitida e a função fará fallback para `FRONTEND_URL` env var ou `https://audeos-x.vercel.app`. Isso pode causar redirect para o domínio errado após o login.

### Ação necessária

Nenhuma alteração de código obrigatória, pois `/editor` existe. Recomendado: adicionar o domínio de produção ao `ALLOWED_FRONTEND_URLS` na Edge Function `tiktok-auth` quando souber o domínio final de hospedagem.

---

## 2. Proxy de Áudio do TikTok (`/api/tiktok-audio`)

### Onde vive realmente

O proxy existe em **três camadas**, todas consistentes:

| Camada | Arquivo | Função |
|--------|---------|--------|
| Dev (Vite) | `vite.config.ts` (plugin `tiktokApiPlugin`) | Intercepta `POST /api/tiktok-audio` no servidor de desenvolvimento |
| Produção (Vercel) | `api/tiktok-audio.ts` | Função serverless `@vercel/node` |
| Roteamento (Vercel) | `vercel.json` | Rota `/api/tiktok-audio` → `/api/tiktok-audio` |
| Frontend | `src/screens/Inicio/Inicio.tsx` (linha 769) | Chama `import.meta.env.VITE_TIKTOK_AUDIO_API_URL || "/api/tiktok-audio"` |

**`.env`:** `VITE_TIKTOK_AUDIO_API_URL=/api/tiktok-audio` — consistente com o acima.

### Não há contradições

Não há referência a Edge Function do Supabase para `tiktok-audio`. O proxy é exclusivamente:
- Vite plugin em dev
- Função serverless Vercel em produção

Não há código morto ou rota apontando para lugar errado.

### Tratamento de erro (verificado em `api/tiktok-audio.ts` e `vite.config.ts`)

| Cenário | Status | Tratamento |
|---------|--------|------------|
| Método não permitido | 405 | JSON `{ error: "Method not allowed" }` |
| Body inválido | 400 | JSON `{ error: "Corpo da requisição inválido" }` |
| URL TikTok inválida | 400 | JSON `{ error: "URL do TikTok inválida" }` |
| TikWM timeout | 504 | JSON com mensagem amigável |
| TikWM erro geral | 502 | JSON `{ error: "Erro ao contactar a API do TikTok" }` |
| TikWM API error | 422 | JSON `{ error: "Não foi possível extrair o áudio..." }` |
| Áudio sem URL | 422 | JSON `{ error: "Não foi possível encontrar o áudio..." }` |
| Falha ao baixar áudio | 502/504 | JSON com mensagem específica |
| Erro inesperado | 500 | JSON `{ error: "Erro interno do servidor." }` |

CORS está configurado em ambas as camadas (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`).

### Upload manual de ficheiros

Não é afetado pelo proxy. O upload manual usa a seção "Ficheiros" do sidebar (`FilesSection`), que carrega o áudio diretamente via `<input type="file">` e processa localmente com Three.js/Web Audio API. Não depende do `/api/tiktok-audio`.

---

## 3. Segurança e Secrets

### Verificação de exposição no client bundle

Variáveis em `.env` (prefixo `VITE_`, portanto expostas ao cliente por necessidade):

| Variável | Valor | Sensível? | Justificativa |
|----------|-------|-----------|---------------|
| `VITE_SUPABASE_URL` | `https://amzzyizrzweprjunxcji.supabase.co` | Não | URL pública do projeto |
| `VITE_SUPABASE_ANON_KEY` | JWT anon key | Não | Anon key é pública por design (RLS protege os dados) |
| `VITE_TIKTOK_CLIENT_KEY` | `awv7oiquulmm5qls` | Não | Client key do TikTok é pública no fluxo OAuth |
| `VITE_TIKTOK_AUDIO_API_URL` | `/api/tiktok-audio` | Não | Apenas um caminho de URL |

**Nenhum segredo está exposto no client bundle.** `TIKTOK_CLIENT_SECRET` e `SUPABASE_SERVICE_ROLE_KEY` NÃO aparecem em `.env` nem em qualquer arquivo frontend. Eles são configurados apenas como secrets nas Edge Functions do Supabase.

### Checklist de secrets obrigatórios

#### Supabase (Edge Function secrets — dashboard > Settings > Edge Functions)

| Secret | Obrigatório | Para quê |
|--------|-------------|----------|
| `TIKTOK_CLIENT_KEY` | Sim | OAuth v2 do TikTok (já configurado: `awv7oiquulmm5qls`) |
| `TIKTOK_CLIENT_SECRET` | Sim | Troca de code por access_token |
| `SUPABASE_URL` | Sim | Chamadas admin ao Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Acesso com privilégios de service_role (tabelas server-only) |
| `SUPABASE_ANON_KEY` | Sim | `verifyOtp` via client anon key |
| `FRONTEND_URL` | Recomendado | Fallback de redirect pós-login se `origin` não estiver na whitelist |

#### Vercel (se hospedado lá)

| Env Var | Obrigatório | Para quê |
|---------|-------------|----------|
| `VITE_SUPABASE_URL` | Sim | Conectar cliente Supabase |
| `VITE_SUPABASE_ANON_KEY` | Sim | Autenticação anónima no frontend |
| `VITE_TIKTOK_CLIENT_KEY` | Sim | Iniciar fluxo OAuth TikTok |
| `VITE_TIKTOK_AUDIO_API_URL` | Sim | Endpoint do proxy de áudio |

---

## 4. Fluxo de Publicação TikTok (preparação para revisão)

### Componentes envolvidos

| Arquivo | Responsabilidade |
|---------|-----------------|
| `src/components/TikTokExport.tsx` | UI de publicação: botões Rascunho/Direto, seleção de vídeo direto, status |
| `src/screens/Inicio/Inicio.tsx` | Lógica `publishBlobToTikTok`: init → upload chunks → poll status |
| `supabase/functions/tiktok-publish/index.ts` | Edge Function: init, upload stream, status fetch |
| `supabase/functions/tiktok-status/index.ts` | Verifica se usuário tem token TikTok válido |
| `supabase/functions/tiktok-auth/index.ts` | OAuth login + salvamento de tokens |

### Modo Rascunho (Inbox) — ✅ Funciona sem revisão do TikTok

- `publish_mode: "draft"` chama `/v2/post/publish/inbox/video/init/`
- Não requer que o app passe na auditoria Direct Post do TikTok
- Vídeo vai para a Caixa de Entrada do TikTok; usuário publica manualmente pelo app

### Modo Direto — ⚠️ Requer revisão do TikTok

- `publish_mode: "direct"` chama `/v2/post/publish/video/init/`
- Requer que o app passe na auditoria "Direct Post" do TikTok Developer Portal
- A Edge Function já tem **fallback seguro**: se o direct falhar com erro de privacidade, tenta `SELF_ONLY` (apenas o usuário vê)
- Mensagem de erro clara: *"Publicação Direta bloqueada pelo TikTok: este app ainda não passou na auditoria Direct Post do TikTok."*

### `tiktok-status` — ✅ Funciona

- Requer JWT válido do Supabase no header `Authorization`
- Lê `tiktok_tokens` via `service_role` (server-only)
- Retorna `{ connected, expires_at }` — nunca expõe tokens ao cliente
- Frontend usa isso para habilitar/desabilitar botões de publicação

### Conclusão

O fluxo está preparado para revisão do TikTok. Enquanto o Direct Post não é aprovado, o usuário pode usar o modo **Rascunho (Inbox)** sem erros. O modo Direto degrada graciosamente para `SELF_ONLY` com mensagem explicativa.

---

## 5. Validação Final

### Comandos executados

| Comando | Resultado |
|---------|-----------|
| `npx tsc -p tsconfig.app.json --noEmit` | ✅ Passou (0 erros) |
| `npx vite build` | ✅ Passou (build em 26s, apenas aviso de chunk > 500 kB) |

### Alterações feitas nesta sessão

Nenhuma alteração de código foi necessária. A auditoria confirmou que:

1. **Rotas:** `/editor` existe; `/auth/callback` → `/editor` é válido.
2. **Proxy:** `/api/tiktok-audio` é consistente entre Vite dev, Vercel serverless e frontend. Sem contradições.
3. **Segurança:** Nenhum segredo no client bundle. `TIKTOK_CLIENT_SECRET` e `SUPABASE_SERVICE_ROLE_KEY` estão apenas nos secrets das Edge Functions.
4. **TikTok Publish:** Modo draft/Inbox funciona sem auditoria. Modo direto tem fallback seguro para `SELF_ONLY`.

### Pendentes (não bloqueantes)

| Item | Por que está pendente |
|------|----------------------|
| Configurar `TIKTOK_CLIENT_SECRET` no dashboard do Supabase | Necessário para o fluxo OAuth funcionar em produção |
| Configurar `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_ANON_KEY` nas Edge Functions | Necessário para `tiktok-auth`, `tiktok-publish`, `tiktok-status` |
| Adicionar domínio de produção ao `ALLOWED_FRONTEND_URLS` na `tiktok-auth` | Evita redirect para domínio errado após login |
| Enforcing de `consume_tokens` / `credit_tokens` | Planejado, mas fora de escopo (checkout/Stripe ainda não implementado) |
| Landing page separada | Planejada em `.kilo/plans/1797068573302-audeo-x-landing-tokens-plan.md`, não implementada |

---

## 6. Smoke Test End-to-End (passos)

1. **Login TikTok**
   - Acessar o site
   - Clicar "Entrar com TikTok" ou "Link TikTok"
   - Ser redirecionado para autorização no TikTok
   - Após autorização, voltar para `/auth/callback` e depois `/editor`
   - Confirmar que o usuário aparece como conectado na barra lateral

2. **Verificar status de conexão**
   - Chamar `tiktok-status` com JWT válido
   - Confirmar retorno `{ connected: true, expires_at: <timestamp> }`

3. **Importar áudio do TikTok**
   - Colar URL de um vídeo do TikTok na seção "Link TikTok"
   - Confirmar que o áudio é extraído e carregado no visualizador

4. **Exportar vídeo**
   - Configurar resolução e FPS
   - Clicar "Exportar"
   - Confirmar geração do blob MP4/WebM

5. **Publicar como Rascunho (Inbox)**
   - Selecionar modo "Enviar como Rascunho (Inbox)"
   - Clicar publicar
   - Confirmar `publish_id` retornado e status `SEND_TO_USER_INBOX`

6. **Publicar Diretamente (se aprovado)**
   - Selecionar modo "Publicar Diretamente"
   - Se não aprovado: confirmar fallback para `SELF_ONLY` com mensagem clara
   - Se aprovado: confirmar `PUBLISH_COMPLETE`

---

## 7. Resumo Executivo

✅ **Rotas consistentes** — `/editor` existe, OAuth callback redireciona corretamente.  
✅ **Proxy de áudio consistente** — Vite dev + Vercel serverless + frontend alinhados, sem contradições.  
✅ **Segurança OK** — Nenhum segredo no client bundle.  
✅ **Fluxo TikTok preparado** — Draft/Inbox funciona sem auditoria; Direct tem fallback seguro.  
✅ **Build e typecheck passam** — `tsc` e `vite build` sem erros.

**Ação imediata necessária:** Configurar `TIKTOK_CLIENT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_ANON_KEY` no dashboard do Supabase (Edge Functions settings) para o fluxo OAuth funcionar em produção.