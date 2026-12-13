// Edge Function: tiktok-auth
// Fluxo OAuth v2 do TikTok usando client_key (não client_id, não OIDC)
// Rotas: ?action=login  |  ?action=callback
// Público: não exige header de autorização

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIKTOK_CLIENT_KEY = Deno.env.get("TIKTOK_CLIENT_KEY");
const TIKTOK_CLIENT_SECRET = Deno.env.get("TIKTOK_CLIENT_SECRET");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SVR_ROLE_KEY = Deno.env.get("SVR_ROLE_KEY");

const TIKTOK_SCOPES = "user.info.basic,video.upload,video.publish";

// URL da Edge Function callback (onde o TikTok redireciona após autorização)
const TIKTOK_CALLBACK_URI = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth?action=callback";

function getFrontendUrl(req: Request): string {
  const origin = req.headers.get("origin") || "";
  if (origin) return origin;
  const envUrl = Deno.env.get("FRONTEND_URL");
  if (envUrl) return envUrl;
  return "http://localhost:5173";
}

function generateState(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const action = url.searchParams.get("action") || "login";

    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !SUPABASE_URL || !SVR_ROLE_KEY) {
      throw new Error("Credenciais do TikTok não configuradas nas Edge Functions");
    }

    const frontendUrl = getFrontendUrl(req);

    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    // =====================================================================
    // AÇÃO: login — redireciona para autorização do TikTok
    // =====================================================================
    if (action === "login") {
      const state = generateState();

      const authUrl =
        `https://www.tiktok.com/v2/auth/authorize/` +
        `?client_key=${encodeURIComponent(TIKTOK_CLIENT_KEY)}` +
        `&scope=${encodeURIComponent(TIKTOK_SCOPES)}` +
        `&response_type=code` +
        `&redirect_uri=${encodeURIComponent(TIKTOK_CALLBACK_URI)}` +
        `&state=${encodeURIComponent(state)}`;

      return Response.redirect(authUrl, 302);
    }

    // =====================================================================
    // AÇÃO: callback — troca código por token e sincroniza usuário
    // =====================================================================
    if (action === "callback") {
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      const errorDescription = url.searchParams.get("error_description");

      if (error) {
        return Response.redirect(
          `${frontendUrl}/auth/callback?error=${encodeURIComponent(error)}&error_description=${encodeURIComponent(errorDescription || "")}`,
          302
        );
      }

      if (!code) {
        throw new Error("Código de autorização não recebido do TikTok");
      }

      // 1. Troca o código por access_token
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

      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        throw new Error(`Falha na troca de código do TikTok: ${JSON.stringify(tokenData)}`);
      }

      const { access_token: tiktokAccessToken, refresh_token: tiktokRefreshToken, expires_in: tiktokExpiresIn, open_id: tiktokOpenId } = tokenData;

      // 2. Busca dados do usuário no TikTok
      const userInfoRes = await fetch("https://open.tiktokapis.com/v2/user/info/", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tiktokAccessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fields: ["open_id", "union_id", "avatar_url", "display_name"],
        }),
      });

      const userInfoData = await userInfoRes.json();
      const userInfo = userInfoData.data?.user || {};
      const tiktokId = userInfo.open_id || tiktokOpenId;
      const displayName = userInfo.display_name || "Usuário TikTok";
      const avatarUrl = userInfo.avatar_url || "";

      // 3. Cria ou atualiza usuário no Supabase Auth
      const email = `tiktok_${tiktokId}@audeo-x.local`;

      let user = null;
      const { data: users } = await supabaseAdmin.auth.admin.listUsers();
      user = users?.users?.find((u) => u.user_metadata?.tiktok_id === tiktokId);

      if (!user) {
        const { data: newUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email,
          user_metadata: {
            tiktok_id: tiktokId,
            display_name: displayName,
            avatar_url: avatarUrl,
            provider: "tiktok",
          },
          email_confirm: true,
        });
        if (createErr) throw createErr;
        user = newUser.user;
      } else {
        await supabaseAdmin.auth.admin.updateUserById(user.id, {
          user_metadata: {
            tiktok_id: tiktokId,
            display_name: displayName,
            avatar_url: avatarUrl,
            provider: "tiktok",
          },
        });
      }

      // 4. Salva tokens do TikTok na tabela tiktok_tokens
      const expiresAt = tiktokExpiresIn ? Math.floor(Date.now() / 1000 + tiktokExpiresIn) : null;

      await supabaseAdmin.from("tiktok_tokens").upsert({
        user_id: user.id,
        tiktok_id: tiktokId,
        access_token: tiktokAccessToken,
        refresh_token: tiktokRefreshToken || null,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });

      // 5. Gera link mágico de sessão do Supabase para o frontend
      const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
        type: "magiclink",
        email: user.email,
      });

      if (linkError) throw linkError;

      const actionLink = linkData?.properties?.action_link;
      if (!actionLink) {
        throw new Error("Não foi possível gerar link de sessão do Supabase");
      }

      const linkUrl = new URL(actionLink);
      const sessionAccessToken = linkUrl.searchParams.get("access_token");
      const sessionRefreshToken = linkUrl.searchParams.get("refresh_token");

      if (!sessionAccessToken) {
        throw new Error("Sem access token no link de sessão do Supabase");
      }

      // 6. Redireciona de volta ao frontend com os tokens de sessão
      const params = new URLSearchParams({
        access_token: sessionAccessToken,
        provider: "tiktok",
        user_id: user.id,
        display_name: displayName,
        avatar_url: avatarUrl,
      });
      if (sessionRefreshToken) params.set("refresh_token", sessionRefreshToken);

      return Response.redirect(`${frontendUrl}/auth/callback?${params.toString()}`, 302);
    }

    return new Response(JSON.stringify({ error: "Ação não reconhecida" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const frontendUrl = getFrontendUrl(req);
    return Response.redirect(
      `${frontendUrl}/auth/callback?error=${encodeURIComponent(err.message)}`,
      302
    );
  }
});
