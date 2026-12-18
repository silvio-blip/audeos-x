import React, { ChangeEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useVisualizer } from "../../hooks/useVisualizer";
import { useProfiles } from "../../hooks/useProfiles";
import { getSupabase } from "../../lib/supabase";
import { cn } from "../../components/ui/MorfControls";
import { AuthBar, type AuthUser } from "../../components/Sidebar/AuthBar";
import { FilesSection } from "../../components/Sidebar/FilesSection";
import { TikTokLinkSection } from "../../components/Sidebar/TikTokLinkSection";
import { TransportSection } from "../../components/Sidebar/TransportSection";
import { VisualSection } from "../../components/Sidebar/VisualSection";
import { FrequencySection } from "../../components/Sidebar/FrequencySection";
import { ExportSection, type AutoPublishStatus } from "../../components/Sidebar/ExportSection";
import { ProfileSection, type ProfileInfo } from "../../components/Sidebar/ProfileSection";
import { TikTokIcon } from "../../components/icons/TikTokIcon";
import type { ExportedVideoItem } from "../../components/TikTokExport";
import { loadLocalSettings, saveLocalSettings, sanitizeVisualState } from "../../lib/settingsStorage";

const STORAGE_USER_KEY = "audeox_tiktok_user";
const STORAGE_PROFILE_INFO_KEY = "audeox_profile_info";
const STORAGE_AUTO_PUB_KEY = "audeox_auto_publish";
const STORAGE_PUB_MODE_KEY = "audeox_publish_mode";

