// Edge Function: tiktok-auth
// Fluxo OAuth v2 do TikTok usando client_key
// Detecta automaticamente login vs callback pela presença de 'code'

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIKTOK_CLIENT_KEY = Deno.env.get("TIKTOK_CLIENT_KEY");
const TIKTOK_CLIENT_SECRET = Deno.env.get("TIKTOK_CLIENT_SECRET");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
// Prefere as keys automáticas atuais do Supabase; SVR_ROLE_KEY/ANON_KEY são legadas
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("ANON_KEY");
const SVR_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SVR_ROLE_KEY");

const TIKTOK_SCOPES = "user.info.basic,video.upload,video.publish";

// Redirect URI sem query parameters (requerimento do TikTok Developer Portal)
const TIKTOK_CALLBACK_URI = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth";

const ALLOWED_FRONTEND_URLS = [
  "https://audeos-x.vercel.app",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://localhost:3000",
];

function normalizeFrontendUrl(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  const clean = candidate.replace(/\/$/, "");
  if (ALLOWED_FRONTEND_URLS.includes(clean)) return clean;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === "https:" && parsed.hostname.endsWith(".run.app")) {
      return clean;
    }
  } catch {
    return null;
  }
  return null;
}

function getFrontendUrl(req: Request): string {
  const url = new URL(req.url);
  const fromQuery = normalizeFrontendUrl(url.searchParams.get("frontend_url"));
  if (fromQuery) return fromQuery;
  const fromOrigin = normalizeFrontendUrl(req.headers.get("origin"));
  if (fromOrigin) return fromOrigin;
  const fromEnv = normalizeFrontendUrl(Deno.env.get("FRONTEND_URL"));
  if (fromEnv) return fromEnv;
  return "https://audeos-x.vercel.app";
}

// O frontend só chega no pedido inicial de login: guarda-o no 'state' do OAuth,
// que o TikTok devolve intacto no callback (o callback não traz Origin).
function encodeState(frontendUrl: string): string {
  return `${generateState()}.${btoa(frontendUrl)}`;
}

function decodeStateFrontend(state: string | null): string | null {
  if (!state) return null;
  const dot = state.indexOf(".");
  if (dot < 0) return null;
  try {
    return normalizeFrontendUrl(atob(state.slice(dot + 1)));
  } catch {
    return null;
  }
}

