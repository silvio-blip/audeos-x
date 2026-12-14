import React, { ChangeEvent, Fragment, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useVisualizer } from "../../hooks/useVisualizer";
import { useProfiles } from "../../hooks/useProfiles";
import { supabase, getSupabase } from "../../lib/supabase";

const TikTokExportLazy = React.lazy(() => import("../../components/TikTokExport").then((mod) => ({ default: mod.TikTokExport })));

const visualSliders = [
  { label: "Sensibilidade do áudio", key: "sensitivity", min: 0.2, max: 3, step: 0.05, format: (v: number) => v.toFixed(2) + "×" },
  { label: "Barras / pontos do círculo", key: "bars", min: 16, max: 180, step: 2, format: (v: number) => String(Math.round(v)) },
  { label: "Brilho", key: "brightness", min: 30, max: 220, step: 5, format: (v: number) => Math.round(v) + "%" },
  { label: "Impacto das batidas", key: "pulse", min: 0, max: 2.5, step: 0.05, format: (v: number) => v.toFixed(2) + "×" },
  { label: "Tamanho central", key: "centerSize", min: 40, max: 170, step: 5, format: (v: number) => Math.round(v) + "%" },
  { label: "Velocidade de rotação", key: "rotationSpeed", min: 0, max: 3, step: 0.1, format: (v: number) => v.toFixed(1) + "×" },
  { label: "Escurecer fundo (imagem)", key: "bgDim", min: 0, max: 95, step: 5, format: (v: number) => Math.round(v) + "%" },
  { label: "Quantidade de partículas", key: "particleCount", min: 0, max: 400, step: 10, format: (v: number) => String(Math.round(v)) },
  { label: "Reatividade ao beat (partículas)", key: "particleReactivity", min: 0, max: 2.5, step: 0.05, format: (v: number) => v.toFixed(2) + "×" },
];

const PERCENT_SLIDER_KEYS = new Set(["brightness", "centerSize", "bgDim"]);

const frequencyBands = [
  { label: "Grave", key: "bass" },
  { label: "Médio", key: "mid" },
  { label: "Agudo", key: "treble" },
];

const visualOptions = [
  { label: "Partículas", key: "particles" },
  { label: "Anel de ondas", key: "ring" },
  { label: "Brilho (glow)", key: "glow" },
  { label: "Espelho (vert.)", key: "mirror" },
];

const palettes = [
  { value: "neon", label: "Neon Cinético" },
  { value: "sunset", label: "Pôr-do-sol" },
  { value: "ocean", label: "Oceano Profundo" },
  { value: "violet", label: "Nebulosa Roxa" },
  { value: "fire", label: "Fogo" },
  { value: "mono", label: "Monocromo" },
  { value: "custom", label: "Personalizada…" },
];

type SectionId = "files" | "transport" | "visual" | "frequency" | "export";
type SidebarMode = "expanded" | "rail";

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

const cn = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(" ");

