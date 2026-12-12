import { useEffect, useState, useCallback } from "react";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export function useProfiles() {
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const supabase = createClient(supabaseUrl, supabaseAnonKey);

  // Carrega o perfil do usuário logado
  const fetchProfile = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setProfile(null); setLoading(false); return; }

    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();

    if (error && error.code !== "PGRST116") {
      console.error("[profiles] fetch error:", error);
    }
    setProfile(data || null);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    fetchProfile();

    // Escuta mudanças de auth para recarregar o perfil
    const { data: subscription } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        fetchProfile();
      }
    });
    return () => subscription?.unsubscribe?.();
  }, [supabase, fetchProfile]);

  // Salva preferências visuais do usuário
  const savePreferences = useCallback(async (prefs: Record<string, any>) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { error } = await supabase
      .from("profiles")
      .upsert({
        id: user.id,
        preferences: prefs,
        updated_at: new Date().toISOString(),
      }, { onConflict: "id" });

    if (error) {
      console.error("[profiles] save error:", error);
      return false;
    }
    setProfile(prev => prev ? { ...prev, preferences: prefs } : null);
    return true;
  }, [supabase]);

  return { profile, loading, savePreferences };
}
