// Edge Function: tiktok-callback (legada, mantida por compatibilidade)
// O fluxo OAuth completo vive em `tiktok-auth` (login + callback no mesmo endpoint).
// Esta função apenas encaminha para lá, preservando code/state/erro do TikTok.
// A URI registada no TikTok Developer Portal deve ser:
// https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const target = new URL("https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth");
  url.searchParams.forEach((value, key) => target.searchParams.set(key, value));

  return Response.redirect(target.toString(), 302);
});