function generateState(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

function redirectToFrontend(frontendUrl: string, params: Record<string, string>): Response {
  const qs = new URLSearchParams(params).toString();
  console.log(`[tiktok-auth] Redirecting to frontend: ${frontendUrl}/auth/callback?${qs}`);
  return Response.redirect(`${frontendUrl}/auth/callback?${qs}`, 302);
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/tiktoknlBwq99JxK9cR2PlhJSJ600AqsSotduR.txt")) {
      return new Response("tiktok-developers-site-verification=nlBwq99JxK9cR2PlhJSJ600AqsSotduR", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (url.pathname.endsWith("/tiktokqIxT1w0XJqjvMb5OMPFUvdRIzdKS9WoO.txt")) {
      return new Response("tiktok-developers-site-verification=qIxT1w0XJqjvMb5OMPFUvdRIzdKS9WoO", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    const errorDescription = url.searchParams.get("error_description");

    console.log(`[tiktok-auth] Request received: ${req.method} ${url.pathname}`);
    console.log(`[tiktok-auth] Query params: code=${code ? "PRESENT" : "ABSENT"}, error=${error || "none"}`);

    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !SUPABASE_URL || !SVR_ROLE_KEY || !ANON_KEY) {
      console.error("[tiktok-auth] ERROR: Credenciais do TikTok não configuradas nas Edge Functions");
      throw new Error("Credenciais do TikTok não configuradas nas Edge Functions");
    }

    console.log("[tiktok-auth] Credenciais OK");

    const frontendUrl = decodeStateFrontend(url.searchParams.get("state")) || getFrontendUrl(req);
    console.log(`[tiktok-auth] Frontend URL: ${frontendUrl}`);

    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    // =====================================================================
    // CALLBACK — TikTok redireciona para cá com o 'code'
    // =====================================================================
    if (code) {
      if (error) {
        console.error(`[tiktok-auth] TikTok returned error: ${error} - ${errorDescription || ""}`);
        return redirectToFrontend(frontendUrl, {
          error,
          error_description: errorDescription || "",
        });
      }

      console.log("[tiktok-auth] === ETAPA 1: Troca de código por access_token ===");

      // 1. Troca o código por access_token do TikTok
      const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: TIKTOK_CLIENT_KEY,
          client_secret: TIKTOK_CLIENT_SECRET,
          code,
          grant_type: "authorization_code",
          redirect_uri: TIKTOK_CALLBACK_URI,
        }),
      });

      console.log(`[tiktok-auth] Token response status: ${tokenRes.status}`);

      const tokenText = await tokenRes.text();
      let tokenData: any = null;
      try {
        tokenData = JSON.parse(tokenText);
      } catch (jsonErr) {
        console.error("[tiktok-auth] Token response is not valid JSON:", tokenText);
        throw new Error(`TikTok token endpoint returned non-JSON (status ${tokenRes.status}): ${tokenText.substring(0, 200)}`);
      }

      if (!tokenData.access_token) {
        const errMsg = `Falha na troca de código do TikTok: ${JSON.stringify(tokenData)}`;
        console.error("[tiktok-auth] ERROR:", errMsg);
        throw new Error(errMsg);
      }

      const {
        access_token: tiktokAccessToken,
        refresh_token: tiktokRefreshToken,
        expires_in: tiktokExpiresIn,
        open_id: tiktokOpenId,
      } = tokenData;

      console.log(`[tiktok-auth] Access token obtido. Open ID: ${tiktokOpenId}`);

      // 2. Busca dados do usuário no TikTok
      // Documentação oficial: GET https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name
      console.log("[tiktok-auth] === ETAPA 2: Busca de dados do usuário no TikTok ===");

      const userInfoUrl = `https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name`;

      const userInfoRes = await fetch(userInfoUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tiktokAccessToken}`,
        },
      });

      console.log(`[tiktok-auth] User info response status: ${userInfoRes.status}`);

      const userInfoText = await userInfoRes.text();

      let userInfoData: any = null;
      try {
        userInfoData = JSON.parse(userInfoText);
      } catch (jsonErr) {
        console.error("[tiktok-auth] User info response is not valid JSON:", userInfoText);
        throw new Error(`TikTok user info endpoint returned non-JSON (status ${userInfoRes.status}): ${userInfoText.substring(0, 200)}`);
      }

      // Validação oficial da API v2: response.error.code deve ser "ok"
      if (userInfoData.error?.code !== "ok") {
        const errMsg = `TikTok user info API error: ${JSON.stringify(userInfoData.error)}`;
        console.error("[tiktok-auth] ERROR:", errMsg);
        throw new Error(errMsg);
      }

      const userInfo = userInfoData.data?.user || {};
      const tiktokId = userInfo.open_id || tiktokOpenId;
      const displayName = userInfo.display_name || "Usuário TikTok";
      const avatarUrl = userInfo.avatar_url || "";

      // Verifica se o TikTok retornou email (raro em user.info.basic, mas checamos)
      const tiktokEmail = userInfo.email || null;
      if (tiktokEmail) {
        console.log(`[tiktok-auth] Email real retornado pelo TikTok: ${tiktokEmail}`);
      } else {
        console.log("[tiktok-auth] Nenhum email retornado pelo TikTok (user.info.basic não inclui email). Usando fallback sintético.");
      }

      console.log(`[tiktok-auth] Usuário TikTok: ID=${tiktokId}, Nome=${displayName}, Avatar=${avatarUrl}, Email=${tiktokEmail || "(sem email)"}`);

      // 3. Cria ou atualiza usuário no Supabase Auth
      console.log("[tiktok-auth] === ETAPA 3: Cria/atualiza usuário no Supabase Auth ===");

      // Usa email real se disponível, senão fallback sintético
      const email = tiktokEmail || `tiktok_${tiktokId}@audeo-x.local`;
      const isSyntheticEmail = !tiktokEmail;

      let user: any = null;
      for (let page = 1; page <= 20 && !user; page++) {
        const { data: users, error: listErr } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 100 });
        if (listErr) throw listErr;
        const list = users?.users || [];
        user = list.find((u: any) => u.user_metadata?.tiktok_id === tiktokId || u.email === email) || null;
        if (list.length < 100) break;
      }

      if (!user) {
        console.log("[tiktok-auth] Usuário não encontrado. Criando novo usuário...");
        const { data: newUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email,
          user_metadata: {
            tiktok_id: tiktokId,
            tiktok_open_id: tiktokId,
            full_name: displayName,
            display_name: displayName,
            avatar_url: avatarUrl,
            provider: "tiktok",
            email_is_synthetic: isSyntheticEmail,
          },
          email_confirm: true,
        });
        if (createErr) {
          console.error("[tiktok-auth] ERROR ao criar usuário:", createErr);
          throw createErr;
        }
        user = newUser.user;
        console.log(`[tiktok-auth] Usuário criado: ${user.id}`);
      } else {
        console.log(`[tiktok-auth] Usuário existente encontrado: ${user.id}. Atualizando metadados...`);
        const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
          user_metadata: {
            tiktok_id: tiktokId,
            tiktok_open_id: tiktokId,
            full_name: displayName,
            display_name: displayName,
            avatar_url: avatarUrl,
            provider: "tiktok",
            email_is_synthetic: isSyntheticEmail,
          },
        });
        if (updateErr) console.error("[tiktok-auth] ERROR ao atualizar metadados:", updateErr);
      }

      // 4. Salva tokens do TikTok na tabela tiktok_tokens
      console.log("[tiktok-auth] === ETAPA 4: Salva tokens do TikTok ===");

      const expiresAt = tiktokExpiresIn
        ? Math.floor(Date.now() / 1000 + tiktokExpiresIn)
        : null;

      const { error: tokenUpsertErr } = await supabaseAdmin.from("tiktok_tokens").upsert({
        user_id: user.id,
        tiktok_id: tiktokId,
        access_token: tiktokAccessToken,
        refresh_token: tiktokRefreshToken || null,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });

      if (tokenUpsertErr) {
        console.error("[tiktok-auth] ERROR ao salvar tokens do TikTok:", tokenUpsertErr);
        throw tokenUpsertErr;
      }

      console.log(`[tiktok-auth] Tokens salvos para user_id=${user.id}`);

      // Perfil público (não bloqueia o login se falhar)
      const { error: profileErr } = await supabaseAdmin.from("profiles").upsert({
        id: user.id,
        tiktok_id: tiktokId,
        display_name: displayName,
        avatar_url: avatarUrl,
        provider: "tiktok",
        updated_at: new Date().toISOString(),
      }, { onConflict: "id" });
      if (profileErr) console.error("[tiktok-auth] ERROR ao salvar profile:", profileErr);

      // 5. Gera link mágico de sessão do Supabase (obtém hashed_token)
      console.log("[tiktok-auth] === ETAPA 5: Gera link mágico de sessão ===");

      const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
        type: "magiclink",
        email: user.email,
      });

      if (linkError) {
        console.error("[tiktok-auth] ERROR ao gerar link de sessão:", linkError);
        throw linkError;
      }

      const hashedToken = linkData?.properties?.hashed_token;
      if (!hashedToken) {
        const errMsg = "Não foi possível obter hashed_token do link de sessão do Supabase";
        console.error("[tiktok-auth] ERROR:", errMsg);
        throw new Error(errMsg);
      }

      console.log("[tiktok-auth] hashed_token obtido com sucesso");

      // 5b. Verifica o token_hash para obter a sessão real (access_token + refresh_token)
      console.log("[tiktok-auth] === ETAPA 5b: Verifica hashed_token via verifyOtp ===");

      const supabaseClient = createClient(SUPABASE_URL, ANON_KEY, {
        auth: { persistSession: false },
      });

      const { data: otpData, error: otpError } = await supabaseClient.auth.verifyOtp({
        token_hash: hashedToken,
        type: "magiclink",
      });

      if (otpError) {
        console.error("[tiktok-auth] ERROR ao verificar OTP:", otpError);
        throw otpError;
      }

      const sessionAccessToken = otpData.session?.access_token;
      const sessionRefreshToken = otpData.session?.refresh_token;

      if (!sessionAccessToken) {
        const errMsg = "Sem access token na sessão após verifyOtp";
        console.error("[tiktok-auth] ERROR:", errMsg);
        throw new Error(errMsg);
      }

      console.log("[tiktok-auth] Sessão verificada com sucesso via verifyOtp");

      // 6. Redireciona de volta ao frontend com os tokens de sessão
      console.log("[tiktok-auth] === ETAPA 6: Redireciona para frontend ===");

      return redirectToFrontend(frontendUrl, {
        access_token: sessionAccessToken,
        refresh_token: sessionRefreshToken || "",
        provider: "tiktok",
        user_id: user.id,
        display_name: displayName,
        avatar_url: avatarUrl,
        email_is_synthetic: String(isSyntheticEmail),
      });
    }

    // =====================================================================
    // LOGIN — redireciona para autorização do TikTok
    // =====================================================================
    console.log("[tiktok-auth] === ETAPA: Login - redireciona para TikTok ===");

    const state = encodeState(frontendUrl);

    const authUrl =
      `https://www.tiktok.com/v2/auth/authorize/` +
      `?client_key=${encodeURIComponent(TIKTOK_CLIENT_KEY)}` +
      `&scope=${encodeURIComponent(TIKTOK_SCOPES)}` +
      `&response_type=code` +
      `&redirect_uri=${encodeURIComponent(TIKTOK_CALLBACK_URI)}` +
      `&state=${encodeURIComponent(state)}`;

    console.log(`[tiktok-auth] Redirecting to TikTok authorization URL`);

    return Response.redirect(authUrl, 302);
  } catch (err) {
    console.error(`[tiktok-auth] ERROR: ${err.message}`);
    console.error(err);
    let frontendUrl = "https://audeos-x.vercel.app";
    try {
      const reqUrl = new URL(req.url);
      frontendUrl = decodeStateFrontend(reqUrl.searchParams.get("state")) || getFrontendUrl(req);
    } catch { /* mantém o fallback */ }
    return redirectToFrontend(frontendUrl, { error: err.message });
  }
});
