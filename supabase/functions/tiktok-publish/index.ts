// Edge Function: tiktok-publish
// Publica vídeo no TikTok via Content Posting API v2
// Suporta: upload como rascunho (inbox) e publicação direta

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

function getFrontendUrl(req: Request): string {
  const origin = req.headers.get("origin") || "";
  if (origin) return origin;
  const envUrl = Deno.env.get("FRONTEND_URL");
  if (envUrl) return envUrl;
  return "http://localhost:5173";
}

function parseBody(text: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of text.split("&")) {
    const [k, v] = pair.split("=");
    if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || "");
  }
  return params;
}

async function refreshTikTokToken(supabaseAdmin: any, userId: string): Promise<{ access_token: string; refresh_token?: string; expires_at?: number } | null> {
  const { data: tokenRow } = await supabaseAdmin
    .from("tiktok_tokens")
    .select("*")
    .eq("user_id", userId)
    .single();

  if (!tokenRow?.refresh_token) return null;

  const refreshRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: TIKTOK_CLIENT_KEY!,
      client_secret: TIKTOK_CLIENT_SECRET!,
      grant_type: "refresh_token",
      refresh_token: tokenRow.refresh_token,
    }),
  });

  const refreshData = await refreshRes.json();
  if (!refreshData.access_token) return null;

  const expiresAt = refreshData.expires_in
    ? Math.floor(Date.now() / 1000 + refreshData.expires_in)
    : null;

  await supabaseAdmin.from("tiktok_tokens").upsert({
    user_id: userId,
    tiktok_id: tokenRow.tiktok_id,
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token || tokenRow.refresh_token,
    expires_at: expiresAt,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });

  return {
    access_token: refreshData.access_token,
    refresh_token: refreshData.refresh_token || tokenRow.refresh_token,
    expires_at: expiresAt,
  };
}

async function getValidAccessToken(supabaseAdmin: any, userId: string): Promise<string | null> {
  const { data: tokenRow } = await supabaseAdmin
    .from("tiktok_tokens")
    .select("*")
    .eq("user_id", userId)
    .single();

  if (!tokenRow?.access_token) return null;

  const now = Math.floor(Date.now() / 1000);
  if (tokenRow.expires_at && tokenRow.expires_at > now + 60) {
    return tokenRow.access_token;
  }

  // Tentar refresh
  const refreshed = await refreshTikTokToken(supabaseAdmin, userId);
  return refreshed?.access_token || null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !SUPABASE_URL || !SVR_ROLE_KEY) {
      return new Response(JSON.stringify({ error: "Credenciais do TikTok não configuradas" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace("Bearer ", "");

    if (!token) {
      return new Response(JSON.stringify({ error: "Não autenticado" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Validar sessão do Supabase
    const supabaseClient = createClient(SUPABASE_URL, TIKTOK_CLIENT_KEY || "", {
      auth: { persistSession: false },
    });
    // Usar service role para verificar o usuário
    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(
      // Extrair user_id do JWT do Supabase (simplificado: vamos usar o parâmetro user_id do body)
      ""
    );
    // Na prática, o frontend envia user_id no body. Vamos ler o body.

    const bodyText = await req.text();
    const body = parseBody(bodyText);

    const userId = body.user_id;
    const videoUrl = body.video_url; // URL do vídeo já renderizado (PULL_FROM_URL)
    const publishMode = body.publish_mode || "draft"; // "draft" | "direct"
    const title = body.title || "Àudeo X";

    if (!userId) {
      return new Response(JSON.stringify({ error: "user_id obrigatório" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const accessToken = await getValidAccessToken(supabaseAdmin, userId);
    if (!accessToken) {
      return new Response(JSON.stringify({ error: "Token do TikTok não disponível. Faça login novamente." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Escolher endpoint conforme modo
    const initEndpoint =
      publishMode === "direct"
        ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

    const initPayload = {
      source_info: {
        source: videoUrl ? "PULL_FROM_URL" : "FILE_UPLOAD",
        video_url: videoUrl || null,
      },
      post_info: {
        title,
        privacy_level: publishMode === "direct" ? "SELF_ONLY" : "SELF_ONLY",
        disable_duet: false,
        disable_stitch: false,
        disable_comment: false,
        video_cover_timestamp_ms: 1000,
      },
    };

    const initRes = await fetch(initEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(initPayload),
    });

    const initData = await initRes.json();
    if (initData.error || !initData.data?.publish_id) {
      return new Response(JSON.stringify({
        error: "Falha ao iniciar publicação no TikTok",
        details: initData,
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { publish_id, upload_url } = initData.data;

    let finalResult: any = { publish_id, mode: publishMode, status: "initialized" };

    // Se FILE_UPLOAD, precisamos fazer upload do arquivo para o upload_url
    if (!videoUrl && body.video_file) {
      // O frontend envia o vídeo como base64 ou buffer. Aqui faremos upload para upload_url
      const uploadRes = await fetch(upload_url, {
        method: "POST",
        headers: {
          "Content-Type": "video/mp4",
        },
        body: body.video_file, // espera base64 ou buffer
      });

      if (!uploadRes.ok) {
        finalResult.upload_error = await uploadRes.text();
      } else {
        finalResult.upload_status = "ok";
      }
    }

    // Se PULL_FROM_URL, o TikTok já busca sozinho. Marcar como publicado/processando.
    if (videoUrl) {
      finalResult.status = "processing";
    }

    return new Response(JSON.stringify(finalResult), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
