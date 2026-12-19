// Edge Function: tiktok-publish
// Publica vídeo no TikTok via Content Posting API v2
// Exige JWT válido do Supabase no header Authorization e user_id igual ao dono da sessão

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-tiktok-action, x-upload-url, x-content-range, x-content-length, x-video-type",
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

function computeChunkPlan(videoSize: number): { chunkSize: number; totalChunkCount: number } {
  const MIN_CHUNK = 5 * 1024 * 1024;   // 5 MB (mínimo do TikTok para chunking)
  const MAX_CHUNK = 64 * 1024 * 1024;  // 64 MB
  const MAX_FINAL = 128 * 1024 * 1024; // 128 MB

  // Vídeos abaixo de 10 MB: 1 único chunk
  if (videoSize < 10 * 1024 * 1024) {
    return { chunkSize: videoSize, totalChunkCount: 1 };
  }

  // Chunks de 5 MB (até 100 MB) ou 10 MB (100–500 MB) para nunca estourar memória do worker
  let chunkSize = videoSize < 100 * 1024 * 1024 ? MIN_CHUNK : 10 * 1024 * 1024;
  let totalChunkCount = Math.floor(videoSize / chunkSize);

  while (
    chunkSize < MAX_CHUNK &&
    videoSize - (totalChunkCount - 1) * chunkSize > MAX_FINAL
  ) {
    chunkSize = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, chunkSize * 2));
    totalChunkCount = Math.floor(videoSize / chunkSize);
  }

  return { chunkSize, totalChunkCount: Math.max(1, totalChunkCount) };
}

function isAllowedTikTokUploadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith(".tiktokapis.com") ||
      host.endsWith(".tiktok.com") ||
      host.endsWith(".tiktokv.com") ||
      host.endsWith(".tiktokcdn.com") ||
      host.endsWith(".tiktokcdn-us.com") ||
      host.endsWith(".tiktokcdn-eu.com") ||
      host.endsWith(".byteoversea.com") ||
      host.endsWith(".byteoversea.net") ||
      host.endsWith(".ibytedtos.com") ||
      host.endsWith(".bytedance.com")
    );
  } catch {
    return false;
  }
}

const ALLOWED_TIKTOK_VIDEO_MIMES = new Set(["video/mp4", "video/quicktime", "video/webm"]);
function normalizeTikTokVideoMime(raw: string): string {
  const clean = (raw || "").split(";")[0].trim().toLowerCase();
  return ALLOWED_TIKTOK_VIDEO_MIMES.has(clean) ? clean : "video/mp4";
}

interface CreatorInfoResult {
  privacyLevel: string;
  creatorUsername?: string;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  commentDisabled: boolean;
}

async function getCreatorInfo(accessToken: string, mode: string): Promise<CreatorInfoResult> {
  const result: CreatorInfoResult = {
    privacyLevel: "SELF_ONLY",
    duetDisabled: false,
    stitchDisabled: false,
    commentDisabled: false,
  };
  try {
    const res = await fetch("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: "{}",
    });
    const data = await res.json();
    const info = data?.data || {};
    if (typeof info.creator_username === "string" && info.creator_username) {
      result.creatorUsername = info.creator_username;
    }
    result.duetDisabled = Boolean(info.duet_disabled);
    result.stitchDisabled = Boolean(info.stitch_disabled);
    result.commentDisabled = Boolean(info.comment_disabled);
    if (mode === "direct") {
      const options: string[] = info.privacy_level_options || [];
      console.log("[tiktok-publish] creator:", result.creatorUsername, "privacy_level_options:", options);
      if (options.includes("PUBLIC_TO_EVERYONE")) result.privacyLevel = "PUBLIC_TO_EVERYONE";
      else if (options.length > 0) result.privacyLevel = options[0];
    }
  } catch (err) {
    console.error("[tiktok-publish] Falha ao obter creator_info, usando SELF_ONLY:", err);
  }
  return result;
}

