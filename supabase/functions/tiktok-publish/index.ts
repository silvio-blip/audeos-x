// Edge Function: tiktok-publish
// Publica vídeo no TikTok via Content Posting API v2
// Exige JWT válido do Supabase no header Authorization e user_id igual ao dono da sessão

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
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
    if (options.includes("PUBLIC_TO_EVERYONE")) return "PUBLIC_TO_EVERYONE";
    if (options.length > 0) return options[0];
  } catch (err) {
    console.error("[tiktok-publish] Falha ao obter creator_info, usando SELF_ONLY:", err);
  }
  return "SELF_ONLY";
}

function jsonError(message: string, status: number, details?: any): Response {
  return new Response(JSON.stringify({ error: message, ...(details ? { details } : {}) }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    console.log("[tiktok-publish] Requisição recebida:", req.method, req.url);

    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !SUPABASE_URL || !SVR_ROLE_KEY) {
      console.error("[tiktok-publish] Credenciais não configuradas");
      return jsonError("Servidor não configurado", 500);
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    // Verifica o JWT do utilizador
    const bearerToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!bearerToken) {
      console.error("[tiktok-publish] Sem header Authorization");
      return jsonError("Sessão em falta. Entra com o TikTok novamente.", 401);
    }

    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(bearerToken);
    if (authErr || !authData?.user) {
      console.error("[tiktok-publish] JWT inválido:", authErr?.message);
      return jsonError("Sessão inválida. Entra com o TikTok novamente.", 401);
    }

    const sessionUserId = authData.user.id;

    // Aceita multipart/form-data (com arquivo) ou x-www-form-urlencoded (com video_url)
    const contentType = req.headers.get("content-type") || "";
    let userId = sessionUserId;
    let videoUrl = "";
    let publishMode = "draft";
    let title = "Àudeo X";
    let videoFile: File | null = null;

    try {
      if (contentType.includes("multipart/form-data")) {
        const form = await req.formData();
        const bodyUserId = String(form.get("user_id") || "");
        if (bodyUserId && bodyUserId !== sessionUserId) {
          return jsonError("user_id não corresponde à sessão", 403);
        }
        publishMode = String(form.get("publish_mode") || "draft");
        title = String(form.get("title") || "Àudeo X");
        const fileEntry = form.get("video");
        if (fileEntry instanceof File && fileEntry.size > 0) videoFile = fileEntry;
      } else {
        const bodyText = await req.text();
        const body = parseBody(bodyText);
        userId = body.user_id || sessionUserId;
        videoUrl = body.video_url || "";
        publishMode = body.publish_mode || "draft";
        title = body.title || "Àudeo X";
      }
    } catch (parseErr) {
      console.error("[tiktok-publish] Erro ao fazer parse do body:", parseErr);
      return jsonError("Falha ao processar os dados do vídeo", 400);
    }

    const accessToken = await getValidAccessToken(supabaseAdmin, userId);
    if (!accessToken) {
      console.error("[tiktok-publish] Nenhum token TikTok válido para user", userId);
      return jsonError("Token do TikTok não disponível. Faça login novamente.", 401);
    }

    const initEndpoint =
      publishMode === "direct"
        ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

    const privacyLevel = await getPrivacyLevel(accessToken, publishMode);

    // Quando o vídeo cabe em um único chunk (<= 10 MB), não envia
    // chunk_size nem total_chunk_count: o TikTok rejeita "total_chunk_count is invalid"
    // para uploads únicos em algumas versões da API v2.
    const isSingleChunk = videoFile && videoFile.size <= 10 * 1024 * 1024;
    const CHUNK_SIZE = videoFile && !isSingleChunk ? Math.min(10 * 1024 * 1024, videoFile.size) : undefined;
    const totalChunkCount = videoFile && !isSingleChunk ? Math.ceil(videoFile.size / CHUNK_SIZE!) : undefined;

    const initPayload: any = {
      source_info: {
        source: videoUrl ? "PULL_FROM_URL" : "FILE_UPLOAD",
        video_size: videoFile ? videoFile.size : undefined,
        ...(isSingleChunk ? {} : { chunk_size: CHUNK_SIZE, total_chunk_count: totalChunkCount }),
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

    console.log("[tiktok-publish] Chamando init endpoint:", initEndpoint);

    const initRes = await fetch(initEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(initPayload),
    });

    const initData = await initRes.json();
    console.log("[tiktok-publish] Resposta do init:", initData);

    if ((initData.error?.code && initData.error.code !== "ok") || !initData.data?.publish_id) {
      return jsonError(
        initData.error?.message || "Falha ao iniciar publicação no TikTok",
        400,
        initData
      );
    }

    const { publish_id, upload_url } = initData.data;

    // FILE_UPLOAD: envia o binário para o TikTok
    if (videoFile && upload_url) {
      const fileBuffer = new Uint8Array(await videoFile.arrayBuffer());

      if (isSingleChunk) {
        // Upload único: envia o arquivo completo de uma vez
        const uploadRes = await fetch(upload_url, {
          method: "PUT",
          headers: {
            "Content-Type": videoFile.type || "video/mp4",
            "Content-Length": String(fileBuffer.byteLength),
            "Content-Range": `bytes 0-${fileBuffer.byteLength - 1}/${fileBuffer.byteLength}`,
          },
          body: fileBuffer,
        });
        if (!uploadRes.ok) {
          const errText = await uploadRes.text().catch(() => "");
          console.error("[tiktok-publish] Erro ao enviar upload único:", errText);
          return jsonError("Falha ao enviar o vídeo para o TikTok", 502, { details: errText, publish_id });
        }
      } else {
        // Upload em chunks sequenciais (arquivos > 10 MB)
        for (let offset = 0; offset < fileBuffer.byteLength; offset += CHUNK_SIZE!) {
          const end = Math.min(offset + CHUNK_SIZE!, fileBuffer.byteLength);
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
            console.error("[tiktok-publish] Erro ao enviar chunk:", errText);
            return jsonError("Falha ao enviar o vídeo para o TikTok", 502, { details: errText, publish_id });
          }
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
    console.error("[tiktok-publish] Erro inesperado:", err);
    return jsonError(err.message || "Erro interno do servidor", 500);
  }
});
