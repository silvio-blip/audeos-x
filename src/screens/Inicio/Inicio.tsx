import React, { ChangeEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useVisualizer } from "../../hooks/useVisualizer";
import { useProfiles } from "../../hooks/useProfiles";
import { getSupabase } from "../../lib/supabase";
import { cn } from "../../components/ui/MorfControls";
import { AuthBar, type AuthUser } from "../../components/Sidebar/AuthBar";
import { FilesSection } from "../../components/Sidebar/FilesSection";
import { TransportSection } from "../../components/Sidebar/TransportSection";
import { VisualSection } from "../../components/Sidebar/VisualSection";
import { FrequencySection } from "../../components/Sidebar/FrequencySection";
import { ExportSection, type AutoPublishStatus, type EnsureExportResult } from "../../components/Sidebar/ExportSection";
import { ProfileSection, type ProfileInfo } from "../../components/Sidebar/ProfileSection";
import { UnlockModal } from "../../components/UnlockModal";
import { TikTokIcon } from "../../components/icons/TikTokIcon";
import type { ExportedVideoItem } from "../../components/TikTokExport";
import {
  MAX_FREE_EXPORTS,
  getRemainingExports,
  hasVerifiedIdentity,
  isExportUnlimited,
  loadExportQuota,
  mergeQuotaWithRemote,
  saveExportQuota,
  type ExportQuotaState,
} from "../../lib/exportQuota";
import { consumeEmailConfirmationRedirect } from "../../lib/emailVerification";

const STORAGE_USER_KEY = "audeox_tiktok_user";
const STORAGE_PROFILE_INFO_KEY = "audeox_profile_info";
const STORAGE_AUTO_PUB_KEY = "audeox_auto_publish";
const STORAGE_PUB_MODE_KEY = "audeox_publish_mode";

type SectionId = "files" | "transport" | "visual" | "frequency" | "export";
type RailSectionId = SectionId | "account";
type SidebarMode = "expanded" | "rail" | "profile";