function jsonError(message: string, status: number, details?: any): Response {
  return new Response(JSON.stringify({ error: message, ...(details ? { details } : {}) }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function initTikTokPublish(
  accessToken: string,
  publishMode: "draft" | "direct",
  videoSize: number | null,
  videoUrl: string | undefined,
  title: string,
): Promise<{
  publish_id: string;
  upload_url?: string;
  chunkSize: number;
  totalChunkCount: number;
  privacyUsed: string;
  creatorUsername?: string;
  triedDirect: boolean;
  _error?: string;
  _details?: any;
}> {
  const creatorInfo = await getCreatorInfo(accessToken, publishMode);
  const privacyLevel = creatorInfo.privacyLevel;
  const chunkPlan = computeChunkPlan(videoSize > 0 ? videoSize : 0);

  const initEndpoint =
    publishMode === "direct"
      ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
      : "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";

  // Não envia chunk_size nem total_chunk_count no init: o TikTok rejeita
  // "total chunk count is invalid" para uploads únicos e em muitos casos
  // da API v2. O upload do binário é feito depois direto no upload_url.
  const sourceInfo: Record<string, unknown> = videoUrl
    ? {
        source: "PULL_FROM_URL",
        video_url: videoUrl,
      }
    : {
        source: "FILE_UPLOAD",
        video_size: videoSize,
      };

  // inbox/video/init aceita apenas source_info; video/init aceita post_info + source_info
  const initPayload: Record<string, any> =
    publishMode === "direct"
      ? {
          post_info: {
            title,
            privacy_level: privacyLevel,
            disable_duet: creatorInfo.duetDisabled,
            disable_stitch: creatorInfo.stitchDisabled,
            disable_comment: creatorInfo.commentDisabled,
            video_cover_timestamp_ms: 1000,
          },
          source_info: sourceInfo,
        }
      : {
          source_info: sourceInfo,
        };

  console.log("[tiktok-publish] Chamando init endpoint:", initEndpoint, "payload:", JSON.stringify(initPayload));

  const initRes = await fetch(initEndpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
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
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(initPayload),
    });

    const initData2 = await initRes2.json();
    console.log("[tiktok-publish] Resposta do init (fallback SELF_ONLY):", JSON.stringify(initData2));

    if (initData2.data?.publish_id) {
      return {
        publish_id: initData2.data.publish_id,
        upload_url: initData2.data.upload_url,
        chunkSize: chunkPlan.chunkSize,
        totalChunkCount: chunkPlan.totalChunkCount,
        privacyUsed: "SELF_ONLY (fallback)",
        creatorUsername: creatorInfo.creatorUsername,
        triedDirect: true,
      };
    }

    const err2 = extractTikTokError(initData2);
    const err2Msg =
      err2.code === "unaudited_client_can_only_post_to_private_accounts"
        ? "Publicação Direta bloqueada pelo TikTok: este app ainda não passou na auditoria Direct Post do TikTok. Para publicar diretamente agora, muda a tua conta TikTok para Privada (só você vê), ou usa 'Enviar como Rascunho (Inbox)' para contas públicas."
        : err2.message || "Falha ao iniciar publicação (direto e fallback falharam)";
    return {
      publish_id: "",
      chunkSize: chunkPlan.chunkSize,
      totalChunkCount: chunkPlan.totalChunkCount,
      privacyUsed: privacyLevel,
      creatorUsername: creatorInfo.creatorUsername,
      triedDirect: true,
      _error: err2Msg,
      _details: initData2,
    };
  }

  if ((initData.error?.code && initData.error.code !== "ok") || !initData.data?.publish_id) {
    const errMsg =
      tikTokErr.code === "unaudited_client_can_only_post_to_private_accounts"
        ? "Publicação Direta bloqueada pelo TikTok: este app ainda não passou na auditoria Direct Post do TikTok. Para publicar diretamente agora, muda a tua conta TikTok para Privada, ou usa 'Enviar como Rascunho (Inbox)'."
        : tikTokErr.message || "Falha ao iniciar publicação no TikTok";
    return {
      publish_id: "",
      chunkSize: chunkPlan.chunkSize,
      totalChunkCount: chunkPlan.totalChunkCount,
      privacyUsed: privacyLevel,
      creatorUsername: creatorInfo.creatorUsername,
      triedDirect: false,
      _error: errMsg,
      _details: initData,
    };
  }

  return {
    publish_id: initData.data.publish_id,
    upload_url: initData.data.upload_url,
    chunkSize: chunkPlan.chunkSize,
    totalChunkCount: chunkPlan.totalChunkCount,
    privacyUsed: privacyLevel,
    creatorUsername: creatorInfo.creatorUsername,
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

    // Modo 1: Upload em stream binário puro de um chunk (evita 546 WORKER_RESOURCE_LIMIT)
    const actionHeader = req.headers.get("x-tiktok-action");
    if (actionHeader === "upload") {
      const uploadUrl = req.headers.get("x-upload-url") || "";
      const contentRange = req.headers.get("x-content-range") || "";
      const contentLength = req.headers.get("x-content-length") || req.headers.get("content-length") || "";
      const videoType = req.headers.get("x-video-type") || "video/mp4";

      if (!uploadUrl || !isAllowedTikTokUploadUrl(uploadUrl)) {
        return jsonError("upload_url inválida ou não autorizada.", 400);
      }
      if (!contentRange || !contentLength || !req.body) {
        return jsonError("Cabeçalhos ou corpo do chunk em falta.", 400);
      }

      const normalizedVideoMime = normalizeTikTokVideoMime(videoType);
      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": normalizedVideoMime,
          "Content-Length": contentLength,
          "Content-Range": contentRange,
        },
        body: req.body,
      });

      console.log("[tiktok-publish] Chunk PUT:", contentRange, "type:", normalizedVideoMime, "-> HTTP", uploadRes.status);

      if (!uploadRes.ok) {
        const errText = await uploadRes.text().catch(() => "");
        console.error("[tiktok-publish] Erro ao enviar chunk stream:", uploadRes.status, errText);
        return jsonError("Falha ao enviar o vídeo para o TikTok", 502, { details: errText, status: uploadRes.status });
      }

      return new Response(JSON.stringify({ ok: true, status: uploadRes.status }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Modo 2: JSON ("status" ou "init")
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await req.json().catch(() => ({}));
      const bodyUserId = String(body.user_id || "");
      if (bodyUserId && bodyUserId !== sessionUserId) {
        return jsonError("user_id não corresponde à sessão", 403);
      }

      if (body.action === "status") {
        const publishId = typeof body.publish_id === "string" ? body.publish_id.trim() : "";
        if (!publishId) {
          return jsonError("publish_id em falta.", 400);
        }
        const accessToken = await getValidAccessToken(supabaseAdmin, sessionUserId);
        if (!accessToken) {
          return jsonError("Token do TikTok não disponível. Faça login novamente.", 401);
        }
        const statusRes = await fetch("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json; charset=UTF-8",
          },
          body: JSON.stringify({ publish_id: publishId }),
        });
        const statusData = await statusRes.json().catch(() => ({}));
        console.log("[tiktok-publish] Status fetch:", publishId, JSON.stringify(statusData));

        if (!statusRes.ok || (statusData?.error?.code && statusData.error.code !== "ok")) {
          const err = extractTikTokError(statusData);
          return jsonError(err.message || "Falha ao consultar estado da publicação", 400, { details: statusData });
        }

        return new Response(JSON.stringify({
          status: statusData?.data?.status || "UNKNOWN",
          fail_reason: statusData?.data?.fail_reason || null,
          uploaded_bytes: statusData?.data?.uploaded_bytes ?? null,
          publicaly_available_post_id: statusData?.data?.publicaly_available_post_id || null,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const videoSize = Number(body.video_size || 0);
      const videoUrl = typeof body.video_url === "string" ? body.video_url : "";
      const mode: "draft" | "direct" = body.publish_mode === "direct" ? "direct" : "draft";
      const title = String(body.title || "Àudeo X");

      if ((!videoSize || videoSize <= 0) && !videoUrl) {
        return jsonError("Nenhum vídeo fornecido. Selecione um arquivo de vídeo ou informe uma URL.", 400);
      }
      if (videoSize > MAX_VIDEO_BYTES) {
        return jsonError(`Vídeo muito grande (${(videoSize / 1024 / 1024).toFixed(1)} MB). Máximo 500 MB.`, 400);
      }

      const accessToken = await getValidAccessToken(supabaseAdmin, sessionUserId);
      if (!accessToken) {
        return jsonError("Token do TikTok não disponível. Faça login novamente.", 401);
      }

      const result = await initTikTokPublish(
        accessToken,
        mode,
        videoSize > 0 ? videoSize : null,
        videoUrl || undefined,
        title,
      );

      if (result._error) {
        return jsonError(result._error, 400, { details: result._details, triedDirect: result.triedDirect, privacyUsed: result.privacyUsed });
      }

      return new Response(JSON.stringify({
        publish_id: result.publish_id,
        upload_url: result.upload_url,
        chunk_size: result.chunkSize,
        total_chunk_count: result.totalChunkCount,
        mode,
        privacy_used: result.privacyUsed,
        creator_username: result.creatorUsername || null,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Modo 3 (legado): multipart/form-data ou x-www-form-urlencoded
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

    const mode: "draft" | "direct" = publishMode === "direct" ? "direct" : "draft";

    const result = await initTikTokPublish(
      accessToken,
      mode,
      videoFile ? videoFile.size : null,
      videoUrl || undefined,
      title,
    );

    if (result._error) {
      return jsonError(result._error, 400, { details: result._details, triedDirect: result.triedDirect, privacyUsed: result.privacyUsed });
    }

    const { publish_id, upload_url, chunkSize, totalChunkCount } = result;

    // FILE_UPLOAD em stream direto por fatia (evita duplicar o arquivo em arrayBuffer)
    if (videoFile) {
      if (!upload_url) {
        return jsonError("TikTok não retornou upload_url para envio do vídeo.", 502, { publish_id });
      }
      const totalBytes = videoFile.size;
      const chunks = Math.max(1, totalChunkCount);
      const mimeType = videoFile.type && videoFile.type.startsWith("video/") ? videoFile.type : "video/mp4";

      console.log("[tiktok-publish] Enviando vídeo em stream para upload_url, tamanho:", totalBytes, "chunks:", chunks);

      for (let i = 0; i < chunks; i++) {
        const start = i * chunkSize;
        const end = i === chunks - 1 ? totalBytes : Math.min(totalBytes, (i + 1) * chunkSize);
        const slice = videoFile.slice(start, end);

        const uploadRes = await fetch(upload_url, {
          method: "PUT",
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(slice.size),
            "Content-Range": `bytes ${start}-${end - 1}/${totalBytes}`,
          },
          body: slice.stream(),
        });

        if (!uploadRes.ok) {
          const errText = await uploadRes.text().catch(() => "");
          console.error(`[tiktok-publish] Erro ao enviar chunk ${i + 1}/${chunks}:`, uploadRes.status, errText);
          return jsonError("Falha ao enviar o vídeo para o TikTok", 502, { details: errText, publish_id });
        }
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
