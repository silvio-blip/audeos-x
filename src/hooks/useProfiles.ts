import { useEffect, useState, useCallback, useRef } from "react";
import { getSupabase } from "../lib/supabase";

export interface UserProfile {
  id: string;
  preferences?: Record<string, any>;
  updated_at?: string;
}

export function useProfiles() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const saveTimerRef = useRef<number | null>(null);

  const supabase = getSupabase();

  const fetchProfile = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setProfile(null);
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .maybeSingle();

    if (error && error.code !== "PGRST116") {
      console.error("[profiles] fetch error:", error);
    }
    setProfile((data as UserProfile | null) || null);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void fetchProfile();

    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        void fetchProfile();
      }
    });
    return () => {
      data?.subscription?.unsubscribe?.();
    };
  }, [supabase, fetchProfile]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  // Debounced preference persistence so dragging sliders never floods network requests
  const savePreferences = useCallback((prefs: Record<string, any>) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase
        .from("profiles")
        .upsert(
          {
            id: user.id,
            preferences: prefs,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );

      if (error) {
        console.error("[profiles] save error:", error);
        return;
      }
      setProfile((prev) => (prev ? { ...prev, preferences: prefs } : null));
    }, 600);
  }, [supabase]);

  return { profile, loading, savePreferences };
}
