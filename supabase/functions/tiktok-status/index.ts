// Edge Function: tiktok-status
// Devolve apenas se o utilizador tem token TikTok válido guardado: { connected, expires_at }
// Nunca expõe o access_token/refresh_token ao cliente.
// A tabela tiktok_tokens é server-only (sem GRANT para anon/authenticated);
// o frontend chama esta função com o JWT da sessão Supabase.

import { serve } from "https://deno.land/std@0.176.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SVR_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SVR_ROLE_KEY");

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!SUPABASE_URL || !SVR_ROLE_KEY) {
      return new Response(JSON.stringify({ error: "Servidor não configurado" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const bearerToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!bearerToken) {
      return new Response(JSON.stringify({ error: "Sessão em falta. Entra com o TikTok novamente." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SVR_ROLE_KEY, {
      auth: { persistSession: false },
    });

    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(bearerToken);
    if (authErr || !authData?.user) {
      return new Response(JSON.stringify({ error: "Sessão inválida. Entra com o TikTok novamente." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: tokenRow, error: tokenErr } = await supabaseAdmin
      .from("tiktok_tokens")
      .select("access_token, expires_at")
      .eq("user_id", authData.user.id)
      .maybeSingle();

    if (tokenErr) {
      console.error("[tiktok-status] ERROR ao ler tiktok_tokens:", tokenErr);
      return new Response(JSON.stringify({ error: "Falha ao verificar a ligação TikTok" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      connected: Boolean(tokenRow?.access_token),
      expires_at: tokenRow?.expires_at ?? null,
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
