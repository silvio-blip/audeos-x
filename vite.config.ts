import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const TIKTOK_URL_REGEX =
  /^(https?:\/\/(?:www\.)?(?:tiktok\.com\/@[\w.]+\/video\/\d+|vm\.tiktok\.com\/[\w-]+|vt\.tiktok\.com\/[\w-]+|tiktok\.com\/t\/[\w-]+|tiktok\.com\/v\/\d+)).*$/;

const TIKWM_API = "https://www.tikwm.com/api/";
const FETCH_TIMEOUT_MS = 20000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function respond(res: any, status: number, body: object): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end(JSON.stringify(body));
}

const tiktokAudioProxy = async (req: any, res: any): Promise<boolean> => {
  if (req.url !== "/api/tiktok-audio" || (req.method !== "POST" && req.method !== "OPTIONS")) {
    return false;
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return true;
  }

  let body = "";
  try {
    for await (const chunk of req as unknown as AsyncIterable<Buffer | string>) {
      body += typeof chunk === "string" ? chunk : chunk.toString();
    }
  } catch {
    respond(res, 400, { error: "Corpo da requisição inválido" });
    return true;
  }

  let parsed: { url?: string };
  try {
    parsed = JSON.parse(body);
  } catch {
    respond(res, 400, { error: "Requisição inválida" });
    return true;
  }

  const { url } = parsed;
  if (!url || typeof url !== "string" || !TIKTOK_URL_REGEX.test(url)) {
    respond(res, 400, { error: "URL do TikTok inválida" });
    return true;
  }

  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  try {
    // 1) Pergunta à API pública do TikWM os metadados e a URL direta do áudio
    const tikwmUrl = `${TIKWM_API}?url=${encodeURIComponent(url)}`;
    let tikwmRes: Response;
    try {
      tikwmRes = await withTimeout(
        fetch(tikwmUrl, {
          headers: {
            "User-Agent": ua,
            Accept: "application/json",
          },
          redirect: "follow",
        }),
        FETCH_TIMEOUT_MS
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      console.error("[tiktok-api] TikWM fetch exception:", message);
      const isTimeout = message === "timeout";
      respond(res, isTimeout ? 504 : 502, {
        error: isTimeout
          ? "A API do TikTok demorou demasiado a responder. Tenta novamente."
          : "Erro ao contactar a API do TikTok.",
      });
      return true;
    }

    if (!tikwmRes.ok) {
      console.error("[tiktok-api] TikWM fetch failed:", tikwmRes.status);
      respond(res, tikwmRes.status, { error: "Falha ao aceder à API do TikTok" });
      return true;
    }

    let tikwmData: any;
    try {
      tikwmData = await tikwmRes.json();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      console.error("[tiktok-api] TikWM JSON parse exception:", message);
      respond(res, 502, { error: "Erro ao processar resposta da API do TikTok." });
      return true;
    }

    if (!tikwmData || tikwmData.code !== 0 || !tikwmData.data) {
      const msg = tikwmData?.msg || "API do TikTok não retornou dados válidos";
      console.error("[tiktok-api] TikWM API error:", msg);
      respond(res, 422, { error: "Não foi possível extrair o áudio desta ligação do TikTok." });
      return true;
    }

    const musicUrl = tikwmData.data?.music;
    if (!musicUrl || typeof musicUrl !== "string" || !musicUrl.startsWith("http")) {
      console.error("[tiktok-api] TikWM missing music URL");
      respond(res, 422, { error: "Não foi possível encontrar o áudio neste vídeo do TikTok." });
      return true;
    }

    // 2) Faz fetch do áudio no servidor e devolve o stream com CORS
    let audioRes: Response;
    try {
      audioRes = await withTimeout(
        fetch(musicUrl, {
          headers: {
            "User-Agent": ua,
            Referer: "https://www.tiktok.com/",
            Accept: "*/*",
          },
          redirect: "follow",
        }),
        FETCH_TIMEOUT_MS
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      console.error("[tiktok-api] Audio fetch exception:", message);
      const isTimeout = message === "timeout";
      respond(res, isTimeout ? 504 : 502, {
        error: isTimeout
          ? "O áudio demorou demasiado a descarregar. Tenta novamente."
          : "Erro ao descarregar o áudio.",
      });
      return true;
    }

    if (!audioRes.ok) {
      console.error("[tiktok-api] Audio fetch failed:", audioRes.status);
      respond(res, audioRes.status, { error: "Falha ao descarregar o áudio do TikTok." });
      return true;
    }

    if (res.writableEnded) return true;
    res.statusCode = 200;
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Type");

    const bodyStream = audioRes.body;
    if (bodyStream === null) {
      respond(res, 500, { error: "Sem dados de áudio." });
      return true;
    }

    try {
      const reader = bodyStream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (res.writableEnded) break;
        res.write(value!);
      }
      if (!res.writableEnded) res.end();
    } catch {
      if (!res.writableEnded) res.end();
    }
    return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro interno";
    console.error("[tiktok-api] unexpected error:", message);
    if (!res.writableEnded) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(JSON.stringify({ error: "Erro interno do servidor." }));
    }
    return true;
  }
};

const tiktokApiPlugin: Plugin = {
  name: "tiktok-api",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const handled = await tiktokAudioProxy(req, res);
      if (!handled) next();
    });
  },
};

export default defineConfig(({ mode: _mode }) => ({
  plugins: [react(), tiktokApiPlugin],
  publicDir: "./static",
  base: "/",
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
}));