const GlassPanel = ({
  children,
  className = "",
  ariaLabel,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) => (
  <div aria-label={ariaLabel} className={cn("glass-panel morf-card relative", className)}>
    <div className="glass-panel-surface absolute inset-3" />
    <div className="relative z-10 h-full">{children}</div>
  </div>
);

const ControlSection = ({
  id,
  title,
  children,
}: {
  id: SectionId;
  title: string;
  children: React.ReactNode;
}) => (
  <section className="control-section" aria-labelledby={`section-${id}-title`}>
    <h2 id={`section-${id}-title`} className="section-title">{title}</h2>
    <div className="section-body">{children}</div>
  </section>
);

const SelectField = ({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  className = "",
}: {
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const selectOption = (optionValue: string) => {
    onChange(optionValue);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const customSelect = (
    <div
      ref={rootRef}
      className={cn("custom-select", !label && className)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={cn("custom-select-btn morf-button", open && "is-open")}
        aria-label={label ?? ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="custom-select-value">{selected?.label ?? value}</span>
        <span aria-hidden="true" className={cn("custom-select-chevron", open && "is-open")}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <ul className="custom-select-list" role="listbox" aria-label={label ?? ariaLabel}>
          {options.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                className={cn("custom-select-option", option.value === value && "is-selected")}
                onClick={() => selectOption(option.value)}
              >
                <span>{option.label}</span>
                {option.value === value && <span aria-hidden="true" className="custom-select-check">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  if (!label) return customSelect;
  return (
    <div className={cn("field", className)}>
      <span className="field-label">{label}</span>
      {customSelect}
    </div>
  );
};

const CheckboxRow = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className="visual-option"
    onClick={() => onChange(!checked)}
  >
    <span aria-hidden="true" className={cn("switch morf-switch", checked && "is-on")}>
      <span className="switch-thumb" />
    </span>
    <span>{label}</span>
  </button>
);

const COLOR_PRESETS = [
  "#00f5d4", "#00bbf9", "#3a86ff", "#7b2ff7", "#f72585", "#ff006e",
  "#fb5607", "#ffbe0b", "#ffdc5c", "#06d6a0", "#80ed99", "#118ab2",
  "#073b4c", "#65b2ff", "#9b5de5", "#f15bb5", "#fee440", "#8338ec",
  "#ffffff", "#e7e7e7", "#a6adb5", "#606670", "#303030", "#000000",
];

const ColorField = ({
  ariaLabel,
  value,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(value.replace("#", ""));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setHexDraft(value.replace("#", ""));
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const applyHex = () => {
    const clean = hexDraft.trim().replace(/^#/, "");
    const expanded = clean.length === 3
      ? clean.split("").map((char) => char + char).join("")
      : clean;
    if (/^[0-9a-fA-F]{6}$/.test(expanded)) {
      onChange(`#${expanded.toLowerCase()}`);
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="color-field"
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        className={cn("color-swatch", open && "is-open")}
        style={{ background: value }}
        aria-label={`${ariaLabel}: ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span aria-hidden="true" className="color-swatch-chevron">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <div className="color-picker-panel" role="dialog" aria-label={ariaLabel}>
          <div className="color-presets">
            {COLOR_PRESETS.map((color) => (
              <button
                key={color}
                type="button"
                className={cn("color-preset", value.toLowerCase() === color && "is-selected")}
                style={{ background: color }}
                aria-label={color}
                aria-pressed={value.toLowerCase() === color}
                onClick={() => { onChange(color); setOpen(false); }}
              />
            ))}
          </div>
          <div className="color-hex-row">
            <span aria-hidden="true">#</span>
            <input
              aria-label="Código de cor em hexadecimal"
              value={hexDraft}
              maxLength={6}
              onChange={(event) => setHexDraft(event.target.value.replace(/[^0-9a-fA-F]/g, ""))}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyHex();
                }
              }}
            />
            <button type="button" className="btn morf-button btn--mini" onClick={applyHex}>Aplicar</button>
          </div>
        </div>
      )}
    </div>
  );
};

const MeterRow = ({ label, value }: { label: string; value: number }) => {
  const percent = Math.round((value || 0) * 100);
  return (
    <div className="frequency-row">
      <span className="range-row-heading">{label}</span>
      <div
        className="frequency-meter"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="frequency-value">{percent}%</span>
    </div>
  );
};

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

// Limites generosos: só bloqueia ficheiros realmente excessivos.
const AUDIO_MAX_BYTES = 200 * 1024 * 1024;
const IMAGE_MAX_BYTES = 50 * 1024 * 1024;
const AUDIO_EXTS = [".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".mov", ".webm", ".m4v", ".mkv"];
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp"];

const DropZone = ({
  accept,
  formats,
  maxLabel,
  fileName,
  fileMeta,
  loading,
  error,
  onChange,
  onDropFile,
}: {
  accept: string;
  formats: string;
  maxLabel: string;
  fileName?: string;
  fileMeta?: string;
  loading?: boolean;
  error?: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onDropFile: (file: File) => void;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const hasFile = !!fileName && !loading && !error;

  return (
    <div
      className={cn("drop-zone morf-well", dragging && "drop-zone-active", hasFile && "is-loaded")}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onDropFile(file);
      }}
    >
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="drop-zone-button"
        aria-label={loading ? "A carregar ficheiro" : "Selecionar ficheiro"}
        aria-busy={loading || undefined}
      >
        {loading ? (
          <>
            <span className="drop-zone-spinner" aria-hidden="true" />
            <span className="drop-zone-title">A carregar…</span>
            {fileName && <span className="drop-zone-filename">{fileName}</span>}
            {fileMeta && <span className="drop-zone-hint">{fileMeta}</span>}
          </>
        ) : error ? (
          <>
            <span className="drop-zone-title drop-zone-error">⚠ {error}</span>
            <span className="drop-zone-hint">{formats} · até {maxLabel}</span>
          </>
        ) : fileName ? (
          <>
            <span className="drop-zone-check" aria-hidden="true">✓</span>
            <span className="drop-zone-filename">{fileName}</span>
            <span className="drop-zone-hint">{fileMeta} · clica para trocar</span>
          </>
        ) : (
          <>
            <span className="drop-zone-title">Arrasta um ficheiro ou clica para selecionar</span>
            <span className="drop-zone-hint">{formats} · até {maxLabel}</span>
          </>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={onChange}
        className="sr-only"
      />
    </div>
  );
};

const RangeRow = ({
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}) => (
  <label className="range-row">
    <span className="range-row-heading">{label}</span>
    <span
      className="range-control"
      style={{ "--range-value": `${((value - min) / (max - min)) * 100}` } as React.CSSProperties}
    >
      <input
        type="range"
        className="morf-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label={label}
      />
      <span className="range-value" aria-hidden="true">
        {format(value)}
      </span>
    </span>
  </label>
);

export const Inicio = (): JSX.Element => {
  const {
    play, pause, stop, loadAudio, loadImage, clearImage,
    setMode, setPalette, setCustomColors,
    setSensitivity, setBars, setBrightness, setPulse, setCenterSize,
    setRotationSpeed, setBgDim, setParticles, setParticleCount, setParticleReactivity, setParticleStyle, setRing, setGlow, setMirror,
    setShowTimer, setTimerPosition,
    exportState, startExport, cancelExport,
    audioState, setLoop, seek, setVolume,
    frequencyLevels, canvasRef,
    visualState,
  } = useVisualizer();

  const navigate = useNavigate();
  const location = useLocation();

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const tiktokCallbackUri = "https://audeos-x.vercel.app/auth/callback";

  const clientSupabase = getSupabase();

  const { profile, loading: profileLoading, savePreferences } = useProfiles();

  const [user, setUser] = useState<{ id: string; display_name: string; avatar_url: string; provider: string; email_is_synthetic: boolean } | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [autoPublishTikTok, setAutoPublishTikTok] = useState(false);
  const [publishMode, setPublishMode] = useState<"draft" | "direct">("draft");
  // null = a verificar; true = token salvo; false = precisa reconectar (login antigo sem token)
  const [tiktokConnected, setTiktokConnected] = useState<boolean | null>(null);

  // Verifica se há token do TikTok salvo (necessário para publicar automaticamente).
  useEffect(() => {
    if (!user) { setTiktokConnected(null); return; }
    let cancelled = false;
    (async () => {
      const { data } = await clientSupabase
        .from("tiktok_tokens")
        .select("access_token")
        .eq("user_id", user.id)
        .single();
      if (!cancelled) setTiktokConnected(!!data?.access_token);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Aplica preferências salvas do perfil ao carregar o usuário
  useEffect(() => {
    if (profile?.preferences && typeof profile.preferences === "object") {
      const p = profile.preferences;
      if (p.mode) setMode(p.mode as any);
      if (p.palette) setPalette(p.palette);
      if (p.customColorA && p.customColorB) setCustomColors(p.customColorA, p.customColorB);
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
    }
  }, [profile, setMode, setPalette, setCustomColors, setSensitivity, setBars, setBrightness, setPulse, setCenterSize, setRotationSpeed, setBgDim, setParticles, setParticleCount, setParticleReactivity, setParticleStyle, setRing, setGlow, setMirror, setShowTimer, setTimerPosition]);

  // Salva preferências sempre que o estado visual mudar (debounce simples via ref)
  const prefsRef = useRef<Record<string, any>>({});
  useEffect(() => {
    if (!user) return;
    const prefs = {
      mode: visualState.mode,
      palette: visualState.palette,
      customColorA: visualState.customColorA,
      customColorB: visualState.customColorB,
      sensitivity: visualState.sensitivity,
      bars: visualState.bars,
      brightness: visualState.brightness,
      pulse: visualState.pulse,
      centerSize: visualState.centerSize,
      rotationSpeed: visualState.rotationSpeed,
      bgDim: visualState.bgDim,
      particles: visualState.particles,
      particleCount: visualState.particleCount,
      particleReactivity: visualState.particleReactivity,
      particleStyle: visualState.particleStyle,
      ring: visualState.ring,
      glow: visualState.glow,
      mirror: visualState.mirror,
      showTimer: visualState.showTimer,
      timerPosition: visualState.timerPosition,
    };
    const key = JSON.stringify(prefs);
    if (prefsRef.current === key) return;
    prefsRef.current = key;
    void savePreferences(prefs);
  }, [user, visualState, savePreferences]);

  // Trata o callback do fluxo TikTok via Edge Function (sem provedor nativo do Supabase)
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const accessToken = searchParams.get("access_token") ?? hashParams.get("access_token");
    const refreshToken = searchParams.get("refresh_token") ?? hashParams.get("refresh_token");
    const error = searchParams.get("error") ?? hashParams.get("error");
    const userId = searchParams.get("user_id") ?? hashParams.get("user_id");
    const displayName = searchParams.get("display_name") ?? hashParams.get("display_name");
    const avatarUrl = searchParams.get("avatar_url") ?? hashParams.get("avatar_url");
    const provider = searchParams.get("provider") ?? hashParams.get("provider");

    const email_is_synthetic = searchParams.get("email_is_synthetic") === "true" || hashParams.get("email_is_synthetic") === "true";

    if (error) {
      console.error("[auth] callback error:", error);
      setAuthLoading(false);
      return;
    }

    if (accessToken) {
      setAuthLoading(true);
      clientSupabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken || "" }).then(({ data, error: sessionError }) => {
        if (sessionError) {
          console.error("[auth] setSession error:", sessionError);
          // Tenta recuperar a sessão existente como fallback
          clientSupabase.auth.getSession().then(({ data: sessionData }) => {
            if (sessionData?.session?.user) {
              const u = sessionData.session.user;
              setUser({
                id: u.id,
                display_name: u.user_metadata?.display_name || "Usuário TikTok",
                avatar_url: u.user_metadata?.avatar_url || "",
                provider: u.user_metadata?.provider || "tiktok",
                email_is_synthetic: u.user_metadata?.email_is_synthetic === true,
              });
            }
            setAuthLoading(false);
          });
          return;
        }
        if (data?.session?.user) {
          const u = data.session.user;
          setUser({
            id: u.id,
            display_name: u.user_metadata?.display_name || "Usuário TikTok",
            avatar_url: u.user_metadata?.avatar_url || "",
            provider: u.user_metadata?.provider || "tiktok",
            email_is_synthetic: u.user_metadata?.email_is_synthetic === true,
          });
        }
        setAuthLoading(false);
        // Limpa a URL sem recarregar a página
        window.history.replaceState({}, document.title, window.location.pathname);
      });
    } else {
      // Verifica se já há sessão ativa
      clientSupabase.auth.getSession().then(({ data }) => {
        if (data?.session?.user) {
          const u = data.session.user;
          setUser({
            id: u.id,
            display_name: u.user_metadata?.display_name || "Usuário TikTok",
            avatar_url: u.user_metadata?.avatar_url || "",
            provider: u.user_metadata?.provider || "tiktok",
            email_is_synthetic: u.user_metadata?.email_is_synthetic === true,
          });
        }
      });
    }
  }, []);

  const loginWithTikTok = async () => {
    const frontendUrl = window.location.origin;
    const authUrl = `https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-auth?frontend_url=${encodeURIComponent(frontendUrl)}`;
    window.location.href = authUrl;
  };

  const logout = async () => {
    await clientSupabase.auth.signOut();
    setUser(null);
  };

  const [selectedShape, setSelectedShape] = useState<"circular" | "triangular" | "vertical">("circular");
  const [files, setFiles] = useState<{ audio?: string; image?: string }>({});
  const [fileMeta, setFileMeta] = useState<{ audio?: { name: string; size: number }; image?: { name: string; size: number } }>({});
  const [loadingFile, setLoadingFile] = useState<"audio" | "image" | null>(null);
  const [fileError, setFileError] = useState<{ audio?: string; image?: string }>({});
  const [resolution, setResolution] = useState("1080x1920");
  const [fps, setFps] = useState(30);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("expanded");
  const [activeSection, setActiveSection] = useState<SectionId | null>(null);
  const [hoverSection, setHoverSection] = useState<SectionId | null>(null);
  const hoverTimeoutRef = useRef<number | undefined>(undefined);
  const [customColorsOpen, setCustomColorsOpen] = useState(false);
  const [colorA, setColorA] = useState("#00f5d4");
  const [colorB, setColorB] = useState("#7b2ff7");
  const [volume, setVolumeLocal] = useState(90);

  const isRail = sidebarMode === "rail";
  const visibleSection = hoverSection ?? activeSection;

  useEffect(() => () => window.clearTimeout(hoverTimeoutRef.current), []);

  const cancelHoverClose = () => window.clearTimeout(hoverTimeoutRef.current);
  const scheduleHoverClose = () => {
    cancelHoverClose();
    hoverTimeoutRef.current = window.setTimeout(() => setHoverSection(null), 150);
  };
  const openSection = (id: SectionId) => {
    cancelHoverClose();
    setHoverSection(id);
  };
  const pinSection = (id: SectionId) => {
    cancelHoverClose();
    setHoverSection(id);
    setActiveSection((current) => (current === id ? null : id));
  };
  const toggleSidebar = () => {
    cancelHoverClose();
    setHoverSection(null);
    if (isRail) {
      setActiveSection(null);
      setSidebarMode("expanded");
    } else {
      setSidebarMode("rail");
    }
  };
  const closePopover = () => {
    cancelHoverClose();
    setHoverSection(null);
    setActiveSection(null);
  };

  const acceptFile = (type: "audio" | "image", file: File) => {
    const exts = type === "audio" ? AUDIO_EXTS : IMAGE_EXTS;
    const maxBytes = type === "audio" ? AUDIO_MAX_BYTES : IMAGE_MAX_BYTES;
    const maxLabel = type === "audio" ? "200 MB" : "50 MB";
    if (!exts.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setFileError((c) => ({ ...c, [type]: `Formato não suportado (${file.name})` }));
      return;
    }
    if (file.size > maxBytes) {
      setFileError((c) => ({ ...c, [type]: `Ficheiro muito grande (${formatBytes(file.size)}). Máximo ${maxLabel}` }));
      return;
    }
    setFileError((c) => ({ ...c, [type]: undefined }));
    setFiles((c) => ({ ...c, [type]: file.name }));
    setFileMeta((c) => ({ ...c, [type]: { name: file.name, size: file.size } }));
    setLoadingFile(type);
    const done = (load: Promise<void>) => {
      load.finally(() => setLoadingFile((cur) => (cur === type ? null : cur)));
    };
    if (type === "audio") done(loadAudio(file));
    else done(loadImage(file));
  };

  const handleFile = (type: "audio" | "image", event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) acceptFile(type, file);
  };

  const handlePaletteChange = (value: string) => {
    setPalette(value);
    setCustomColorsOpen(value === "custom");
  };

  const handleColorChange = (which: "a" | "b", value: string) => {
    if (which === "a") { setColorA(value); setCustomColors(value, colorB); }
    else { setColorB(value); setCustomColors(colorA, value); }
  };

  const handleVisualSliderChange = (key: string, value: number) => {
    const v = PERCENT_SLIDER_KEYS.has(key) ? value / 100 : value;
    const setters: Record<string, (v: number) => void> = {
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
  };

  const handleVisualOptionChange = (key: string, checked: boolean) => {
    const setters: Record<string, (v: boolean) => void> = {
      particles: setParticles,
      ring: setRing,
      glow: setGlow,
      mirror: setMirror,
    };
    setters[key]?.(checked);
  };

  const handleExport = async () => {
    const blob = await startExport(resolution, fps, 0, 0);
    // Publicação automática no TikTok após exportação (sem sair do site)
    if (blob && autoPublishTikTok && user) {
      await publishVideoToTikTok(publishMode, blob);
    }
  };

  const publishVideoToTikTok = async (mode: "draft" | "direct", videoBlob: Blob) => {
    if (!user) return;
    const { data: { session } } = await clientSupabase.auth.getSession();
    if (!session) {
      setExportState((s) => ({ ...s, phase: "", error: "Sem sessão ativa. Entra com o TikTok novamente." }));
      return;
    }

    setExportState((s) => ({ ...s, phase: "A enviar para o TikTok…", progress: 0 }));

    try {
      const formData = new FormData();
      formData.append("user_id", user.id);
      formData.append("publish_mode", mode);
      formData.append("title", `Àudeo X - ${new Date().toLocaleDateString("pt-BR")}`);
      formData.append("video", videoBlob, "audeo-x.mp4");

      const res = await fetch("https://amzzyizrzweprjunxcji.supabase.co/functions/v1/tiktok-publish", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        },
        body: formData,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        const errMsg = data.error || `Erro ${res.status} ao publicar no TikTok`;
        if (res.status === 401 || /token/i.test(errMsg)) {
          setTiktokConnected(false);
          setExportState((s) => ({ ...s, phase: "", error: "Token do TikTok em falta. Toca em \"Reconectar TikTok\" no topo e entra de novo (só uma vez)." }));
        } else {
          setExportState((s) => ({ ...s, phase: "", error: errMsg }));
        }
        return;
      }

      setExportState((s) => ({
        ...s,
        active: false,
        phase: "Publicado no TikTok!",
        progress: 1,
      }));
    } catch (err: any) {
      setExportState((s) => ({ ...s, phase: "", error: err.message }));
    }
  };

  const fmtEta = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const fmtTime = (s: number) => {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return `${m}:${String(ss).padStart(2, '0')}`;
  };

  const sectionsContent: Record<SectionId, React.ReactNode> = {
    files: (
      <ControlSection id="files" title="Ficheiros (MP3 · MP4 · PNG)">
        <GlassPanel className="glass-panel--media media-panel" ariaLabel="Ficheiro de áudio">
          <DropZone
            accept=".mp3,.wav,.ogg,.m4a,.mp4,.mov,.webm,.m4v,.mkv"
            formats="Áudio MP3/WAV/OGG/M4A ou Vídeo MP4/MOV/WEBM (áudio extraído automaticamente)"
            maxLabel="200 MB"
            fileName={fileMeta.audio?.name}
            fileMeta={fileMeta.audio ? formatBytes(fileMeta.audio.size) : undefined}
            loading={loadingFile === "audio"}
            error={fileError.audio}
            onChange={(event) => handleFile("audio", event)}
            onDropFile={(file) => acceptFile("audio", file)}
          />
        </GlassPanel>
        <GlassPanel className="glass-panel--media media-panel" ariaLabel="Ficheiro de imagem">
          <DropZone
            accept=".png,.jpg,.jpeg,.webp"
            formats="PNG / JPG / WEBP"
            maxLabel="50 MB"
            fileName={fileMeta.image?.name}
            fileMeta={fileMeta.image ? formatBytes(fileMeta.image.size) : undefined}
            loading={loadingFile === "image"}
            error={fileError.image}
            onChange={(event) => handleFile("image", event)}
            onDropFile={(file) => acceptFile("image", file)}
          />
          {files.image && !isRail && (
            <button className="text-btn" onClick={() => { clearImage(); setFiles((c) => ({ ...c, image: undefined })); setFileMeta((c) => ({ ...c, image: undefined })); }}>Remover imagem</button>
          )}
        </GlassPanel>
      </ControlSection>
    ),
    transport: (
      <ControlSection id="transport" title="Transporte">
        <GlassPanel ariaLabel="Transporte">
          <div className="transport-progress">
            <span>{fmtTime(audioState.currentTime)} / {fmtTime(audioState.duration)}</span>
            <div>
              <i style={{ width: audioState.duration ? (audioState.currentTime / audioState.duration * 100) + '%' : '0%' }} />
            </div>
          </div>
          <div className="transport-volume">
            <RangeRow
              label="Volume"
              value={volume}
              min={0} max={100} step={1}
              format={(v) => v + "%"}
              onChange={(v) => { setVolumeLocal(v); setVolume(v / 100); }}
            />
          </div>
          <div className="transport-buttons">
            <button type="button" className="btn morf-button" onClick={() => void play()} disabled={!audioState.duration}>
              {audioState.playing ? "❚❚ Pausa" : "▶ Play"}
            </button>
            <button type="button" className="btn morf-button" onClick={stop} disabled={!audioState.duration}>
              ■ Stop
            </button>
            <button
              type="button"
              className="btn morf-button"
              onClick={() => setLoop(!audioState.loop)}
              aria-pressed={audioState.loop}
            >
              ↻ Repetir
            </button>
          </div>
        </GlassPanel>
      </ControlSection>
    ),
    visual: (
      <ControlSection id="visual" title="Modo Visual">
        <GlassPanel ariaLabel="Configuração visual">
          <div className="segmented-control shape-buttons">
            {["circular", "triangular", "vertical"].map((shape) => (
              <button
                type="button"
                key={shape}
                onClick={() => { setSelectedShape(shape as any); setMode(shape as any); }}
                className={cn("segmented-btn morf-button", selectedShape === shape && "is-active")}
                aria-pressed={selectedShape === shape}
              >
                {shape.charAt(0).toUpperCase() + shape.slice(1)}
              </button>
            ))}
          </div>

          <div className="color-controls">
            <span>DE</span>
            <ColorField
              ariaLabel="Cor inicial"
              value={colorA}
              onChange={(value) => handleColorChange("a", value)}
            />
            <span>Até</span>
            <ColorField
              ariaLabel="Cor final"
              value={colorB}
              onChange={(value) => handleColorChange("b", value)}
            />
          </div>

          <SelectField
            ariaLabel="Paleta de cores"
            className="field-select--spaced"
            value={visualState.palette}
            onChange={handlePaletteChange}
            options={palettes}
          />

          <div className="visual-sliders">
            {visualSliders.map((slider) => {
              let val = (visualState as any)[slider.key] || 0;
              if (PERCENT_SLIDER_KEYS.has(slider.key)) {
                val = val * 100;
              }
              return (
                <RangeRow
                  key={slider.key}
                  label={slider.label}
                  value={val}
                  min={slider.min}
                  max={slider.max}
                  step={slider.step}
                  format={slider.format}
                  onChange={(v) => handleVisualSliderChange(slider.key, v)}
                />
              );
            })}
          </div>

          <div className="visual-options">
            {visualOptions.map((option) => (
              <CheckboxRow
                key={option.key}
                label={option.label}
                checked={(visualState as any)[option.key]}
                onChange={(checked) => handleVisualOptionChange(option.key, checked)}
              />
            ))}
          </div>

          {visualState.particles && (
            <SelectField
              label="Estilo das partículas"
              value={visualState.particleStyle}
              onChange={(value) => setParticleStyle(value as "sparks" | "leaves" | "geometric")}
              options={[
                { value: "sparks", label: "Faíscas e brilhos" },
                { value: "leaves", label: "Folhas / pétalas" },
                { value: "geometric", label: "Fragmentos geométricos" },
              ]}
            />
          )}
        </GlassPanel>
      </ControlSection>
    ),
    frequency: (
      <ControlSection id="frequency" title="Frequências/Tempo real">
        <GlassPanel ariaLabel="Frequências em tempo real">
          <div className="frequency-controls">
            {frequencyBands.map((band) => (
              <MeterRow
                key={band.key}
                label={band.label}
                value={(frequencyLevels as any)[band.key]}
              />
            ))}
          </div>
        </GlassPanel>
      </ControlSection>
    ),
    export: (
      <ControlSection id="export" title="Exportar Vídeo">
        <GlassPanel ariaLabel="Exportar vídeo">
          <div className="export-options">
            <SelectField
              label="Resolução"
              value={resolution}
              onChange={setResolution}
              options={[
                { value: "1080x1920", label: "TikTok 9:16 · 1080×1920" },
                { value: "720x1280", label: "Vertical 9:16 · 720×1280" },
                { value: "854x480", label: "480p · 854×480" },
                { value: "1280x720", label: "720p · 1280×720" },
                { value: "1920x1080", label: "1080p · 1920×1080" },
              ]}
            />
            <SelectField
              label="FPS"
              value={String(fps)}
              onChange={(value) => setFps(Number(value))}
              options={[
                { value: "30", label: "30 fps" },
                { value: "60", label: "60 fps" },
              ]}
            />
            <CheckboxRow
              label="Cronômetro no vídeo"
              checked={visualState.showTimer}
              onChange={setShowTimer}
            />
            {visualState.showTimer && (
              <SelectField
                label="Posição do cronômetro"
                value={visualState.timerPosition}
                onChange={(value) => setTimerPosition(value as "top" | "bottom")}
                options={[
                  { value: "top", label: "Topo do vídeo" },
                  { value: "bottom", label: "Base do vídeo" },
                ]}
              />
            )}
            {exportState.active ? (
              <div className="export-progress">
                <div className="export-progress-phase">{exportState.phase || "A exportar…"}</div>
                <div className="transport-progress">
                  <span>
                    {Math.round(exportState.progress * 100)}% · resta ~{fmtEta(exportState.etaSec)}
                  </span>
                  <div>
                    <i style={{ width: `${exportState.progress * 100}%` }} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={cancelExport}
                  className="btn morf-button btn--block btn--danger"
                >
                  Cancelar exportação
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12, padding: "10px 12px", borderRadius: 10, background: autoPublishTikTok ? "#fe2c5514" : "#ffffff", border: `1px solid ${autoPublishTikTok ? "#fe2c55" : "#e2e8f0"}` }}>
                  <div>
                    <div style={{ font: "700 13px Karla,sans-serif", color: "#22304A" }}>🎵 Publicar no TikTok automaticamente</div>
                    <div style={{ font: "400 11px Karla,sans-serif", color: "#64748B", marginTop: 2 }}>
                      {autoPublishTikTok ? (user ? "Após exportar, o vídeo é enviado direto." : "Ativado — entra com o TikTok para publicar.") : "Desativado — só faz download."}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoPublishTikTok}
                    aria-label="Auto-publicar no TikTok após exportar"
                    onClick={() => setAutoPublishTikTok(!autoPublishTikTok)}
                    style={{ position: "relative", width: 52, height: 28, borderRadius: 999, border: "none", cursor: "pointer", flexShrink: 0, background: autoPublishTikTok ? "#fe2c55" : "#cbd5e1", transition: "background .2s" }}
                  >
                    <span style={{ position: "absolute", top: 3, left: autoPublishTikTok ? 27 : 3, width: 22, height: 22, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.3)", transition: "left .2s" }} />
                  </button>
                </div>
                {autoPublishTikTok && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    <label style={{ font: "12px Karla,sans-serif", color: "#64748B" }}>Modo:</label>
                    <select
                      value={publishMode}
                      onChange={(e) => setPublishMode(e.target.value as "draft" | "direct")}
                      style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}
                    >
                      <option value="draft">Rascunho (Inbox)</option>
                      <option value="direct">Publicar Diretamente</option>
                    </select>
                    {!user && <span style={{ font: "400 11px Karla,sans-serif", color: "#fe2c55" }}>Entra com o TikTok acima para ativar</span>}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleExport}
                  className="btn morf-button btn--block btn--hero"
                >
                  ▶ Exportar vídeo (automático)
                </button>
                {exportState.error && <p className="export-error">{exportState.error}</p>}
                <p>Exporta o áudio completo com a duração exata da faixa — o download começa sozinho no fim.</p>
              </>
            )}

            {/* Exportação TikTok (lazy loaded) */}
            <Suspense fallback={null}>
              <TikTokExportLazy
                user={user}
                loginWithTikTok={loginWithTikTok}
                handleExport={handleExport}
                cancelExport={cancelExport}
                resolution={resolution}
                fps={fps}
                exportState={exportState}
              />
            </Suspense>
          </div>
        </GlassPanel>
      </ControlSection>
    ),
  };

  return (
    <main
      className={cn("editor-layout", isRail && "sidebar-collapsed is-rail")}
      data-model-id="6:3"
    >
      <button
        type="button"
        className="sidebar-toggle morf-button"
        onClick={toggleSidebar}
        aria-expanded={!isRail}
        aria-controls="editor-sidebar"
        aria-label={isRail ? "Expandir menu lateral" : "Recolher para ícones"}
      >
        <span aria-hidden="true">{isRail ? "›" : "‹"}</span>
      </button>
      <aside
        id="editor-sidebar"
        className={cn("editor-sidebar", isRail && "is-rail")}
        aria-label="Controles"
      >
        <header className="editor-header flex items-start" aria-label="Àudeo">
          <h1 className="font-[Judson] text-[56.3px] font-normal leading-none text-black">
            {isRail ? "À" : "ÀUDEO"}
          </h1>
          {!isRail && (
            <span className="ml-2 -mt-9 font-[Judson] text-[50.2px] text-black">
              X
            </span>
          )}
        </header>

        {!isRail && (
          <div className="auth-bar" style={{ marginBottom: 20 }}>
            {user ? (
              <div className="auth-user" style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: "var(--morf-surface)", borderRadius: 12, boxShadow: "var(--morf-shadow-sm), var(--morf-bevel)", border: "none", color: "#22304A" }}>
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt={user.display_name} style={{ width: 32, height: 32, borderRadius: "50%", objectFit: "cover" }} />
                ) : (
                  <div style={{ width: 32, height: 32, borderRadius: "50%", background: "#c6c6c633", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14 }}>{user.display_name.charAt(0).toUpperCase()}</div>
                )}
                <div>
                  <div style={{ font: "600 12px Karla,sans-serif", color: "#22304A" }}>{user.display_name}</div>
                  <div style={{ font: "11px Karla,sans-serif", color: "#64748B" }}>{user.email_is_synthetic ? "Conta TikTok" : user.provider}</div>
                  {tiktokConnected === true && (
                    <div style={{ font: "600 11px Karla,sans-serif", color: "#059669" }}>● TikTok conectado — pode publicar</div>
                  )}
                  {tiktokConnected === false && (
                    <div style={{ font: "600 11px Karla,sans-serif", color: "#dc2626" }}>● Reconectar necessário (login antigo)</div>
                  )}
                </div>
                {tiktokConnected === false ? (
                  <button type="button" onClick={loginWithTikTok} className="btn btn--hero btn--mini" style={{ marginLeft: 8, padding: "6px 10px" }}>Reconectar TikTok</button>
                ) : (
                  <button type="button" onClick={logout} className="btn btn--mini" style={{ marginLeft: 8, padding: "6px 10px" }}>Sair</button>
                )}
              </div>
            ) : (
              <button type="button" onClick={loginWithTikTok} disabled={authLoading} className="btn btn--hero" style={{ width: "100%" }}>
                {authLoading ? "Entrando com TikTok…" : "🎵 Entrar com TikTok"}
              </button>
            )}
          </div>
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
        </nav>
        {!isRail && (
          <div className="editor-controls">
            {SECTIONS.map((section) => (
              <Fragment key={section.id}>{sectionsContent[section.id]}</Fragment>
            ))}
            <footer className="legal-links">
              <Link to="/termos">Termos de Serviço</Link>
              <span className="legal-sep" aria-hidden="true">·</span>
              <Link to="/privacidade">Política de Privacidade</Link>
            </footer>
          </div>
        )}
      </aside>

      {isRail && visibleSection && (
        <div
          className="rail-popover"
          role="region"
          aria-label={SECTIONS.find((section) => section.id === visibleSection)?.label}
          onMouseEnter={cancelHoverClose}
          onFocus={cancelHoverClose}
          onMouseLeave={scheduleHoverClose}
        >
          {sectionsContent[visibleSection]}
        </div>
      )}

      <div className="preview-content morf-frame">
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          width={1080}
          height={1920}
          aria-label="Visualizador de áudio em tempo real"
        />
      </div>
    </main>
  );
};
