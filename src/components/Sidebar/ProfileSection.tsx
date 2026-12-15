import { FormEvent, memo, useEffect, useState } from "react";
import { TikTokIcon } from "../icons/TikTokIcon";
import { GlassPanel, cn } from "../ui/MorfControls";
import type { AuthUser } from "./AuthBar";

export interface ProfileInfo {
  fullName: string;
  email: string;
  phone: string;
  handle: string;
  bio: string;
}

interface ProfileSectionProps {
  user: AuthUser;
  tiktokConnected: boolean | null;
  emailVerified?: boolean;
  profileInfo: ProfileInfo;
  onSaveProfileInfo: (info: ProfileInfo) => Promise<void> | void;
  onBackToEditor: () => void;
  onReconnectTikTok: () => void;
  onLogout: () => void;
}

export const ProfileSection = memo<ProfileSectionProps>(({
  user,
  tiktokConnected,
  emailVerified,
  profileInfo,
  onSaveProfileInfo,
  onBackToEditor,
  onReconnectTikTok,
  onLogout,
}) => {
  const [draft, setDraft] = useState<ProfileInfo>(profileInfo);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    setDraft(profileInfo);
  }, [profileInfo]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedOk(false);
    try {
      await onSaveProfileInfo({
        fullName: draft.fullName.trim() || user.display_name,
        email: draft.email.trim(),
        phone: draft.phone.trim(),
        handle: draft.handle.trim(),
        bio: draft.bio.trim(),
      });
      setSavedOk(true);
      window.setTimeout(() => setSavedOk(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="profile-page" aria-label="Perfil do utilizador">
      <div className="profile-topbar">
        <div className="profile-topbar-title">
          <h2>Perfil da Conta</h2>
          <p>Gere os teus dados pessoais e a tua ligação com o TikTok.</p>
        </div>
        <button
          type="button"
          className="btn morf-button profile-back-btn"
          onClick={onBackToEditor}
        >
          Voltar ao editor
        </button>
      </div>

      <div className="profile-columns">
        <GlassPanel className="profile-card" ariaLabel="Resumo da conta">
          <div className="profile-hero">
            {user.avatar_url ? (
              <img src={user.avatar_url} alt={draft.fullName || user.display_name} className="profile-avatar" />
            ) : (
              <div className="profile-avatar profile-avatar--fallback">
                {(draft.fullName || user.display_name).charAt(0).toUpperCase()}
              </div>
            )}
            <div className="profile-hero-meta">
              <div className="profile-hero-name">{draft.fullName || user.display_name}</div>
              {draft.handle && <div className="profile-hero-handle">{draft.handle}</div>}
              <div className="profile-hero-provider">
                <TikTokIcon size={14} />
                <span>{user.email_is_synthetic ? "Conta conectada via TikTok" : user.provider}</span>
              </div>
              <div
                className={cn(
                  "auth-status",
                  tiktokConnected === false ? "auth-status--warn" : "auth-status--ok"
                )}
              >
                {tiktokConnected === false
                  ? "Reconexão com TikTok recomendada"
                  : "TikTok pronto para publicar"}
              </div>
            </div>
          </div>

          <div className="profile-summary-list">
            <div className="profile-summary-row">
              <span>E-mail</span>
              <strong>
                {draft.email || "Não definido"}
                {emailVerified && draft.email ? " (Confirmado)" : ""}
              </strong>
            </div>
            <div className="profile-summary-row">
              <span>Telefone</span>
              <strong>{draft.phone || "Não definido"}</strong>
            </div>
          </div>

          <div className="profile-account-actions">
            <button
              type="button"
              onClick={onReconnectTikTok}
              className="btn morf-button btn--block tiktok-btn"
            >
              <TikTokIcon size={16} className="tiktok-btn-icon" />
              <span>{tiktokConnected === false ? "Reconectar TikTok" : "Atualizar conexão TikTok"}</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="btn morf-button btn--block btn--danger"
            >
              Sair da conta
            </button>
          </div>
        </GlassPanel>

        <GlassPanel className="profile-card" ariaLabel="Editar dados do perfil">
          <form className="profile-form" onSubmit={(e) => void handleSubmit(e)}>
            <h3 className="profile-section-heading">Informações pessoais</h3>

            <div className="profile-grid">
              <label className="profile-field">
                <span className="field-label">Nome</span>
                <input
                  type="text"
                  className="morf-well profile-input"
                  value={draft.fullName}
                  placeholder="O teu nome"
                  maxLength={80}
                  onChange={(e) => setDraft((d) => ({ ...d, fullName: e.target.value }))}
                />
              </label>

              <label className="profile-field">
                <span className="field-label">Arroba / Nome artístico</span>
                <input
                  type="text"
                  className="morf-well profile-input"
                  value={draft.handle}
                  placeholder="@oteuperfil"
                  maxLength={50}
                  onChange={(e) => setDraft((d) => ({ ...d, handle: e.target.value }))}
                />
              </label>

              <label className="profile-field">
                <span className="field-label">E-mail</span>
                <input
                  type="email"
                  className="morf-well profile-input"
                  value={draft.email}
                  placeholder="teu@email.com"
                  maxLength={120}
                  onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
                />
              </label>

              <label className="profile-field">
                <span className="field-label">Número de telefone</span>
                <input
                  type="tel"
                  className="morf-well profile-input"
                  value={draft.phone}
                  placeholder="+351 / +55 ..."
                  maxLength={32}
                  onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
                />
              </label>
            </div>

            <label className="profile-field">
              <span className="field-label">Notas / Descrição</span>
              <textarea
                className="morf-well profile-input profile-textarea"
                rows={3}
                value={draft.bio}
                placeholder="Notas sobre o teu canal, estilos favoritos ou contacto…"
                maxLength={280}
                onChange={(e) => setDraft((d) => ({ ...d, bio: e.target.value }))}
              />
            </label>

            <div className="profile-form-footer">
              <button
                type="submit"
                disabled={saving}
                className="btn morf-button btn--hero profile-save-btn"
              >
                {saving ? "A guardar…" : "Guardar informações"}
              </button>
              {savedOk && (
                <span className="profile-saved-msg" role="status">
                  Informações guardadas.
                </span>
              )}
            </div>
          </form>
        </GlassPanel>
      </div>
    </section>
  );
});
ProfileSection.displayName = "ProfileSection";
