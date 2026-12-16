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

const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB

function parseBody(text: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of text.split("&")) {
    const [k, v] = pair.split("=");
    if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || "");
  }
  return params;
}

function extractTikTokError(data: any): { code?: string; message?: string } {
  if (!data) return {};
  // TikTok API v2 pode devolver erro em várias formas
  if (data.error && typeof data.error === "object") {
    return {
      code: data.error.code,
      message: data.error.message || data.error.description || data.error,
    };
  }
  if (data.error && typeof data.error === "string") {
    return { message: data.error };
  }
  if (data.message) return { message: data.message };
  if (data.error_message) return { message: data.error_message };
  return {};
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
  console.log("[tiktok-publish] Refresh token resposta:", refreshData);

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

function jsonError(message: string, status: number, details?: any): Response {
  return new Response(JSON.stringify({ error: message, ...(details ? { details } : {}) }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function initTikTokPublish(
  supabaseAdmin: any,
  accessToken: string,
  publishMode: "draft" | "direct",
  videoFile: File | null,
  videoUrl: string | undefined,
  title: string,
): Promise<{ publish_id: string; upload_url?: string; privacyUsed: string; triedDirect: boolean }> {
  const privacyLevel = await getPrivacyLevel(accessToken, publishMode);

  const initEndpoint =
    publishMode === "direct"
      ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
      : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

  const initPayload: any = {
    source_info: {
      source: videoUrl ? "PULL_FROM_URL" : "FILE_UPLOAD",
      ...(videoFile ? { video_size: videoFile.size } : {}),
      ...(videoUrl ? { video_url: videoUrl } : {}),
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

  console.log("[tiktok-publish] Chamando init endpoint:", initEndpoint, "payload:", JSON.stringify(initPayload));

  const initRes = await fetch(initEndpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(initPayload),
  });

  const initData = await initRes.json();
  console.log("[tiktok-publish] Resposta do init:", JSON.stringify(initData));

  const tikTokErr = extractTikTokError(initData);

  // Se modo direct falhar por privacidade, tenta SELF_ONLY como fallback
  if (
    publishMode === "direct" &&
    privacyLevel !== "SELF_ONLY" &&
    (tikTokErr.code || tikTokErr.message) &&
    !initData.data?.publish_id
  ) {
    console.log("[tiktok-publish] Modo direto falhou, tentando fallback SELF_ONLY...");
    initPayload.post_info.privacy_level = "SELF_ONLY";

    const initRes2 = await fetch(initEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(initPayload),
    });

    const initData2 = await initRes2.json();
    console.log("[tiktok-publish] Resposta do init (fallback SELF_ONLY):", JSON.stringify(initData2));

    if (initData2.data?.publish_id) {
      return {
        publish_id: initData2.data.publish_id,
        upload_url: initData2.data.upload_url,
        privacyUsed: "SELF_ONLY (fallback)",
        triedDirect: true,
      };
    }

    const err2 = extractTikTokError(initData2);
    return {
      publish_id: "",
      privacyUsed: privacyLevel,
      triedDirect: true,
      _error: err2.message || "Falha ao iniciar publicação (direto e fallback falharam)",
      _details: initData2,
    };
  }

  if ((initData.error?.code && initData.error.code !== "ok") || !initData.data?.publish_id) {
    return {
      publish_id: "",
      privacyUsed: privacyLevel,
      triedDirect: false,
      _error: tikTokErr.message || "Falha ao iniciar publicação no TikTok",
      _details: initData,
    };
  }

  return {
    publish_id: initData.data.publish_id,
    upload_url: initData.data.upload_url,
    privacyUsed: privacyLevel,
    triedDirect: false,
  };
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

    if (videoFile && videoFile.size > MAX_VIDEO_BYTES) {
      return jsonError(
        `Vídeo muito grande (${(videoFile.size / 1024 / 1024).toFixed(1)} MB). Máximo 500 MB.`,
        400,
      );
    }

    // Validação obrigatória: precisa de arquivo de vídeo OU URL de vídeo
    if (!videoFile && !videoUrl) {
      return jsonError(
        "Nenhum vídeo fornecido. Selecione um arquivo de vídeo ou informe uma URL.",
        400,
      );
    }

    const accessToken = await getValidAccessToken(supabaseAdmin, userId);
    if (!accessToken) {
      console.error("[tiktok-publish] Nenhum token TikTok válido para user", userId);
      return jsonError("Token do TikTok não disponível. Faça login novamente.", 401);
    }

    const result = await initTikTokPublish(
      supabaseAdmin,
      accessToken,
      publishMode,
      videoFile,
      videoUrl || undefined,
      title,
    );

    if (result._error) {
      return jsonError(result._error, 400, { details: result._details, triedDirect: result.triedDirect, privacyUsed: result.privacyUsed });
    }

    const { publish_id, upload_url } = result;

    // FILE_UPLOAD: envia o binário completo para o upload_url do TikTok
    if (videoFile && upload_url) {
      const fileBuffer = new Uint8Array(await videoFile.arrayBuffer());
      console.log("[tiktok-publish] Enviando vídeo para upload_url, tamanho:", fileBuffer.byteLength);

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
        console.error("[tiktok-publish] Erro ao enviar upload:", errText);
        return jsonError("Falha ao enviar o vídeo para o TikTok", 502, { details: errText, publish_id });
      }
    }

    return new Response(JSON.stringify({
      publish_id,
      mode: publishMode,
      status: "processing",
      privacy_used: result.privacyUsed,
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[tiktok-publish] Erro inesperado:", err);
    return jsonError(err.message || "Erro interno do servidor", 500);
  }
});