type SectionId = "files" | "transport" | "visual" | "frequency" | "export" | "tiktok-link";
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
    id: "tiktok-link",
    label: "Link TikTok",
    icon: (
      <RailIcon>
        <TikTokIcon size={16} />
      </RailIcon>
    ),
  },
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

  const initialSettings = useMemo(() => loadLocalSettings(), []);

  const [user, setUser] = useState<AuthUser | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_USER_KEY);
      return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  });
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [autoPublishTikTok, setAutoPublishTikTok] = useState<boolean>(() => {
    if (typeof initialSettings.autoPublishTikTok === "boolean") {
      return initialSettings.autoPublishTikTok;
    }
    try {
      return localStorage.getItem(STORAGE_AUTO_PUB_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [publishMode, setPublishMode] = useState<"draft" | "direct">(() => {
    if (initialSettings.publishMode === "direct" || initialSettings.publishMode === "draft") {
      return initialSettings.publishMode;
    }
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
  const [tiktokLinkLoading, setTiktokLinkLoading] = useState(false);
  const [tiktokLinkError, setTiktokLinkError] = useState<string | null>(null);
  const [tiktokImportedName, setTiktokImportedName] = useState<string | null>(null);
  const [tiktokTitle, setTiktokTitle] = useState("");
  const [resolution, setResolution] = useState(() => initialSettings.resolution || "1080x1920");
  const [fps, setFps] = useState(() => initialSettings.fps || 30);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => {
    const savedMode = initialSettings.sidebarMode;
    if (savedMode === "rail" || savedMode === "expanded") return savedMode;
    if (savedMode === "profile" && user) return "profile";
    return "expanded";
  });
  const [activeSection, setActiveSection] = useState<RailSectionId | null>(() => {
    const s = initialSettings.activeSection;
    if (s === "files" || s === "transport" || s === "visual" || s === "frequency" || s === "export" || s === "account") {
      return s;
    }
    return null;
  });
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
  const [colorA, setColorA] = useState(() => initialSettings.customColorA || "#00f5d4");
  const [colorB, setColorB] = useState(() => initialSettings.customColorB || "#7b2ff7");
  const [volume, setVolumeLocal] = useState(() =>
    typeof initialSettings.volume === "number" ? initialSettings.volume : 90
  );

  // Check stored TikTok token via Edge Function (tiktok_tokens é server-only;
  // o cliente nunca lê tokens diretamente)
  useEffect(() => {
    if (!user) {
      setTiktokConnected(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await clientSupabase.auth.getSession();
        if (!session) {
          if (!cancelled) setTiktokConnected(false);
          return;
        }
        const res = await fetch("https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-status", {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          },
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setTiktokConnected(Boolean(data.connected));
      } catch {
        if (!cancelled) setTiktokConnected(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, clientSupabase]);

  const cloudAppliedRef = useRef<string | null>(null);
  const localPrefsKeyRef = useRef<string>("");
  const cloudPrefsKeyRef = useRef<string>("");

  // Apply saved preferences from Supabase only when local storage is empty or cloud is newer
  useEffect(() => {
    if (!profile?.preferences || typeof profile.preferences !== "object") return;
    const p = profile.preferences as Record<string, any>;
    const profileKey = `${profile.id}:${profile.updated_at || ""}`;
    if (cloudAppliedRef.current === profileKey) return;
    cloudAppliedRef.current = profileKey;

    const localSaved = loadLocalSettings();
    const localUpdatedAt = localSaved.updatedAt || 0;
    const cloudUpdatedAt =
      typeof p.settingsUpdatedAt === "number"
        ? p.settingsUpdatedAt
        : profile.updated_at
          ? Date.parse(profile.updated_at) || 0
          : 0;

    if (localUpdatedAt > 0 && cloudUpdatedAt <= localUpdatedAt) {
      return;
    }

    const vis = sanitizeVisualState(p);
    if (vis.mode) setMode(vis.mode);
    if (vis.palette) setPalette(vis.palette);
    if (vis.customColorA && vis.customColorB) {
      setColorA(vis.customColorA);
      setColorB(vis.customColorB);
      setCustomColors(vis.customColorA, vis.customColorB);
    }
    if (vis.sensitivity !== undefined) setSensitivity(vis.sensitivity);
    if (vis.bars !== undefined) setBars(vis.bars);
    if (vis.brightness !== undefined) setBrightness(vis.brightness);
    if (vis.pulse !== undefined) setPulse(vis.pulse);
    if (vis.centerSize !== undefined) setCenterSize(vis.centerSize);
    if (vis.rotationSpeed !== undefined) setRotationSpeed(vis.rotationSpeed);
    if (vis.bgDim !== undefined) setBgDim(vis.bgDim);
    if (vis.particles !== undefined) setParticles(vis.particles);
    if (vis.particleCount !== undefined) setParticleCount(vis.particleCount);
    if (vis.particleReactivity !== undefined) setParticleReactivity(vis.particleReactivity);
    if (vis.particleStyle) setParticleStyle(vis.particleStyle);
    if (vis.ring !== undefined) setRing(vis.ring);
    if (vis.glow !== undefined) setGlow(vis.glow);
    if (vis.mirror !== undefined) setMirror(vis.mirror);
    if (vis.showTimer !== undefined) setShowTimer(vis.showTimer);
    if (vis.timerPosition) setTimerPosition(vis.timerPosition);

    if (typeof p.resolution === "string" && /^\d+x\d+$/.test(p.resolution)) setResolution(p.resolution);
    if (p.fps === 30 || p.fps === 60) setFps(p.fps);
    if (typeof p.volume === "number" && Number.isFinite(p.volume)) {
      const vol = Math.max(0, Math.min(100, Math.round(p.volume)));
      setVolumeLocal(vol);
      setVolume(vol / 100);
    }
    if (typeof p.loop === "boolean") setLoop(p.loop);
    if (typeof p.autoPublishTikTok === "boolean") setAutoPublishTikTok(p.autoPublishTikTok);
    if (p.publishMode === "direct" || p.publishMode === "draft") setPublishMode(p.publishMode);
    if (p.sidebarMode === "expanded" || p.sidebarMode === "rail") setSidebarMode(p.sidebarMode);
    if (
      p.activeSection === null ||
      p.activeSection === "files" ||
      p.activeSection === "transport" ||
      p.activeSection === "visual" ||
      p.activeSection === "frequency" ||
      p.activeSection === "export" ||
      p.activeSection === "account"
    ) {
      setActiveSection(p.activeSection);
    }

    if (p.accountInfo && typeof p.accountInfo === "object") {
      const ai = p.accountInfo as Partial<ProfileInfo>;
      setProfileInfo((prev) => {
        const nextInfo = {
          fullName: ai.fullName ?? prev.fullName,
          email: ai.email ?? prev.email,
          phone: ai.phone ?? prev.phone,
          handle: ai.handle ?? prev.handle,
          bio: ai.bio ?? prev.bio,
        };
        try {
          localStorage.setItem(STORAGE_PROFILE_INFO_KEY, JSON.stringify(nextInfo));
        } catch {
          /* noop */
        }
        return nextInfo;
      });
    }

    saveLocalSettings(
      {
        ...vis,
        ...(typeof p.resolution === "string" ? { resolution: p.resolution } : {}),
        ...(p.fps === 30 || p.fps === 60 ? { fps: p.fps } : {}),
        ...(typeof p.volume === "number" ? { volume: Math.round(p.volume) } : {}),
        ...(typeof p.loop === "boolean" ? { loop: p.loop } : {}),
        ...(typeof p.autoPublishTikTok === "boolean" ? { autoPublishTikTok: p.autoPublishTikTok } : {}),
        ...(p.publishMode === "direct" || p.publishMode === "draft" ? { publishMode: p.publishMode } : {}),
        ...(p.sidebarMode === "expanded" || p.sidebarMode === "rail" ? { sidebarMode: p.sidebarMode } : {}),
        ...(p.activeSection !== undefined ? { activeSection: p.activeSection } : {}),
        updatedAt: cloudUpdatedAt || Date.now(),
      },
      false
    );
  }, [
    profile,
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
    setVolume,
    setLoop,
  ]);

  // Persist all settings immediately to localStorage (works logged-in and logged-out) and sync to Supabase
  useEffect(() => {
    const fullSettings = {
      ...(visualState as unknown as Record<string, unknown>),
      customColorA: colorA,
      customColorB: colorB,
      resolution,
      fps,
      volume,
      loop: audioState.loop,
      sidebarMode,
      activeSection,
      autoPublishTikTok,
      publishMode,
    };
    const localKey = JSON.stringify(fullSettings);
    if (localPrefsKeyRef.current !== "") {
      if (localPrefsKeyRef.current !== localKey) {
        saveLocalSettings(fullSettings, true);
      }
    } else if (!loadLocalSettings().updatedAt) {
      saveLocalSettings(fullSettings, false);
    }
    localPrefsKeyRef.current = localKey;

    if (!user) return;
    const cloudPayload = {
      ...fullSettings,
      accountInfo: profileInfo,
      settingsUpdatedAt: loadLocalSettings().updatedAt || Date.now(),
    };
    const cloudKey = JSON.stringify({ ...fullSettings, accountInfo: profileInfo });
    if (cloudPrefsKeyRef.current === cloudKey) return;
    cloudPrefsKeyRef.current = cloudKey;
    savePreferences(cloudPayload);
  }, [
    user,
    visualState,
    colorA,
    colorB,
    resolution,
    fps,
    volume,
    audioState.loop,
    sidebarMode,
    activeSection,
    autoPublishTikTok,
    publishMode,
    profileInfo,
    savePreferences,
  ]);

  // Handle TikTok OAuth callback & session restore
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const getParam = (k: string) => searchParams.get(k) ?? hashParams.get(k);

    const accessToken = getParam("access_token");
    const refreshToken = getParam("refresh_token");
    const error = getParam("error");
    const paramUserId = getParam("user_id");

    if (error) {
      console.error("[auth] callback error:", error);
      setAuthError(`Falha no login com TikTok (${error}). Tenta entrar novamente.`);
      setAuthLoading(false);
      window.history.replaceState({}, document.title, "/editor");
      return;
    }

    const saveAuthUser = (u: AuthUser) => {
      setUser(u);
      try {
        localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(u));
      } catch {
        /* noop */
      }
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
          window.history.replaceState({}, document.title, "/editor");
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
    setAuthError(null);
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
        const nowTs = Date.now();
        saveLocalSettings({ updatedAt: nowTs }, false);
        const fullPrefs = {
          ...(visualState as unknown as Record<string, unknown>),
          customColorA: colorA,
          customColorB: colorB,
          resolution,
          fps,
          volume,
          loop: audioState.loop,
          sidebarMode,
          activeSection,
          autoPublishTikTok,
          publishMode,
          accountInfo: nextInfo,
          settingsUpdatedAt: nowTs,
        };
        savePreferences(fullPrefs);
        await clientSupabase
          .from("profiles")
          .upsert(
            {
              id: user.id,
              display_name: nextInfo.fullName || user.display_name,
              preferences: fullPrefs,
              updated_at: new Date(nowTs).toISOString(),
            },
            { onConflict: "id" }
          );
      }
    },
    [
      user,
      visualState,
      colorA,
      colorB,
      resolution,
      fps,
      volume,
      audioState.loop,
      sidebarMode,
      activeSection,
      autoPublishTikTok,
      publishMode,
      savePreferences,
      clientSupabase,
    ]
  );

  const isRail = sidebarMode === "rail";
  const isProfile = sidebarMode === "profile" && Boolean(user);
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

  const handleTikTokImport = useCallback(
    async (tiktokUrl: string) => {
      setTiktokLinkLoading(true);
      setTiktokLinkError(null);
      setTiktokImportedName(null);
      try {
        const apiUrl = import.meta.env.VITE_TIKTOK_AUDIO_API_URL || "/api/tiktok-audio";
        const res = await fetch(apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: tiktokUrl }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          const msg = data.error || `Erro ${res.status} ao importar áudio do TikTok`;
          if (res.status === 504) {
            throw new Error("A API do TikTok demorou demasiado a responder. Tenta novamente.");
          }
          if (res.status === 502) {
            setActiveSection("files");
            throw new Error(
              "Não foi possível contactar o TikTok. Descarrega o vídeo manualmente e usa a secção “Ficheiros” para fazer upload."
            );
          }
          if (res.status === 422) {
            throw new Error("Não foi possível extrair o áudio deste link do TikTok. Tenta outro link.");
          }
          if (res.status === 400) {
            throw new Error("Link do TikTok inválido. Verifica a URL e tenta novamente.");
          }
          throw new Error(msg);
        }
        const blob = await res.blob();
        if (blob.size === 0) {
          throw new Error("O áudio recebido está vazio.");
        }
        const contentType = blob.type || "video/mp4";
        const fileName = `tiktok-audio-${Date.now()}.${contentType.includes("webm") ? "webm" : "mp4"}`;
        const file = new File([blob], fileName, { type: contentType });
        setFileMeta((c) => ({ ...c, audio: { name: file.name, size: file.size } }));
        setTiktokImportedName(file.name);
        setFileError((c) => ({ ...c, audio: undefined }));
        setLoadingFile("audio");
        await loadAudio(file).finally(() => setLoadingFile((cur) => (cur === "audio" ? null : cur)));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Erro ao importar áudio do TikTok";
        setTiktokLinkError(message);
        setTiktokLinkLoading(false);
        return;
      }
      setTiktokLinkLoading(false);
    },
    [loadAudio]
  );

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
    async (
      mode: "draft" | "direct",
      videoBlob: Blob,
      onProgress?: (phase: string, progress: number) => void,
      title?: string
    ): Promise<{ publishId?: string; status?: string; privacyUsed?: string; creatorUsername?: string; error?: string }> => {
      if (!user) return { error: "Faça login com TikTok primeiro." };
      if (!videoBlob || videoBlob.size === 0) return { error: "O vídeo selecionado está vazio." };

      const { data: { session } } = await clientSupabase.auth.getSession();
      const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || "";
      const bearer = session?.access_token || anonKey;
      const endpoint = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish";

      const baseHeaders: Record<string, string> = {};
      if (bearer) baseHeaders.Authorization = `Bearer ${bearer}`;
      if (anonKey) baseHeaders.apikey = anonKey;

      const parseErrMessage = (status: number, data: any): string => {
        const detailMsg = data?.details?.error?.message || data?.details?.message || "";
        const baseError = String(data?.error || "");
        if (baseError.includes("Auditoria") || baseError.includes("Publicação Direta bloqueada")) {
          return baseError;
        }
        const privacyHint = data?.privacy_used ? ` (privacidade: ${data.privacy_used})` : "";
        const triedDirectHint = data?.triedDirect ? " [tentou modo direto]" : "";
        return detailMsg && !baseError.includes(detailMsg)
          ? `${baseError || "Erro TikTok"}: ${detailMsg}${privacyHint}${triedDirectHint}`
          : baseError || `Erro ${status} ao publicar no TikTok`;
      };

      const mapFailReason = (reason: string): string => {
        const r = reason.toLowerCase();
        if (r.includes("file_format")) {
          return `O TikTok rejeitou o formato do vídeo (${reason}). Exporta o vídeo novamente em MP4.`;
        }
        if (r.includes("duration")) {
          return `Duração do vídeo não aceite pelo TikTok (${reason}).`;
        }
        if (r.includes("frame_rate") || r.includes("picture_size") || r.includes("resolution")) {
          return `Resolução/FPS do vídeo não suportados pelo TikTok (${reason}).`;
        }
        if (r.includes("spam_risk_too_many_pending_share")) {
          return "Tens demasiados rascunhos/envios pendentes na Caixa de Entrada do TikTok (limite diário). Abre as notificações no app do TikTok para concluir ou limpar os anteriores.";
        }
        if (r.includes("spam_risk")) {
          return `O TikTok bloqueou temporariamente o envio por limite de publicações (${reason}).`;
        }
        return `O TikTok recusou o vídeo após o envio (${reason}).`;
      };

      try {
        const rawType = (videoBlob.type || "video/mp4").split(";")[0].trim().toLowerCase();
        const mimeType =
          rawType === "video/mp4" || rawType === "video/quicktime" || rawType === "video/webm"
            ? rawType
            : "video/mp4";

        onProgress?.("A iniciar envio no TikTok…", 18);

        // Passo 1: init leve (apenas JSON) para obter publish_id, upload_url e plano de chunks
        const initRes = await fetch(endpoint, {
          method: "POST",
          headers: {
            ...baseHeaders,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "init",
            user_id: user.id,
            publish_mode: mode,
            title: title || `Àudeo X - ${new Date().toLocaleDateString("pt-BR")}`,
            video_size: videoBlob.size,
            mime_type: mimeType,
          }),
        });

        const initData = await initRes.json().catch(() => ({}));
        if (!initRes.ok || (initData.error && !initData.publish_id)) {
          const errMsg = parseErrMessage(initRes.status, initData);
          if (initRes.status === 401 || /token/i.test(errMsg)) {
            setTiktokConnected(false);
            return {
              error: 'Token do TikTok em falta ou expirado. Toca em "Reconectar TikTok" no topo e entra de novo.',
            };
          }
          return { error: errMsg };
        }

        // Passo 2: envia os chunks em stream binário puro (sem FormData / sem duplicar RAM)
        const uploadUrl = initData.upload_url as string | undefined;
        const totalBytes = videoBlob.size;
        const chunkSize = Number(initData.chunk_size) || totalBytes;
        const totalChunks = Math.max(1, Number(initData.total_chunk_count) || 1);

        if (uploadUrl) {
          for (let i = 0; i < totalChunks; i++) {
            const pct = 22 + Math.round(((i + 0.5) / totalChunks) * 48);
            onProgress?.(
              totalChunks > 1
                ? `A enviar vídeo para o TikTok (${i + 1}/${totalChunks})…`
                : "A enviar vídeo para o TikTok…",
              pct
            );
            const start = i * chunkSize;
            const end = i === totalChunks - 1 ? totalBytes : Math.min(totalBytes, (i + 1) * chunkSize);
            const chunk = videoBlob.slice(start, end);

            const chunkRes = await fetch(endpoint, {
              method: "POST",
              headers: {
                ...baseHeaders,
                "Content-Type": "application/octet-stream",
                "x-tiktok-action": "upload",
                "x-upload-url": uploadUrl,
                "x-content-range": `bytes ${start}-${end - 1}/${totalBytes}`,
                "x-content-length": String(chunk.size),
                "x-video-type": mimeType,
              },
              body: chunk,
            });

            const chunkData = await chunkRes.json().catch(() => ({}));
            if (!chunkRes.ok || chunkData.error) {
              return { error: parseErrMessage(chunkRes.status, chunkData) };
            }
            if (i === totalChunks - 1 && chunkData.status && chunkData.status !== 201 && chunkData.status !== 200) {
              return {
                error: `Upload incompleto no TikTok (último chunk retornou HTTP ${chunkData.status} em vez de 201 Created).`,
              };
            }
          }
        }

        // Passo 3: confirmar estado real no TikTok (/status/fetch) para detectar FAILED, SELF_ONLY ou SEND_TO_USER_INBOX
        let finalStatus = "PROCESSING_UPLOAD";
        let statusFetchErrors = 0;
        for (let attempt = 0; attempt < 24; attempt++) {
          onProgress?.("A confirmar publicação nos servidores do TikTok…", Math.min(97, 72 + attempt));
          await new Promise((r) => setTimeout(r, attempt === 0 ? 1800 : 2200));

          const stRes = await fetch(endpoint, {
            method: "POST",
            headers: {
              ...baseHeaders,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              action: "status",
              user_id: user.id,
              publish_id: initData.publish_id,
            }),
          });
          const stData = await stRes.json().catch(() => ({}));
          if (!stRes.ok || stData.error) {
            statusFetchErrors++;
            if (statusFetchErrors >= 3) {
              return {
                publishId: initData.publish_id,
                status: "UNKNOWN",
                privacyUsed: initData.privacy_used || undefined,
                creatorUsername: initData.creator_username || undefined,
              };
            }
            continue;
          }
          statusFetchErrors = 0;
          const st = String(stData.status || "");
          finalStatus = st || finalStatus;
          if (st === "FAILED") {
            return { error: mapFailReason(String(stData.fail_reason || "erro desconhecido")) };
          }
          if (st === "SEND_TO_USER_INBOX" || st === "PUBLISH_COMPLETE") {
            break;
          }
        }

        setTiktokConnected(true);
        return {
          publishId: initData.publish_id,
          status: finalStatus,
          privacyUsed: initData.privacy_used || undefined,
          creatorUsername: initData.creator_username || undefined,
        };
      } catch (err: unknown) {
        return { error: err instanceof Error ? err.message : "Erro ao publicar no TikTok." };
      }
    },
    [user, clientSupabase]
  );

  const checkTikTokPublishStatus = useCallback(
    async (publishId: string): Promise<{ status?: string; error?: string }> => {
      if (!user || !publishId) return { error: "Sessão ou publish_id inválido." };
      const { data: { session } } = await clientSupabase.auth.getSession();
      const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || "";
      const bearer = session?.access_token || anonKey;
      const endpoint = "https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          ...(anonKey ? { apikey: anonKey } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "status",
          user_id: user.id,
          publish_id: publishId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        return { error: data?.error || `Erro ${res.status} ao consultar o TikTok.` };
      }
      if (data.status === "FAILED") {
        return { status: "FAILED", error: `TikTok rejeitou o vídeo (${data.fail_reason || "erro desconhecido"}).` };
      }
      return { status: String(data.status || "UNKNOWN") };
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
        if (next.length > 10) {
          const evicted = next.slice(10);
          evicted.forEach((v) => URL.revokeObjectURL(v.url));
          return next.slice(0, 10);
        }
        return next;
      });
      setSelectedExportId(item.id);
      return item;
    },
    [fileMeta.audio?.name, resolution, fps]
  );

  const runExportOnly = useCallback(async (): Promise<ExportedVideoItem | null> => {
    const blob = await startExport(resolution, fps, 0, 0);
    if (!blob) return null;
    return registerExportedBlob(blob);
  }, [startExport, resolution, fps, registerExportedBlob]);

  const handleExport = useCallback(async (): Promise<ExportedVideoItem | null> => {
    setAutoPublishStatus({ state: "idle" });
    const item = await runExportOnly();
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
      const result = await publishBlobToTikTok(publishMode, item.blob, (phase) => {
        setAutoPublishStatus({ state: "sending", message: phase });
      }, tiktokTitle);
      if (result.error) {
        setAutoPublishStatus({
          state: "error",
          message: result.error,
        });
      } else {
        const acct = result.creatorUsername ? ` (@${result.creatorUsername})` : "";
        const isSelfOnly = (result.privacyUsed || "").includes("SELF_ONLY");
        setAutoPublishStatus({
          state: "success",
          message:
            result.status === "PUBLISH_COMPLETE"
              ? isSelfOnly
                ? `Publicado em modo PRIVADO (Só você 🔒)${acct}! Abre o teu perfil no TikTok e toca no ícone do cadeado 🔒.`
                : `Publicado no perfil do TikTok${acct}!`
              : result.status === "SEND_TO_USER_INBOX"
                ? `Entregue na Caixa de Entrada do TikTok${acct}! Abre Notificações do sistema no app TikTok para concluir.`
                : `Vídeo enviado${acct}, mas ainda está em processamento no TikTok (${result.status || "PROCESSING"}). Verifica em 1 minuto.`,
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
      "tiktok-link": (
        <TikTokLinkSection
          onImportAudio={handleTikTokImport}
          loading={tiktokLinkLoading}
          error={tiktokLinkError}
          importedName={tiktokImportedName}
        />
      ),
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
          onPublishBlob={publishBlobToTikTok}
          onCheckPublishStatus={checkTikTokPublishStatus}
          tiktokTitle={tiktokTitle}
          onTiktokTitleChange={setTiktokTitle}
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
      tiktokTitle,
      setTiktokTitle,
      user,
      exportedVideos,
      selectedExportedVideo,
      setShowTimer,
      setTimerPosition,
      handleExport,
      runExportOnly,
      cancelExport,
      handleToggleAutoPublish,
      handleDownloadExportedVideo,
      handleRemoveExportedVideo,
      loginWithTikTok,
      publishBlobToTikTok,
      checkTikTokPublishStatus,
      handleTikTokImport,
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
                authError={authError}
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

      {isRail && !isProfile && (
        <div className="mobile-mini-transport" role="region" aria-label="Controles rápidos de reprodução">
          <button
            type="button"
            className="btn morf-button mobile-mini-btn"
            onClick={() => void play()}
            disabled={!audioState.duration}
            aria-label={audioState.playing ? "Pausar áudio" : "Reproduzir áudio"}
          >
            {audioState.playing ? "❚❚ Pausa" : "▶ Play"}
          </button>
          <button
            type="button"
            className="btn morf-button mobile-mini-btn"
            onClick={stop}
            disabled={!audioState.duration}
            aria-label="Parar áudio"
          >
            ■ Stop
          </button>
          <button
            type="button"
            className={cn("btn morf-button mobile-mini-btn", audioState.loop && "is-active")}
            onClick={handleToggleLoop}
            aria-pressed={audioState.loop}
            aria-label="Alternar repetição em loop"
          >
            ↻ Loop
          </button>
        </div>
      )}
    </main>
  );
};
