// Edge Function: tiktok-publish
// Publica vídeo no TikTok via Content Posting API v2
// Exige JWT válido do Supabase no header Authorization e user_id igual ao dono da sessão

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TIKTOK_CLIENT_KEY = Deno.env.get("TIKTOK_CLIENT_KEY");
const TIKTOK_CLIENT_SECRET = Deno.env.get("TIKTOK_CLIENT_SECRET");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SVR_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SVR_ROLE_KEY");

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
    .maybeSingle();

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
    .maybeSingle();

  if (!tokenRow?.access_token) return null;

  const now = Math.floor(Date.now() / 1000);
  if (tokenRow.expires_at && tokenRow.expires_at > now + 60) {
    return tokenRow.access_token;
  }

  const refreshed = await refreshTikTokToken(supabaseAdmin, userId);
  return refreshed?.access_token || null;
}

async function getPrivacyLevel(accessToken: string, mode: string): Promise<string> {
  if (mode !== "direct") return "SELF_ONLY";
  try {
    const res = await fetch("https://open.tiktokapis.com/v2/post/publish/creator/info/", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json();
    const options: string[] = data?.data?.privacy_level_options || [];
    console.log("[tiktok-publish] privacy_level_options:", options);
    if (options.includes("PUBLIC_TO_EVERYONE")) return "PUBLIC_TO_EVERYONE";
    if (options.length > 0) return options[0];
  } catch (err) {
    console.error("[tiktok-publish] Falha ao obter creator_info, usando SELF_ONLY:", err);
  }
  return "SELF_ONLY";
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

    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    // Aceita multipart/form-data (com arquivo) ou x-www-form-urlencoded (com video_url)
    const contentType = req.headers.get("content-type") || "";
    let userId = "";
    let videoUrl = "";
    let publishMode = "draft";
    let title = "Àudeo X";
    let videoFile: File | null = null;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      userId = String(form.get("user_id") || "");
      publishMode = String(form.get("publish_mode") || "draft");
      title = String(form.get("title") || "Àudeo X");
      const fileEntry = form.get("video");
      if (fileEntry instanceof File && fileEntry.size > 0) videoFile = fileEntry;
    } else {
      const bodyText = await req.text();
      const body = parseBody(bodyText);
      userId = body.user_id || "";
      videoUrl = body.video_url || "";
      publishMode = body.publish_mode || "draft";
      title = body.title || "Àudeo X";
    }

    // Verifica o JWT do utilizador (o frontend envia a sessão do Supabase)
    const bearerToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!bearerToken) {
      return new Response(JSON.stringify({ error: "Sessão em falta. Entra com o TikTok novamente." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(bearerToken);
    if (authErr || !authData?.user) {
      return new Response(JSON.stringify({ error: "Sessão inválida. Entra com o TikTok novamente." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!userId) userId = authData.user.id;
    if (authData.user.id !== userId) {
      return new Response(JSON.stringify({ error: "user_id não corresponde à sessão" }), {
        status: 403,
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

    const initEndpoint =
      publishMode === "direct"
        ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

    const privacyLevel = await getPrivacyLevel(accessToken, publishMode);

    const CHUNK_SIZE = videoFile ? Math.min(10 * 1024 * 1024, videoFile.size) : undefined;
    const totalChunkCount = videoFile && CHUNK_SIZE ? Math.ceil(videoFile.size / CHUNK_SIZE) : undefined;

    const initPayload = {
      source_info: {
        source: videoUrl ? "PULL_FROM_URL" : "FILE_UPLOAD",
        video_size: videoFile ? videoFile.size : undefined,
        chunk_size: CHUNK_SIZE,
        total_chunk_count: totalChunkCount,
        video_url: videoUrl || undefined,
      },
      post_info: {
        title,
        privacy_level: privacyLevel,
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
    if ((initData.error?.code && initData.error.code !== "ok") || !initData.data?.publish_id) {
      return new Response(JSON.stringify({
        error: initData.error?.message || "Falha ao iniciar publicação no TikTok",
        details: initData,
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { publish_id, upload_url } = initData.data;

    // FILE_UPLOAD: envia o binário em chunks sequenciais para a URL temporária do TikTok
    if (videoFile && upload_url && CHUNK_SIZE) {
      const fileBuffer = new Uint8Array(await videoFile.arrayBuffer());
      for (let offset = 0; offset < fileBuffer.byteLength; offset += CHUNK_SIZE) {
        const end = Math.min(offset + CHUNK_SIZE, fileBuffer.byteLength);
        const chunk = fileBuffer.slice(offset, end);
        const uploadRes = await fetch(upload_url, {
          method: "PUT",
          headers: {
            "Content-Type": videoFile.type || "video/mp4",
            "Content-Length": String(chunk.byteLength),
            "Content-Range": `bytes ${offset}-${end - 1}/${fileBuffer.byteLength}`,
          },
          body: chunk,
        });
        if (!uploadRes.ok) {
          const errText = await uploadRes.text().catch(() => "");
          return new Response(JSON.stringify({
            error: "Falha ao enviar o vídeo para o TikTok",
            details: errText,
            publish_id,
          }), {
            status: 502,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
    }

    return new Response(JSON.stringify({
      publish_id,
      mode: publishMode,
      status: "processing",
    }), {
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
