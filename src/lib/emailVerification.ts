import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isValidEmail } from "./exportQuota";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || "";
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || "";

let verifierClient: SupabaseClient | null = null;

function getEmailVerifierClient(): SupabaseClient | null {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  if (!verifierClient) {
    // Isolated storageKey ensures email verification never overwrites the TikTok Supabase session
    verifierClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storageKey: "audeox_email_verify_auth",
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return verifierClient;
}

export function isEmailAuthConfigured(): boolean {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

function mapSupabaseEmailError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("rate limit") || m.includes("security purposes")) {
    return "Muitas tentativas seguidas. Aguarda alguns segundos antes de tentar novamente.";
  }
  if (m.includes("invalid") && m.includes("email")) {
    return "O endereço de e-mail informado não é válido.";
  }
  if (m.includes("expired") || m.includes("otp") || m.includes("token")) {
    return "Código inválido ou expirado. Solicita um novo e-mail de confirmação.";
  }
  return message;
}

export async function sendEmailConfirmation(email: string): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    return { ok: false, error: "Insere um endereço de e-mail válido." };
  }

  const client = getEmailVerifierClient();
  if (!client) {
    return {
      ok: false,
      error: "Configuração do Supabase em falta para enviar o e-mail de confirmação.",
    };
  }

  const redirectUrl = `${window.location.origin}/?unlock_email=1&verify_email=${encodeURIComponent(cleanEmail)}`;
  const { error } = await client.auth.signInWithOtp({
    email: cleanEmail,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: redirectUrl,
    },
  });

  if (error) {
    return { ok: false, error: mapSupabaseEmailError(error.message) };
  }
  return { ok: true };
}

export async function verifyEmailCode(
  email: string,
  code: string
): Promise<{ ok: boolean; verifiedEmail?: string; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanCode = code.trim().replace(/\s+/g, "");
  if (!isValidEmail(cleanEmail)) {
    return { ok: false, error: "Endereço de e-mail inválido." };
  }
  if (cleanCode.length < 6) {
    return { ok: false, error: "Insere o código de confirmação recebido no teu e-mail." };
  }

  const client = getEmailVerifierClient();
  if (!client) {
    return {
      ok: false,
      error: "Configuração do Supabase em falta para validar o código.",
    };
  }

  const types: Array<"email" | "signup" | "magiclink"> = ["email", "signup", "magiclink"];
  let lastError = "Código inválido ou expirado.";

  for (const type of types) {
    const { data, error } = await client.auth.verifyOtp({
      email: cleanEmail,
      token: cleanCode,
      type,
    });
    if (!error && data?.user?.email) {
      const confirmed = data.user.email.trim().toLowerCase();
      await client.auth.signOut().catch(() => {});
      return { ok: true, verifiedEmail: confirmed };
    }
    if (error?.message) {
      lastError = mapSupabaseEmailError(error.message);
    }
  }

  return { ok: false, error: lastError };
}

export async function consumeEmailConfirmationRedirect(
  search: string,
  hash: string
): Promise<{ handled: boolean; verifiedEmail?: string; error?: string }> {
  const searchParams = new URLSearchParams(search);
  const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
  const isUnlockEmail = searchParams.get("unlock_email") === "1";

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash") || hashParams.get("token_hash");
  const accessToken = hashParams.get("access_token") || searchParams.get("access_token");
  const otpType = (searchParams.get("type") || hashParams.get("type") || "email") as
    | "email"
    | "signup"
    | "magiclink";
  const urlError = searchParams.get("error_description") || hashParams.get("error_description");

  if (!isUnlockEmail) {
    return { handled: false };
  }

  const clearUrl = () => {
    window.history.replaceState({}, document.title, "/");
  };

  if (urlError) {
    clearUrl();
    return { handled: true, error: mapSupabaseEmailError(urlError) };
  }

  const client = getEmailVerifierClient();
  if (!client) {
    clearUrl();
    return { handled: true, error: "Supabase não configurado para confirmar o link de e-mail." };
  }

  try {
    if (accessToken) {
      const { data, error } = await client.auth.getUser(accessToken);
      clearUrl();
      await client.auth.signOut().catch(() => {});
      if (error || !data?.user?.email) {
        return { handled: true, error: "Link de confirmação inválido ou expirado." };
      }
      return { handled: true, verifiedEmail: data.user.email.trim().toLowerCase() };
    }

    if (tokenHash) {
      const { data, error } = await client.auth.verifyOtp({
        token_hash: tokenHash,
        type: otpType,
      });
      clearUrl();
      await client.auth.signOut().catch(() => {});
      if (error || !data?.user?.email) {
        return { handled: true, error: "Link de confirmação inválido ou expirado." };
      }
      return { handled: true, verifiedEmail: data.user.email.trim().toLowerCase() };
    }

    if (code) {
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      clearUrl();
      await client.auth.signOut().catch(() => {});
      if (error || !data?.user?.email) {
        return { handled: true, error: "Link de confirmação expirado. Solicita um novo e-mail." };
      }
      return { handled: true, verifiedEmail: data.user.email.trim().toLowerCase() };
    }

    clearUrl();
    return { handled: true, error: "Não foi possível validar o link de confirmação de e-mail." };
  } catch {
    clearUrl();
    return { handled: true, error: "Erro ao confirmar o endereço de e-mail." };
  }
}
