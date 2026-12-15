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
const ANON_KEY = Deno.env.get("ANON_KEY");
const SVR_ROLE_KEY = Deno.env.get("SVR_ROLE_KEY");

const TIKTOK_SCOPES = "user.info.basic,video.upload,video.publish";

// Redirect URI sem query parameters (requerimento do TikTok Developer Portal)
const TIKTOK_CALLBACK_URI = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth";

function getFrontendUrl(req: Request, url: URL): string {
  const paramUrl = url.searchParams.get("frontend_url");
  if (paramUrl) return paramUrl;
  const origin = req.headers.get("origin") || "";
  if (origin) return origin;
  const envUrl = Deno.env.get("FRONTEND_URL");
  if (envUrl) return envUrl;
  return "https://audeos-x.vercel.app";
}

function generateState(frontendUrl: string): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  const nonce = Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
  return btoa(JSON.stringify({ nonce, frontend_url: frontendUrl }));
}

function parseState(stateParam: string | null): string {
  if (!stateParam) return "https://audeos-x.vercel.app";
  try {
    const decoded = JSON.parse(atob(stateParam));
    if (decoded && decoded.frontend_url) {
      return decoded.frontend_url;
    }
  } catch (e) {
    console.error("[tiktok-auth] Could not parse state parameter:", e);
  }
  return "https://audeos-x.vercel.app";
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

  const url = new URL(req.url);
  const frontendUrl = getFrontendUrl(req, url);

  try {
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    const errorDescription = url.searchParams.get("error_description");
    const stateParam = url.searchParams.get("state");

    console.log(`[tiktok-auth] Request received: ${req.method} ${url.pathname}`);
    console.log(`[tiktok-auth] Query params: code=${code ? "PRESENT" : "ABSENT"}, error=${error || "none"}`);
    console.log(`[tiktok-auth] Detected Frontend URL: ${frontendUrl}`);

    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !SUPABASE_URL || !SVR_ROLE_KEY) {
      console.error("[tiktok-auth] ERROR: Credenciais do TikTok não configuradas nas Edge Functions");
      throw new Error("Credenciais do TikTok não configuradas nas Edge Functions");
    }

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
        console.log(`[tiktok-auth] Token response:`, tokenData);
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
      console.log(`[tiktok-auth] User info raw body:`, userInfoText.substring(0, 500));

      let userInfoData: any = null;
      try {
        userInfoData = JSON.parse(userInfoText);
        console.log(`[tiktok-auth] User info response:`, userInfoData);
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
      const { data: users } = await supabaseAdmin.auth.admin.listUsers();
      user = users?.users?.find((u: any) => u.user_metadata?.tiktok_id === tiktokId);

      if (!user) {
        console.log("[tiktok-auth] Usuário não encontrado. Criando novo usuário...");
        const { data: newUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email,
          user_metadata: {
            tiktok_id: tiktokId,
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
        await supabaseAdmin.auth.admin.updateUserById(user.id, {
          user_metadata: {
            tiktok_id: tiktokId,
            display_name: displayName,
            avatar_url: avatarUrl,
            provider: "tiktok",
            email_is_synthetic: isSyntheticEmail,
          },
        });
      }

      // 4. Salva tokens do TikTok na tabela tiktok_tokens
      console.log("[tiktok-auth] === ETAPA 4: Salva tokens do TikTok ===");

      const expiresAt = tiktokExpiresIn
        ? Math.floor(Date.now() / 1000 + tiktokExpiresIn)
        : null;

      await supabaseAdmin.from("tiktok_tokens").upsert({
        user_id: user.id,
        tiktok_id: tiktokId,
        access_token: tiktokAccessToken,
        refresh_token: tiktokRefreshToken || null,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });

      console.log(`[tiktok-auth] Tokens salvos para user_id=${user.id}`);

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

      const callbackFrontendUrl = parseState(stateParam) || frontendUrl;
      return redirectToFrontend(callbackFrontendUrl, {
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

    const state = generateState(frontendUrl);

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
    const frontendUrl = getFrontendUrl(req);
    return redirectToFrontend(frontendUrl, { error: err.message });
  }
});
