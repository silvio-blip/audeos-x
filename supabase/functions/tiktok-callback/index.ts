import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIKTOK_CLIENT_KEY = "awv7oiquulmm5qls";
const REDIRECT_URI = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-callback";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    const errorDescription = url.searchParams.get("error_description");

    const frontendUrl = Deno.env.get("FRONTEND_URL") || "http://localhost:5173";

    if (error) {
      return Response.redirect(`${frontendUrl}/?error=${encodeURIComponent(error)}${errorDescription ? `&error_description=${encodeURIComponent(errorDescription)}` : ""}`, 302);
    }

    if (!code) {
      return new Response(JSON.stringify({ error: "Missing authorization code from TikTok" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const tiktokClientSecret = Deno.env.get("TIKTOK_CLIENT_SECRET");
    if (!tiktokClientSecret) {
      throw new Error("TIKTOK_CLIENT_SECRET not configured on Edge Function");
    }

    // 1. Troca o código de autorização pelo access token do TikTok
    const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY,
        client_secret: tiktokClientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: REDIRECT_URI,
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      throw new Error(`Falha na troca de código do TikTok: ${JSON.stringify(tokenData)}`);
    }

    const {
      access_token: tiktokToken,
      refresh_token: tiktokRefreshToken,
      expires_in: tiktokExpiresIn,
      open_id: tiktokOpenId,
    } = tokenData;

    // 2. Busca informações do usuário no TikTok
    const userInfoRes = await fetch("https://open.tiktokapis.com/v2/user/info/", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tiktokToken}`,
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

    // 3. Cria ou encontra o usuário no Supabase Auth
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SVR_ROLE_KEY")!,
      { auth: { persistSession: false } }
    );

    const { data: users } = await supabaseAdmin.auth.admin.listUsers();
    let user = users?.users?.find((u) => u.user_metadata?.tiktok_id === tiktokId);

    const email = `tiktok_${tiktokId}@audeo-x.local`;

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

    // 3b. Upsert no perfil público (tabela profiles) para persistir preferências
    await supabaseAdmin.from("profiles").upsert({
      id: user.id,
      tiktok_id: tiktokId,
      display_name: displayName,
      avatar_url: avatarUrl,
      provider: "tiktok",
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });

    // 3c. Salva os tokens do TikTok para publicação posterior (Content Posting API)
    const tiktokExpiresAt = tiktokExpiresIn
      ? Math.floor(Date.now() / 1000 + Number(tiktokExpiresIn))
      : null;
    await supabaseAdmin.from("tiktok_tokens").upsert({
      user_id: user.id,
      tiktok_id: tiktokId,
      access_token: tiktokToken,
      refresh_token: tiktokRefreshToken || null,
      expires_at: tiktokExpiresAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });

    // 4. Gera um magic link para obter tokens de sessão
    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email: user.email,
    });

    if (linkError) throw linkError;

    const actionLink = linkData?.properties?.action_link;
    if (!actionLink) {
      throw new Error("Não foi possível gerar link de sessão");
    }

    const linkUrl = new URL(actionLink);
    const accessToken = linkUrl.searchParams.get("access_token");
    const refreshToken = linkUrl.searchParams.get("refresh_token");

    if (!accessToken) {
      throw new Error("Sem access token no link de sessão");
    }

    // 5. Redireciona de volta ao frontend com os tokens
    const params = new URLSearchParams({
      access_token: accessToken,
      provider: "tiktok",
      user_id: user.id,
      display_name: displayName,
      avatar_url: avatarUrl,
    });
    if (refreshToken) params.set("refresh_token", refreshToken);

    return Response.redirect(`${frontendUrl}/auth/callback?${params.toString()}`, 302);
  } catch (err) {
    const frontendUrl = Deno.env.get("FRONTEND_URL") || "http://localhost:5173";
    return Response.redirect(`${frontendUrl}/?error=${encodeURIComponent(err.message)}`, 302);
  }
});
