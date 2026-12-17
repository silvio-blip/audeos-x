import type { VisualStateSnapshot } from "../components/Sidebar/VisualSection";

export const STORAGE_SETTINGS_KEY = "audeox_settings_v1";

export type PersistedSidebarMode = "expanded" | "rail" | "profile";

export interface PersistedUserSettings extends VisualStateSnapshot {
  resolution: string;
  fps: number;
  volume: number;
  loop: boolean;
  sidebarMode: PersistedSidebarMode;
  activeSection: string | null;
  autoPublishTikTok: boolean;
  publishMode: "draft" | "direct";
  updatedAt: number;
}

export const DEFAULT_VISUAL_STATE: VisualStateSnapshot = {
  mode: "circular",
  palette: "neon",
  sensitivity: 1.2,
  bars: 96,
  brightness: 1,
  pulse: 1,
  centerSize: 1,
  rotationSpeed: 1,
  bgDim: 0.55,
  particles: true,
  particleCount: 160,
  particleReactivity: 1,
  particleStyle: "sparks",
  ring: true,
  glow: true,
  mirror: true,
  customColorA: "#00f5d4",
  customColorB: "#7b2ff7",
  showTimer: true,
  timerPosition: "bottom",
};

const VALID_MODES = new Set(["circular", "triangular", "vertical"]);
const VALID_PARTICLE_STYLES = new Set(["sparks", "leaves", "geometric"]);
const VALID_TIMER_POS = new Set(["top", "bottom"]);
const VALID_SIDEBAR_MODES = new Set(["expanded", "rail", "profile"]);

const num = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === "boolean" ? v : fallback;

const hex = (v: unknown, fallback: string): string =>
  typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;

export function sanitizeVisualState(raw: Record<string, unknown> | null | undefined): Partial<VisualStateSnapshot> {
  if (!raw || typeof raw !== "object") return {};
  const out: Partial<VisualStateSnapshot> = {};
  if (typeof raw.mode === "string" && VALID_MODES.has(raw.mode)) {
    out.mode = raw.mode as VisualStateSnapshot["mode"];
  }
  if (typeof raw.palette === "string" && raw.palette.length > 0 && raw.palette.length <= 32) {
    out.palette = raw.palette;
  }
  if (raw.sensitivity !== undefined) out.sensitivity = num(raw.sensitivity, DEFAULT_VISUAL_STATE.sensitivity, 0.2, 3);
  if (raw.bars !== undefined) out.bars = Math.round(num(raw.bars, DEFAULT_VISUAL_STATE.bars, 16, 180));
  if (raw.brightness !== undefined) out.brightness = num(raw.brightness, DEFAULT_VISUAL_STATE.brightness, 0.3, 2.2);
  if (raw.pulse !== undefined) out.pulse = num(raw.pulse, DEFAULT_VISUAL_STATE.pulse, 0, 2.5);
  if (raw.centerSize !== undefined) out.centerSize = num(raw.centerSize, DEFAULT_VISUAL_STATE.centerSize, 0.4, 1.7);
  if (raw.rotationSpeed !== undefined) out.rotationSpeed = num(raw.rotationSpeed, DEFAULT_VISUAL_STATE.rotationSpeed, 0, 3);
  if (raw.bgDim !== undefined) out.bgDim = num(raw.bgDim, DEFAULT_VISUAL_STATE.bgDim, 0, 0.95);
  if (raw.particles !== undefined) out.particles = bool(raw.particles, DEFAULT_VISUAL_STATE.particles);
  if (raw.particleCount !== undefined) out.particleCount = Math.round(num(raw.particleCount, DEFAULT_VISUAL_STATE.particleCount, 0, 400));
  if (raw.particleReactivity !== undefined) out.particleReactivity = num(raw.particleReactivity, DEFAULT_VISUAL_STATE.particleReactivity, 0, 2.5);
  if (typeof raw.particleStyle === "string" && VALID_PARTICLE_STYLES.has(raw.particleStyle)) {
    out.particleStyle = raw.particleStyle as VisualStateSnapshot["particleStyle"];
  }
  if (raw.ring !== undefined) out.ring = bool(raw.ring, DEFAULT_VISUAL_STATE.ring);
  if (raw.glow !== undefined) out.glow = bool(raw.glow, DEFAULT_VISUAL_STATE.glow);
  if (raw.mirror !== undefined) out.mirror = bool(raw.mirror, DEFAULT_VISUAL_STATE.mirror);
  if (raw.customColorA !== undefined) out.customColorA = hex(raw.customColorA, DEFAULT_VISUAL_STATE.customColorA);
  if (raw.customColorB !== undefined) out.customColorB = hex(raw.customColorB, DEFAULT_VISUAL_STATE.customColorB);
  if (raw.showTimer !== undefined) out.showTimer = bool(raw.showTimer, DEFAULT_VISUAL_STATE.showTimer);
  if (typeof raw.timerPosition === "string" && VALID_TIMER_POS.has(raw.timerPosition)) {
    out.timerPosition = raw.timerPosition as VisualStateSnapshot["timerPosition"];
  }
  return out;
}

export function loadLocalSettings(): Partial<PersistedUserSettings> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};

    const out: Partial<PersistedUserSettings> = {
      ...sanitizeVisualState(parsed),
    };

    if (typeof parsed.resolution === "string" && /^\d+x\d+$/.test(parsed.resolution)) {
      out.resolution = parsed.resolution;
    }
    if (typeof parsed.fps === "number" && (parsed.fps === 30 || parsed.fps === 60)) {
      out.fps = parsed.fps;
    }
    if (parsed.volume !== undefined) {
      out.volume = Math.round(num(parsed.volume, 90, 0, 100));
    }
    if (parsed.loop !== undefined) {
      out.loop = bool(parsed.loop, false);
    }
    if (typeof parsed.sidebarMode === "string" && VALID_SIDEBAR_MODES.has(parsed.sidebarMode)) {
      out.sidebarMode = parsed.sidebarMode as PersistedSidebarMode;
    }
    if (parsed.activeSection === null || typeof parsed.activeSection === "string") {
      out.activeSection = parsed.activeSection;
    }
    if (parsed.autoPublishTikTok !== undefined) {
      out.autoPublishTikTok = bool(parsed.autoPublishTikTok, false);
    }
    if (parsed.publishMode === "draft" || parsed.publishMode === "direct") {
      out.publishMode = parsed.publishMode;
    }
    if (typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)) {
      out.updatedAt = parsed.updatedAt;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalSettings(patch: Partial<PersistedUserSettings>, bumpTimestamp = true): void {
  if (typeof window === "undefined") return;
  try {
    const current = loadLocalSettings();
    const next: Partial<PersistedUserSettings> = {
      ...current,
      ...patch,
      updatedAt: bumpTimestamp ? Date.now() : (patch.updatedAt ?? current.updatedAt ?? Date.now()),
    };
    window.localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota/private-mode storage errors */
  }
}
