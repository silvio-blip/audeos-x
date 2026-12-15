import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

function createMockSupabase(): SupabaseClient {
  console.warn("[AI Studio] Supabase env vars not configured — using in-memory mock");

  const emptyQuery = () => {
    const result = { data: null, error: null };
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      order: () => chain,
      limit: () => chain,
      single: async () => result,
      maybeSingle: async () => result,
      upsert: async () => ({ data: null, error: null }),
      insert: async () => ({ data: null, error: null }),
      update: () => chain,
      delete: () => chain,
      then: (resolve: (val: typeof result) => any) => Promise.resolve(result).then(resolve),
    };
    return chain;
  };

  return {
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      setSession: async () => ({ data: { session: null, user: null }, error: null }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: () => emptyQuery(),
  } as unknown as SupabaseClient;
}

// Cliente Supabase singleton para evitar múltiplas instâncias (Multiple GoTrueClient instances warning)
let supabaseInstance: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!supabaseInstance) {
    if (supabaseUrl && supabaseAnonKey) {
      supabaseInstance = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      });
    } else {
      supabaseInstance = createMockSupabase();
    }
  }
  return supabaseInstance;
}

export const supabase = getSupabase();
