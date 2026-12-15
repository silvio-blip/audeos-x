export const MAX_FREE_EXPORTS = 3;
export const STORAGE_EXPORT_QUOTA_KEY = "audeox_export_quota_v1";

export interface ExportQuotaState {
  used: number;
  unlocked: boolean;
  emailVerified: boolean;
  verifiedEmail: string;
  fullName: string;
  phone: string;
  unlockedAt?: string;
  pendingUnlockAfterTikTok?: boolean;
}

export const DEFAULT_EXPORT_QUOTA: ExportQuotaState = {
  used: 0,
  unlocked: false,
  emailVerified: false,
  verifiedEmail: "",
  fullName: "",
  phone: "",
  pendingUnlockAfterTikTok: false,
};

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 18;
}

export function hasVerifiedIdentity(state: ExportQuotaState): boolean {
  return (
    state.emailVerified === true &&
    isValidEmail(state.verifiedEmail) &&
    state.fullName.trim().length >= 2 &&
    isValidPhone(state.phone)
  );
}

export function isExportUnlimited(state: ExportQuotaState, hasTikTokUser: boolean): boolean {
  return state.unlocked === true && hasVerifiedIdentity(state) && hasTikTokUser;
}

export function getRemainingExports(state: ExportQuotaState, hasTikTokUser: boolean): number {
  if (isExportUnlimited(state, hasTikTokUser)) return Infinity;
  return Math.max(0, MAX_FREE_EXPORTS - Math.max(0, Math.floor(state.used || 0)));
}

export function sanitizeQuotaState(raw: Partial<ExportQuotaState> | null | undefined): ExportQuotaState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EXPORT_QUOTA };
  const used = typeof raw.used === "number" && Number.isFinite(raw.used) && raw.used >= 0
    ? Math.floor(raw.used)
    : 0;
  return {
    used,
    unlocked: raw.unlocked === true,
    emailVerified: raw.emailVerified === true,
    verifiedEmail: typeof raw.verifiedEmail === "string" ? raw.verifiedEmail.trim() : "",
    fullName: typeof raw.fullName === "string" ? raw.fullName : "",
    phone: typeof raw.phone === "string" ? raw.phone : "",
    unlockedAt: typeof raw.unlockedAt === "string" ? raw.unlockedAt : undefined,
    pendingUnlockAfterTikTok: raw.pendingUnlockAfterTikTok === true,
  };
}

export function loadExportQuota(): ExportQuotaState {
  try {
    const raw = localStorage.getItem(STORAGE_EXPORT_QUOTA_KEY);
    if (!raw) return { ...DEFAULT_EXPORT_QUOTA };
    return sanitizeQuotaState(JSON.parse(raw) as Partial<ExportQuotaState>);
  } catch {
    return { ...DEFAULT_EXPORT_QUOTA };
  }
}

export function saveExportQuota(state: ExportQuotaState): void {
  try {
    localStorage.setItem(STORAGE_EXPORT_QUOTA_KEY, JSON.stringify(state));
  } catch {
    /* noop */
  }
}

export function mergeQuotaWithRemote(
  local: ExportQuotaState,
  remoteRaw: Partial<ExportQuotaState> | null | undefined,
  hasTikTokUser: boolean
): ExportQuotaState {
  const remote = sanitizeQuotaState(remoteRaw);
  const used = Math.max(local.used, remote.used);

  const fullName = local.fullName.trim() || remote.fullName.trim();
  const phone = local.phone.trim() || remote.phone.trim();
  const emailVerified = local.emailVerified || remote.emailVerified;
  const verifiedEmail = (local.emailVerified ? local.verifiedEmail : "") || remote.verifiedEmail;

  const mergedBase: ExportQuotaState = {
    used,
    fullName,
    phone,
    emailVerified,
    verifiedEmail,
    unlocked: false,
    unlockedAt: local.unlockedAt || remote.unlockedAt,
    pendingUnlockAfterTikTok: local.pendingUnlockAfterTikTok,
  };

  const identityReady = hasVerifiedIdentity(mergedBase);
  const shouldUnlock =
    hasTikTokUser &&
    identityReady &&
    (local.unlocked || remote.unlocked || local.pendingUnlockAfterTikTok === true);

  return {
    ...mergedBase,
    unlocked: shouldUnlock,
    unlockedAt: shouldUnlock ? mergedBase.unlockedAt || new Date().toISOString() : mergedBase.unlockedAt,
    pendingUnlockAfterTikTok: shouldUnlock ? false : mergedBase.pendingUnlockAfterTikTok,
  };
}