const AUDIO_MAX_BYTES = 200 * 1024 * 1024;
const IMAGE_MAX_BYTES = 50 * 1024 * 1024;
const AUDIO_EXTS = [".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".mov", ".webm", ".m4v", ".mkv"];
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp"];

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

const RailIcon = ({ children }: { children: React.ReactNode }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="22"
    height="22"
  >
    {children}
  </svg>
);

const SECTIONS: Array<{ id: SectionId; label: string; icon: React.ReactNode }> = [
  {
    id: "files",
    label: "Ficheiros",
    icon: (
      <RailIcon>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </RailIcon>
    ),
  },
  {
    id: "transport",
    label: "Transporte",
    icon: (
      <RailIcon>
        <circle cx="12" cy="12" r="9" />
        <path d="M10 8l6 4-6 4z" fill="currentColor" stroke="none" />
      </RailIcon>
    ),
  },
  {
    id: "visual",
    label: "Modo Visual",
    icon: (
      <RailIcon>
        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </RailIcon>
    ),
  },
  {
    id: "frequency",
    label: "Frequências",
    icon: (
      <RailIcon>
        <path d="M6 20v-7M12 20V4M18 20v-11" />
      </RailIcon>
    ),
  },
  {
    id: "export",
    label: "Exportar Vídeo",
    icon: (
      <RailIcon>
        <path d="M12 3v11m0 0l-4-4m4 4l4-4" />
        <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </RailIcon>
    ),
  },
];

export const Inicio = (): JSX.Element => {
  const {
    play,
    stop,
    loadAudio,
    loadImage,
    clearImage,
    setMode,
    setPalette,
    setCustomColors,
    setSensitivity,
    setBars,
    setBrightness,
    setPulse,
    setCenterSize,
    setRotationSpeed,
    setBgDim,
    setParticles,
    setParticleCount,
    setParticleReactivity,
    setParticleStyle,
    setRing,
    setGlow,
    setMirror,
    setShowTimer,
    setTimerPosition,
    exportState,
    startExport,
    cancelExport,
    audioState,
    setLoop,
    setVolume,
    setPreviewPaused,
    subscribeLevels,
    subscribeCurrentTime,
    canvasRef,
    visualState,
  } = useVisualizer();

  const location = useLocation();
  const clientSupabase = getSupabase();
  const { profile, savePreferences } = useProfiles();

  const [user, setUser] = useState<AuthUser | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_USER_KEY);
      return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  });
  const [authLoading, setAuthLoading] = useState(false);
  const [autoPublishTikTok, setAutoPublishTikTok] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_AUTO_PUB_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [publishMode, setPublishMode] = useState<"draft" | "direct">(() => {
    try {
      return localStorage.getItem(STORAGE_PUB_MODE_KEY) === "direct" ? "direct" : "draft";
    } catch {
      return "draft";
    }
  });
  const [autoPublishStatus, setAutoPublishStatus] = useState<AutoPublishStatus>({ state: "idle" });
  const [tiktokConnected, setTiktokConnected] = useState<boolean | null>(null);
  const [exportedVideos, setExportedVideos] = useState<ExportedVideoItem[]>([]);
  const [selectedExportId, setSelectedExportId] = useState<string | null>(null);
  const exportedVideosRef = useRef<ExportedVideoItem[]>([]);
  exportedVideosRef.current = exportedVideos;

  useEffect(() => {
    return () => {
      exportedVideosRef.current.forEach((v) => URL.revokeObjectURL(v.url));
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AUTO_PUB_KEY, autoPublishTikTok ? "1" : "0");
    } catch {
      /* noop */
    }
  }, [autoPublishTikTok]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PUB_MODE_KEY, publishMode);
    } catch {
      /* noop */
    }
  }, [publishMode]);

  const selectedExportedVideo = useMemo(
    () => exportedVideos.find((v) => v.id === selectedExportId) ?? exportedVideos[0] ?? null,
    [exportedVideos, selectedExportId]
  );

  const [fileMeta, setFileMeta] = useState<{
    audio?: { name: string; size: number };
    image?: { name: string; size: number };
  }>({});
  const [hasImage, setHasImage] = useState(false);
  const [loadingFile, setLoadingFile] = useState<"audio" | "image" | null>(null);
  const [fileError, setFileError] = useState<{ audio?: string; image?: string }>({});
  const [resolution, setResolution] = useState("1080x1920");
  const [fps, setFps] = useState(30);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("expanded");
  const [activeSection, setActiveSection] = useState<RailSectionId | null>(null);
  const [hoverSection, setHoverSection] = useState<RailSectionId | null>(null);
  const hoverTimeoutRef = useRef<number | undefined>(undefined);
  const [profileInfo, setProfileInfo] = useState<ProfileInfo>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PROFILE_INFO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ProfileInfo>;
        return {
          fullName: parsed.fullName || "",
          email: parsed.email || "",
          phone: parsed.phone || "",
          handle: parsed.handle || "",
          bio: parsed.bio || "",
        };
      }
    } catch {
      /* noop */
    }
    return { fullName: "", email: "", phone: "", handle: "", bio: "" };
  });
  const [colorA, setColorA] = useState("#00f5d4");
  const [colorB, setColorB] = useState("#7b2ff7");
  const [volume, setVolumeLocal] = useState(90);
  const [exportQuota, setExportQuota] = useState<ExportQuotaState>(() => loadExportQuota());
  const exportQuotaRef = useRef<ExportQuotaState>(exportQuota);
  exportQuotaRef.current = exportQuota;
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockNotice, setUnlockNotice] = useState<string | null>(null);

  useEffect(() => {
    saveExportQuota(exportQuota);
  }, [exportQuota]);

  // Check stored TikTok token
  useEffect(() => {
    if (!user) {
      setTiktokConnected(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await clientSupabase
        .from("tiktok_tokens")
        .select("access_token")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!cancelled) setTiktokConnected(Boolean((data as { access_token?: string } | null)?.access_token));
    })();
    return () => {
      cancelled = true;
    };
  }, [user, clientSupabase]);

  // Apply saved preferences on profile load
  useEffect(() => {
    if (profile?.preferences && typeof profile.preferences === "object") {
      const p = profile.preferences;
      if (p.mode) setMode(p.mode);
      if (p.palette) setPalette(p.palette);
      if (p.customColorA && p.customColorB) {
        setColorA(p.customColorA);
        setColorB(p.customColorB);
        setCustomColors(p.customColorA, p.customColorB);
      }
      if (p.sensitivity !== undefined) setSensitivity(p.sensitivity);
      if (p.bars !== undefined) setBars(p.bars);
      if (p.brightness !== undefined) setBrightness(p.brightness);
      if (p.pulse !== undefined) setPulse(p.pulse);
      if (p.centerSize !== undefined) setCenterSize(p.centerSize);
      if (p.rotationSpeed !== undefined) setRotationSpeed(p.rotationSpeed);
      if (p.bgDim !== undefined) setBgDim(p.bgDim);
      if (p.particles !== undefined) setParticles(p.particles);
      if (p.particleCount !== undefined) setParticleCount(p.particleCount);
      if (p.particleReactivity !== undefined) setParticleReactivity(p.particleReactivity);
      if (p.particleStyle) setParticleStyle(p.particleStyle);
      if (p.ring !== undefined) setRing(p.ring);
      if (p.glow !== undefined) setGlow(p.glow);
      if (p.mirror !== undefined) setMirror(p.mirror);
      if (p.showTimer !== undefined) setShowTimer(p.showTimer);
      if (p.timerPosition) setTimerPosition(p.timerPosition);
      if (p.accountInfo && typeof p.accountInfo === "object") {
        const ai = p.accountInfo as Partial<ProfileInfo>;
        setProfileInfo((prev) => ({
          fullName: ai.fullName ?? prev.fullName,
          email: ai.email ?? prev.email,
          phone: ai.phone ?? prev.phone,
          handle: ai.handle ?? prev.handle,
          bio: ai.bio ?? prev.bio,
        }));
      }
      if (p.exportQuota && typeof p.exportQuota === "object") {
        setExportQuota((prev) =>
          mergeQuotaWithRemote(prev, p.exportQuota as Partial<ExportQuotaState>, Boolean(user))
        );
      }
    }
  }, [
    profile,
    user,
    setMode,
    setPalette,
    setCustomColors,
    setSensitivity,
    setBars,
    setBrightness,
    setPulse,
    setCenterSize,
    setRotationSpeed,
    setBgDim,
    setParticles,
    setParticleCount,
    setParticleReactivity,
    setParticleStyle,
    setRing,
    setGlow,
    setMirror,
    setShowTimer,
    setTimerPosition,
  ]);

  // Persist preferences when visual state, profileInfo or exportQuota changes (debounced inside useProfiles)
  const prefsKeyRef = useRef<string>("");
  useEffect(() => {
    if (!user) return;
    const payload = {
      ...(visualState as unknown as Record<string, unknown>),
      accountInfo: profileInfo,
      exportQuota,
    };
    const key = JSON.stringify(payload);
    if (prefsKeyRef.current === key) return;
    prefsKeyRef.current = key;
    savePreferences(payload);
  }, [user, visualState, profileInfo, exportQuota, savePreferences]);

  // Handle e-mail confirmation redirect (?unlock_email=1) separately without touching TikTok session
  useEffect(() => {
    let active = true;
    void consumeEmailConfirmationRedirect(location.search, location.hash).then(async (res) => {
      if (!active || !res.handled) return;
      if (res.error) {
        setUnlockNotice(res.error);
        setUnlockModalOpen(true);
        return;
      }
      if (res.verifiedEmail) {
        const cur = exportQuotaRef.current;
        const cleanName = cur.fullName.trim() || user?.display_name || "";
        const cleanPhone = cur.phone.trim();
        const readyToUnlock = Boolean(user) && cleanName.length >= 2 && cleanPhone.length >= 7;
        const nextQuota: ExportQuotaState = {
          ...cur,
          fullName: cleanName,
          emailVerified: true,
          verifiedEmail: res.verifiedEmail,
          unlocked: readyToUnlock ? true : cur.unlocked,
          unlockedAt: readyToUnlock ? cur.unlockedAt || new Date().toISOString() : cur.unlockedAt,
          pendingUnlockAfterTikTok: !readyToUnlock,
        };
        setExportQuota(nextQuota);
        saveExportQuota(nextQuota);
        setProfileInfo((prev) => {
          const nextInfo = {
            ...prev,
            fullName: cleanName || prev.fullName,
            email: res.verifiedEmail!,
            phone: cleanPhone || prev.phone,
          };
          try {
            localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
          } catch {
            /* noop */
          }
          return nextInfo;
        });
        setUnlockNotice(
          readyToUnlock
            ? "E-mail confirmado e acesso ilimitado desbloqueado."
            : "E-mail confirmado. Conecta a tua conta TikTok para concluir o desbloqueio."
        );
        setUnlockModalOpen(true);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle TikTok OAuth callback & session restore
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const isUnlockEmailRedirect = searchParams.get("unlock_email") === "1";
    const getParam = (k: string) => searchParams.get(k) ?? hashParams.get(k);

    const accessToken = isUnlockEmailRedirect ? null : getParam("access_token");
    const refreshToken = isUnlockEmailRedirect ? null : getParam("refresh_token");
    const error = isUnlockEmailRedirect ? null : getParam("error");
    const paramUserId = isUnlockEmailRedirect ? null : getParam("user_id");

    if (error) {
      console.error("[auth] callback error:", error);
      setAuthLoading(false);
      return;
    }

    const finalizePendingUnlockForUser = async (authUser: AuthUser) => {
      const cur = exportQuotaRef.current;
      if (!cur.pendingUnlockAfterTikTok || !hasVerifiedIdentity(cur)) return;

      const unlockedQuota: ExportQuotaState = {
        ...cur,
        unlocked: true,
        pendingUnlockAfterTikTok: false,
        unlockedAt: cur.unlockedAt || new Date().toISOString(),
      };
      setExportQuota(unlockedQuota);
      saveExportQuota(unlockedQuota);

      const nextProfile: ProfileInfo = {
        fullName: cur.fullName.trim() || authUser.display_name,
        email: cur.verifiedEmail,
        phone: cur.phone.trim(),
        handle: profileInfo.handle,
        bio: profileInfo.bio,
      };
      setProfileInfo(nextProfile);
      try {
        localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextProfile));
      } catch {
        /* noop */
      }

      const payload = {
        ...(visualState as unknown as Record<string, unknown>),
        accountInfo: nextProfile,
        exportQuota: unlockedQuota,
      };
      savePreferences(payload);
      await clientSupabase.from("profiles").upsert(
        {
          id: authUser.id,
          display_name: nextProfile.fullName || authUser.display_name,
          preferences: payload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
      setUnlockModalOpen(false);
    };

    const saveAuthUser = (u: AuthUser) => {
      setUser(u);
      try {
        localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(u));
      } catch {
        /* noop */
      }
      void finalizePendingUnlockForUser(u);
    };

    const extractUser = (u: any): AuthUser => ({
      id: u.id,
      display_name: u.user_metadata?.display_name || "Usuário TikTok",
      avatar_url: u.user_metadata?.avatar_url || "",
      provider: u.user_metadata?.provider || "tiktok",
      email_is_synthetic: u.user_metadata?.email_is_synthetic === true,
    });

    const fallbackUserFromParams = (): AuthUser | null => {
      if (!paramUserId) return null;
      return {
        id: paramUserId,
        display_name: getParam("display_name") || "Usuário TikTok",
        avatar_url: getParam("avatar_url") || "",
        provider: getParam("provider") || "tiktok",
        email_is_synthetic: getParam("email_is_synthetic") === "true",
      };
    };

    if (accessToken || paramUserId) {
      setAuthLoading(true);
      const restore = accessToken
        ? clientSupabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken || "" })
        : Promise.resolve({ data: { session: null }, error: null } as any);

      restore
        .then(async ({ data, error: sessionError }: any) => {
          if (sessionError) {
            console.error("[auth] setSession error:", sessionError);
            const { data: sessionData } = await clientSupabase.auth.getSession();
            if (sessionData?.session?.user) {
              saveAuthUser(extractUser(sessionData.session.user));
              return;
            }
          }
          if (data?.session?.user) {
            saveAuthUser(extractUser(data.session.user));
          } else {
            const fb = fallbackUserFromParams();
            if (fb) saveAuthUser(fb);
          }
          window.history.replaceState({}, document.title, "/");
        })
        .finally(() => setAuthLoading(false));
    } else {
      clientSupabase.auth.getSession().then(({ data }) => {
        if (data?.session?.user) {
          saveAuthUser(extractUser(data.session.user));
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loginWithTikTok = useCallback(() => {
    const frontendUrl = window.location.origin;
    const authUrl = `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth?frontend_url=${encodeURIComponent(
      frontendUrl
    )}`;
    window.location.href = authUrl;
  }, []);

  const logout = useCallback(async () => {
    await clientSupabase.auth.signOut();
    setUser(null);
    setTiktokConnected(null);
    setSidebarMode((prev) => (prev === "profile" ? "expanded" : prev));
    try {
      localStorage.removeItem(STORAGE_USER_KEY);
    } catch {
      /* noop */
    }
  }, [clientSupabase]);

  const handleSaveProfileInfo = useCallback(
    async (nextInfo: ProfileInfo) => {
      setProfileInfo(nextInfo);
      try {
        localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
      } catch {
        /* noop */
      }
      const nextQuota: ExportQuotaState = {
        ...exportQuotaRef.current,
        fullName: nextInfo.fullName || exportQuotaRef.current.fullName,
        phone: nextInfo.phone || exportQuotaRef.current.phone,
      };
      setExportQuota(nextQuota);
      saveExportQuota(nextQuota);

      if (user) {
        const updatedUser: AuthUser = {
          ...user,
          display_name: nextInfo.fullName || user.display_name,
        };
        setUser(updatedUser);
        try {
          localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(updatedUser));
        } catch {
          /* noop */
        }
        const payload = {
          ...(visualState as unknown as Record<string, unknown>),
          accountInfo: nextInfo,
          exportQuota: nextQuota,
        };
        savePreferences(payload);
        await clientSupabase
          .from("profiles")
          .upsert(
            {
              id: user.id,
              display_name: nextInfo.fullName || user.display_name,
              preferences: payload,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" }
          );
      }
    },
    [user, visualState, savePreferences, clientSupabase]
  );

  const handleUpdateQuotaDraft = useCallback((patch: Partial<ExportQuotaState>) => {
    setExportQuota((prev) => {
      const next = { ...prev, ...patch };
      saveExportQuota(next);
      return next;
    });
  }, []);

  const handleUnlockEmailConfirmed = useCallback(
    (payload: { fullName: string; phone: string; verifiedEmail: string }) => {
      const nextQuota: ExportQuotaState = {
        ...exportQuotaRef.current,
        fullName: payload.fullName,
        phone: payload.phone,
        verifiedEmail: payload.verifiedEmail,
        emailVerified: true,
        pendingUnlockAfterTikTok: !user,
      };
      setExportQuota(nextQuota);
      saveExportQuota(nextQuota);
      setProfileInfo((prev) => {
        const nextInfo = {
          ...prev,
          fullName: payload.fullName || prev.fullName,
          phone: payload.phone || prev.phone,
          email: payload.verifiedEmail,
        };
        try {
          localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
        } catch {
          /* noop */
        }
        return nextInfo;
      });
    },
    [user]
  );

  const handleFinalizeUnlock = useCallback(
    async (payload: { fullName: string; phone: string; verifiedEmail: string }) => {
      const unlockedQuota: ExportQuotaState = {
        ...exportQuotaRef.current,
        fullName: payload.fullName,
        phone: payload.phone,
        verifiedEmail: payload.verifiedEmail,
        emailVerified: true,
        unlocked: Boolean(user),
        unlockedAt: new Date().toISOString(),
        pendingUnlockAfterTikTok: !user,
      };
      setExportQuota(unlockedQuota);
      saveExportQuota(unlockedQuota);

      const nextInfo: ProfileInfo = {
        ...profileInfo,
        fullName: payload.fullName,
        phone: payload.phone,
        email: payload.verifiedEmail,
      };
      setProfileInfo(nextInfo);
      try {
        localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
      } catch {
        /* noop */
      }

      if (user) {
        const updatedUser: AuthUser = {
          ...user,
          display_name: payload.fullName || user.display_name,
        };
        setUser(updatedUser);
        try {
          localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(updatedUser));
        } catch {
          /* noop */
        }

        const prefPayload = {
          ...(visualState as unknown as Record<string, unknown>),
          accountInfo: nextInfo,
          exportQuota: unlockedQuota,
        };
        savePreferences(prefPayload);
        await clientSupabase.from("profiles").upsert(
          {
            id: user.id,
            display_name: nextInfo.fullName || user.display_name,
            preferences: prefPayload,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );
        setUnlockNotice(null);
        setUnlockModalOpen(false);
      }
    },
    [user, profileInfo, visualState, savePreferences, clientSupabase]
  );

  const handleConnectTikTokFromUnlock = useCallback(
    (payload: { fullName: string; phone: string; verifiedEmail: string }) => {
      const nextQuota: ExportQuotaState = {
        ...exportQuotaRef.current,
        fullName: payload.fullName,
        phone: payload.phone,
        verifiedEmail: payload.verifiedEmail,
        emailVerified: true,
        pendingUnlockAfterTikTok: true,
      };
      setExportQuota(nextQuota);
      saveExportQuota(nextQuota);
      setProfileInfo((prev) => {
        const nextInfo = {
          ...prev,
          fullName: payload.fullName,
          phone: payload.phone,
          email: payload.verifiedEmail,
        };
        try {
          localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
        } catch {
          /* noop */
        }
        return nextInfo;
      });
      loginWithTikTok();
    },
    [loginWithTikTok]
  );

  const isRail = sidebarMode === "rail";
  const isProfile = sidebarMode === "profile" && Boolean(user);
  const isUnlimited = isExportUnlimited(exportQuota, Boolean(user));
  const exportsRemaining = getRemainingExports(exportQuota, Boolean(user));
  const visibleSection = hoverSection ?? activeSection;

  useEffect(() => {
    setPreviewPaused(isProfile);
  }, [isProfile, setPreviewPaused]);

  useEffect(() => () => window.clearTimeout(hoverTimeoutRef.current), []);

  const cancelHoverClose = useCallback(() => window.clearTimeout(hoverTimeoutRef.current), []);
  const scheduleHoverClose = useCallback(() => {
    window.clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = window.setTimeout(() => setHoverSection(null), 150);
  }, []);
  const openSection = useCallback((id: RailSectionId) => {
    window.clearTimeout(hoverTimeoutRef.current);
    setHoverSection(id);
  }, []);
  const pinSection = useCallback((id: RailSectionId) => {
    window.clearTimeout(hoverTimeoutRef.current);
    setHoverSection(id);
    setActiveSection((current) => (current === id ? null : id));
  }, []);
  const openProfilePanel = useCallback(() => {
    window.clearTimeout(hoverTimeoutRef.current);
    setHoverSection(null);
    setActiveSection(null);
    if (!user) {
      loginWithTikTok();
      return;
    }
    setSidebarMode("profile");
  }, [user, loginWithTikTok]);
  const toggleSidebar = useCallback(() => {
    window.clearTimeout(hoverTimeoutRef.current);
    setHoverSection(null);
    setSidebarMode((prev) => {
      if (prev === "profile") {
        setActiveSection(null);
        return "expanded";
      }
      if (prev === "rail") {
        setActiveSection(null);
        return "expanded";
      }
      return "rail";
    });
  }, []);
  const closePopover = useCallback(() => {
    window.clearTimeout(hoverTimeoutRef.current);
    setHoverSection(null);
    setActiveSection(null);
  }, []);

  const acceptFile = useCallback(
    (type: "audio" | "image", file: File) => {
      const exts = type === "audio" ? AUDIO_EXTS : IMAGE_EXTS;
      const maxBytes = type === "audio" ? AUDIO_MAX_BYTES : IMAGE_MAX_BYTES;
      const maxLabel = type === "audio" ? "200 MB" : "50 MB";
      if (!exts.some((ext) => file.name.toLowerCase().endsWith(ext))) {
        setFileError((c) => ({ ...c, [type]: `Formato não suportado (${file.name})` }));
        return;
      }
      if (file.size > maxBytes) {
        setFileError((c) => ({
          ...c,
          [type]: `Ficheiro muito grande (${formatBytes(file.size)}). Máximo ${maxLabel}`,
        }));
        return;
      }
      setFileError((c) => ({ ...c, [type]: undefined }));
      setFileMeta((c) => ({ ...c, [type]: { name: file.name, size: file.size } }));
      setLoadingFile(type);

      if (type === "audio") {
        loadAudio(file).finally(() => setLoadingFile((cur) => (cur === type ? null : cur)));
      } else {
        setHasImage(true);
        loadImage(file).finally(() => setLoadingFile((cur) => (cur === type ? null : cur)));
      }
    },
    [loadAudio, loadImage]
  );

  const handleFileInput = useCallback(
    (type: "audio" | "image", event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) acceptFile(type, file);
    },
    [acceptFile]
  );

  const handleClearImage = useCallback(() => {
    clearImage();
    setHasImage(false);
    setFileMeta((c) => ({ ...c, image: undefined }));
  }, [clearImage]);

  const handleColorChange = useCallback(
    (which: "a" | "b", value: string) => {
      if (visualState.palette !== "custom") setPalette("custom");
      if (which === "a") {
        setColorA(value);
        setCustomColors(value, colorB);
      } else {
        setColorB(value);
        setCustomColors(colorA, value);
      }
    },
    [colorA, colorB, setCustomColors, setPalette, visualState.palette]
  );

  const handleVisualSliderChange = useCallback(
    (key: string, value: number) => {
      const percentKeys = new Set(["brightness", "centerSize", "bgDim"]);
      const v = percentKeys.has(key) ? value / 100 : value;
      const setters: Record<string, (val: number) => void> = {
        sensitivity: setSensitivity,
        bars: setBars,
        brightness: setBrightness,
        pulse: setPulse,
        particleCount: setParticleCount,
        particleReactivity: setParticleReactivity,
        centerSize: setCenterSize,
        rotationSpeed: setRotationSpeed,
        bgDim: setBgDim,
      };
      setters[key]?.(v);
    },
    [
      setSensitivity,
      setBars,
      setBrightness,
      setPulse,
      setParticleCount,
      setParticleReactivity,
      setCenterSize,
      setRotationSpeed,
      setBgDim,
    ]
  );

  const handleVisualOptionChange = useCallback(
    (key: string, checked: boolean) => {
      const setters: Record<string, (val: boolean) => void> = {
        particles: setParticles,
        ring: setRing,
        glow: setGlow,
        mirror: setMirror,
      };
      setters[key]?.(checked);
    },
    [setParticles, setRing, setGlow, setMirror]
  );

  const handleVolumeChange = useCallback(
    (v: number) => {
      setVolumeLocal(v);
      setVolume(v / 100);
    },
    [setVolume]
  );

  const handleToggleLoop = useCallback(() => {
    setLoop(!audioState.loop);
  }, [audioState.loop, setLoop]);

  const publishBlobToTikTok = useCallback(
    async (mode: "draft" | "direct", videoBlob: Blob): Promise<{ publishId?: string; error?: string }> => {
      if (!user) return { error: "Faça login com TikTok primeiro." };
      const { data: { session } } = await clientSupabase.auth.getSession();
      const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || "";
      const bearer = session?.access_token || anonKey;

      try {
        const ext = videoBlob.type.includes("webm") ? "webm" : "mp4";
        const formData = new FormData();
        formData.append("user_id", user.id);
        formData.append("publish_mode", mode);
        formData.append("title", `Àudeo X - ${new Date().toLocaleDateString("pt-BR")}`);
        formData.append("video", videoBlob, `audeo-x.${ext}`);

        const headers: Record<string, string> = {};
        if (bearer) headers.Authorization = `Bearer ${bearer}`;
        if (anonKey) headers.apikey = anonKey;

        const res = await fetch("https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish", {
          method: "POST",
          headers,
          body: formData,
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || (data.error && !data.publish_id)) {
          const detailMsg = data.details?.error?.message || data.details?.message || "";
          const errMsg = detailMsg ? `${data.error || "Erro TikTok"}: ${detailMsg}` : data.error || `Erro ${res.status} ao publicar no TikTok`;
          if (res.status === 401 || /token/i.test(errMsg)) {
            setTiktokConnected(false);
            return {
              error: 'Token do TikTok em falta ou expirado. Toca em "Reconectar TikTok" no topo e entra de novo.',
            };
          }
          return { error: errMsg };
        }
        setTiktokConnected(true);
        return { publishId: data.publish_id };
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : "Erro ao publicar no TikTok." };
      }
    },
    [user, clientSupabase]
  );

  const registerExportedBlob = useCallback(
    (blob: Blob): ExportedVideoItem => {
      const ext = blob.type.includes("webm") ? "webm" : "mp4";
      const baseName = fileMeta.audio?.name
        ? fileMeta.audio.name.replace(/\.[^/.]+$/, "").slice(0, 28)
        : "audeo-x";
      const now = Date.now();
      const stamp = new Date(now).toTimeString().slice(0, 5).replace(":", "");
      const item: ExportedVideoItem = {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        name: `${baseName}-${stamp}.${ext}`,
        blob,
        url: URL.createObjectURL(blob),
        size: blob.size,
        resolution,
        fps,
        createdAt: now,
      };
      setExportedVideos((prev) => {
        const next = [item, ...prev];
        if (next.length > 6) {
          const evicted = next.slice(6);
          evicted.forEach((v) => URL.revokeObjectURL(v.url));
          return next.slice(0, 6);
        }
        return next;
      });
      setSelectedExportId(item.id);
      return item;
    },
    [fileMeta.audio?.name, resolution, fps]
  );

  const openUnlockModal = useCallback((notice?: string) => {
    setUnlockNotice(notice ?? null);
    setUnlockModalOpen(true);
  }, []);

  const runExportOnly = useCallback(async (): Promise<EnsureExportResult> => {
    const unlimitedNow = isExportUnlimited(exportQuotaRef.current, Boolean(user));
    if (!unlimitedNow && exportQuotaRef.current.used >= MAX_FREE_EXPORTS) {
      openUnlockModal(
        "Atingiste o limite de 3 exportações gratuitas. Confirma o teu nome, telemóvel, e-mail e conta TikTok para continuar sem limites."
      );
      return { blockedByQuota: true, video: null };
    }

    const blob = await startExport(resolution, fps, 0, 0);
    if (!blob) return { video: null };

    setExportQuota((prev) => {
      const next = { ...prev, used: prev.used + 1 };
      saveExportQuota(next);
      return next;
    });

    return { video: registerExportedBlob(blob) };
  }, [user, openUnlockModal, startExport, resolution, fps, registerExportedBlob]);

  const handleExport = useCallback(async (): Promise<ExportedVideoItem | null> => {
    setAutoPublishStatus({ state: "idle" });
    const res = await runExportOnly();
    const item = res.video;
    if (!item) return null;

    if (autoPublishTikTok) {
      if (!user) {
        setAutoPublishStatus({
          state: "needs_login",
          message: "Vídeo baixado! Entra com o TikTok para enviar automaticamente.",
        });
        return item;
      }
      setAutoPublishStatus({
        state: "sending",
        message:
          publishMode === "direct"
            ? `A publicar "${item.name}" diretamente no TikTok…`
            : `A enviar "${item.name}" como rascunho para o TikTok…`,
      });
      const result = await publishBlobToTikTok(publishMode, item.blob);
      if (result.error) {
        setAutoPublishStatus({
          state: "error",
          message: result.error,
        });
      } else {
        setAutoPublishStatus({
          state: "success",
          message:
            publishMode === "direct"
              ? "Publicado automaticamente no TikTok!"
              : "Enviado automaticamente como rascunho no TikTok!",
          publishId: result.publishId,
        });
      }
    }
    return item;
  }, [runExportOnly, autoPublishTikTok, user, publishMode, publishBlobToTikTok]);

  const handleDownloadExportedVideo = useCallback((item: ExportedVideoItem) => {
    const a = document.createElement("a");
    a.href = item.url;
    a.download = item.name;
    a.click();
  }, []);

  const handleRemoveExportedVideo = useCallback((id: string) => {
    setExportedVideos((prev) => {
      const target = prev.find((v) => v.id === id);
      if (target) URL.revokeObjectURL(target.url);
      const next = prev.filter((v) => v.id !== id);
      setSelectedExportId((cur) => (cur === id ? next[0]?.id ?? null : cur));
      return next;
    });
  }, []);

  const handleToggleAutoPublish = useCallback(() => {
    setAutoPublishTikTok((prev) => !prev);
  }, []);

  const sectionsMap = useMemo<Record<SectionId, React.ReactNode>>(
    () => ({
      files: (
        <FilesSection
          fileMeta={fileMeta}
          hasImage={hasImage}
          loadingFile={loadingFile}
          fileError={fileError}
          showRemoveImage={!isRail}
          onFileInput={handleFileInput}
          onDropFile={acceptFile}
          onClearImage={handleClearImage}
        />
      ),
      transport: (
        <TransportSection
          playing={audioState.playing}
          duration={audioState.duration}
          loop={audioState.loop}
          volume={volume}
          subscribeCurrentTime={subscribeCurrentTime}
          onPlay={() => void play()}
          onStop={stop}
          onToggleLoop={handleToggleLoop}
          onVolumeChange={handleVolumeChange}
        />
      ),
      visual: (
        <VisualSection
          visualState={visualState}
          colorA={colorA}
          colorB={colorB}
          onSelectShape={setMode}
          onColorChange={handleColorChange}
          onPaletteChange={setPalette}
          onSliderChange={handleVisualSliderChange}
          onOptionChange={handleVisualOptionChange}
          onParticleStyleChange={setParticleStyle}
        />
      ),
      frequency: <FrequencySection subscribeLevels={subscribeLevels} />,
      export: (
        <ExportSection
          resolution={resolution}
          fps={fps}
          showTimer={visualState.showTimer}
          timerPosition={visualState.timerPosition}
          exportState={exportState}
          autoPublishTikTok={autoPublishTikTok}
          publishMode={publishMode}
          autoPublishStatus={autoPublishStatus}
          user={user}
          exportedVideos={exportedVideos}
          selectedVideo={selectedExportedVideo}
          exportsRemaining={exportsRemaining}
          maxFreeExports={MAX_FREE_EXPORTS}
          isUnlimited={isUnlimited}
          onResolutionChange={setResolution}
          onFpsChange={setFps}
          onShowTimerChange={setShowTimer}
          onTimerPositionChange={setTimerPosition}
          onExport={handleExport}
          onExportOnly={runExportOnly}
          onCancelExport={cancelExport}
          onToggleAutoPublish={handleToggleAutoPublish}
          onPublishModeChange={setPublishMode}
          onSelectExportedVideo={setSelectedExportId}
          onDownloadExportedVideo={handleDownloadExportedVideo}
          onRemoveExportedVideo={handleRemoveExportedVideo}
          onLoginWithTikTok={loginWithTikTok}
          onOpenUnlockModal={() => openUnlockModal()}
          onPublishBlob={publishBlobToTikTok}
        />
      ),
    }),
    [
      fileMeta,
      hasImage,
      loadingFile,
      fileError,
      isRail,
      handleFileInput,
      acceptFile,
      handleClearImage,
      audioState.playing,
      audioState.duration,
      audioState.loop,
      volume,
      subscribeCurrentTime,
      play,
      stop,
      handleToggleLoop,
      handleVolumeChange,
      visualState,
      colorA,
      colorB,
      setMode,
      handleColorChange,
      setPalette,
      handleVisualSliderChange,
      handleVisualOptionChange,
      setParticleStyle,
      subscribeLevels,
      resolution,
      fps,
      exportState,
      autoPublishTikTok,
      publishMode,
      autoPublishStatus,
      user,
      exportedVideos,
      selectedExportedVideo,
      exportsRemaining,
      isUnlimited,
      setShowTimer,
      setTimerPosition,
      handleExport,
      runExportOnly,
      cancelExport,
      handleToggleAutoPublish,
      handleDownloadExportedVideo,
      handleRemoveExportedVideo,
      loginWithTikTok,
      openUnlockModal,
      publishBlobToTikTok,
    ]
  );

  const effectiveProfileInfo = useMemo<ProfileInfo>(
    () => ({
      fullName: profileInfo.fullName || user?.display_name || "",
      email: profileInfo.email,
      phone: profileInfo.phone,
      handle: profileInfo.handle,
      bio: profileInfo.bio,
    }),
    [profileInfo, user?.display_name]
  );

  const railAccountPopover = useMemo(() => {
    const shownName = effectiveProfileInfo.fullName || user?.display_name || "Usuário TikTok";
    return user ? (
      <div className="rail-account-popover">
        <div className="rail-account-head">
          {user.avatar_url ? (
            <img src={user.avatar_url} alt={shownName} className="auth-avatar" />
          ) : (
            <div className="auth-avatar auth-avatar--fallback">{shownName.charAt(0).toUpperCase()}</div>
          )}
          <div className="rail-account-meta">
            <div className="auth-user-name">{shownName}</div>
            <div className="auth-user-sub">
              {effectiveProfileInfo.handle || (user.email_is_synthetic ? "Conta TikTok" : user.provider)}
            </div>
          </div>
        </div>

        <div className="rail-account-details">
          <div>
            <span>Nome</span>
            <strong>{shownName}</strong>
          </div>
          <div>
            <span>E-mail</span>
            <strong>{effectiveProfileInfo.email || "—"}</strong>
          </div>
          <div>
            <span>Número</span>
            <strong>{effectiveProfileInfo.phone || "—"}</strong>
          </div>
        </div>

        <div className="rail-account-actions">
          <button
            type="button"
            className="btn morf-button btn--hero btn--block"
            onClick={openProfilePanel}
          >
            Editar Perfil Completo
          </button>
          <button
            type="button"
            className="btn morf-button btn--block"
            onClick={() => void logout()}
          >
            Sair da conta
          </button>
        </div>
      </div>
    ) : (
      <div className="rail-account-popover">
        <div className="rail-account-guest-title">
          <TikTokIcon size={18} />
          <span>Conectar com TikTok</span>
        </div>
        <p className="rail-account-guest-sub">
          Entra com a tua conta TikTok para publicar vídeos automaticamente e gerir o teu perfil.
        </p>
        <button
          type="button"
          className="btn morf-button btn--hero btn--block auth-login-btn"
          disabled={authLoading}
          onClick={loginWithTikTok}
        >
          <TikTokIcon size={18} />
          <span>{authLoading ? "Entrando com TikTok…" : "Entrar com TikTok"}</span>
        </button>
      </div>
    );
  }, [user, effectiveProfileInfo, authLoading, openProfilePanel, logout, loginWithTikTok]);

  const toggleAriaLabel = isProfile
    ? "Voltar ao menu normal"
    : isRail
      ? "Expandir menu lateral"
      : "Recolher para ícones";

  return (
    <main
      className={cn(
        "editor-layout",
        isRail && "sidebar-collapsed is-rail",
        isProfile && "sidebar-profile"
      )}
      data-model-id="6:3"
    >
      <button
        type="button"
        className="sidebar-toggle morf-button"
        onClick={toggleSidebar}
        aria-expanded={!isRail}
        aria-controls="editor-sidebar"
        aria-label={toggleAriaLabel}
      >
        <span aria-hidden="true">{isRail ? "›" : "‹"}</span>
      </button>

      <aside
        id="editor-sidebar"
        className={cn("editor-sidebar", isRail && "is-rail", isProfile && "is-profile")}
        aria-label={isProfile ? "Perfil" : "Controles"}
      >
        <header className="editor-header" aria-label="Àudeo X">
          <h1>{isRail ? "À" : "ÀUDEO"}</h1>
          {!isRail && <span>X</span>}
        </header>

        {isProfile && user ? (
          <ProfileSection
            user={user}
            tiktokConnected={tiktokConnected}
            emailVerified={exportQuota.emailVerified}
            profileInfo={effectiveProfileInfo}
            onSaveProfileInfo={handleSaveProfileInfo}
            onBackToEditor={() => setSidebarMode("expanded")}
            onReconnectTikTok={loginWithTikTok}
            onLogout={() => void logout()}
          />
        ) : (
          <>
            {!isRail && (
              <AuthBar
                user={user}
                authLoading={authLoading}
                tiktokConnected={tiktokConnected}
                displayNameOverride={effectiveProfileInfo.fullName}
                onLogin={loginWithTikTok}
                onOpenProfile={openProfilePanel}
                onLogout={() => void logout()}
              />
            )}

            <nav
              className="sidebar-rail"
              aria-label="Categorias"
              onMouseLeave={scheduleHoverClose}
            >
              {SECTIONS.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  className={cn("rail-item morf-button", visibleSection === section.id && "is-active")}
                  title={section.label}
                  aria-label={section.label}
                  aria-pressed={activeSection === section.id}
                  aria-expanded={isRail && visibleSection === section.id}
                  onMouseEnter={() => openSection(section.id)}
                  onFocus={() => openSection(section.id)}
                  onBlur={scheduleHoverClose}
                  onClick={() => pinSection(section.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") closePopover();
                  }}
                >
                  {section.icon}
                  <span className="sr-only">{section.label}</span>
                </button>
              ))}

              <div className="rail-divider" aria-hidden="true" />

              <button
                type="button"
                className={cn(
                  "rail-item rail-item--account morf-button",
                  visibleSection === "account" && "is-active"
                )}
                title={user ? effectiveProfileInfo.fullName || user.display_name : "Entrar com TikTok"}
                aria-label={user ? "Perfil da conta" : "Entrar com TikTok"}
                aria-expanded={isRail && visibleSection === "account"}
                onMouseEnter={() => openSection("account")}
                onFocus={() => openSection("account")}
                onBlur={scheduleHoverClose}
                onClick={user ? openProfilePanel : loginWithTikTok}
                onKeyDown={(event) => {
                  if (event.key === "Escape") closePopover();
                }}
              >
                {user ? (
                  user.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={effectiveProfileInfo.fullName || user.display_name}
                      className="rail-avatar"
                    />
                  ) : (
                    <span className="rail-avatar rail-avatar--fallback">
                      {(effectiveProfileInfo.fullName || user.display_name).charAt(0).toUpperCase()}
                    </span>
                  )
                ) : (
                  <TikTokIcon size={22} />
                )}
                <span className="sr-only">{user ? "Perfil" : "Entrar com TikTok"}</span>
              </button>
            </nav>

            {!isRail && (
              <div className="editor-controls">
                {SECTIONS.map((section) => (
                  <Fragment key={section.id}>{sectionsMap[section.id]}</Fragment>
                ))}
                <footer className="legal-links">
                  <Link to="/termos">Termos de Serviço</Link>
                  <span className="legal-sep" aria-hidden="true">·</span>
                  <Link to="/privacidade">Política de Privacidade</Link>
                </footer>
              </div>
            )}
          </>
        )}
      </aside>

      {isRail && visibleSection && !isProfile && (
        <div
          className="rail-popover"
          role="region"
          aria-label={
            visibleSection === "account"
              ? user
                ? "Opções do perfil"
                : "Entrar com TikTok"
              : SECTIONS.find((section) => section.id === visibleSection)?.label
          }
          onMouseEnter={cancelHoverClose}
          onFocus={cancelHoverClose}
          onMouseLeave={scheduleHoverClose}
        >
          {visibleSection === "account" ? railAccountPopover : sectionsMap[visibleSection]}
        </div>
      )}

      <div className={cn("preview-content morf-frame", isProfile && "is-hidden-by-profile")}>
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          width={540}
          height={960}
          aria-label="Visualizador de áudio em tempo real"
        />
      </div>

      {!isProfile && (
        isUnlimited ? (
          <div className="quota-hud is-unlimited" role="status" aria-label="Exportações ilimitadas">
            <span className="quota-hud-dot" aria-hidden="true" />
            <span>Exportações ilimitadas</span>
          </div>
        ) : (
          <button
            type="button"
            className={cn("quota-hud", exportsRemaining === 0 && "is-exhausted")}
            onClick={() => openUnlockModal()}
            aria-label={`Exportações restantes: ${exportsRemaining} de ${MAX_FREE_EXPORTS}. Clica para desbloquear acesso ilimitado.`}
          >
            <span className="quota-hud-dot" aria-hidden="true" />
            <span>
              Exportações restantes: <strong>{exportsRemaining}/{MAX_FREE_EXPORTS}</strong>
            </span>
            <span className="quota-hud-action">Desbloquear</span>
          </button>
        )
      )}

      {isRail && !isProfile && (
        <div className="mobile-mini-transport" role="region" aria-label="Controles rápidos de reprodução">
          <button
            type="button"
            className="btn morf-button mobile-mini-btn"
            onClick={() => void play()}
            disabled={!audioState.duration}
            aria-label={audioState.playing ? "Pausar áudio" : "Reproduzir áudio"}
          >
            {audioState.playing ? "Pausa" : "Play"}
          </button>
          <button
            type="button"
            className="btn morf-button mobile-mini-btn"
            onClick={stop}
            disabled={!audioState.duration}
            aria-label="Parar áudio"
          >
            Stop
          </button>
          <button
            type="button"
            className={cn("btn morf-button mobile-mini-btn", audioState.loop && "is-active")}
            onClick={handleToggleLoop}
            aria-pressed={audioState.loop}
            aria-label="Alternar repetição em loop"
          >
            Loop
          </button>
        </div>
      )}

      <UnlockModal
        open={unlockModalOpen}
        user={user}
        quota={exportQuota}
        remainingExports={exportsRemaining}
        externalNotice={unlockNotice}
        onClose={() => {
          setUnlockModalOpen(false);
          setUnlockNotice(null);
        }}
        onUpdateDraft={handleUpdateQuotaDraft}
        onEmailConfirmed={handleUnlockEmailConfirmed}
        onConnectTikTok={handleConnectTikTokFromUnlock}
        onFinalizeUnlock={handleFinalizeUnlock}
      />
    </main>
  );
};
