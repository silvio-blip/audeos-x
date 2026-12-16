import { memo } from "react";
import { TikTokIcon } from "../icons/TikTokIcon";

export interface AuthUser {
  id: string;
  display_name: string;
  avatar_url: string;
  provider: string;
  email_is_synthetic: boolean;
}

interface AuthBarProps {
  user: AuthUser | null;
  authLoading: boolean;
  authError?: string | null;
  tiktokConnected: boolean | null;
  displayNameOverride?: string;
  onLogin: () => void;
  onOpenProfile: () => void;
  onLogout: () => void;
}

export const AuthBar = memo<AuthBarProps>(({
  user,
  authLoading,
  authError,
  tiktokConnected,
  displayNameOverride,
  onLogin,
  onOpenProfile,
  onLogout,
}) => {
  const shownName = displayNameOverride?.trim() || user?.display_name || "Usuário TikTok";

  return (
    <div className="auth-bar">
      {user ? (
        <div className="auth-user">
          <button
            type="button"
            className="auth-user-trigger"
            onClick={onOpenProfile}
            title="Abrir perfil"
          >
            {user.avatar_url ? (
              <img src={user.avatar_url} alt={shownName} className="auth-avatar" />
            ) : (
              <div className="auth-avatar auth-avatar--fallback">
                {shownName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="auth-user-meta">
              <div className="auth-user-name">{shownName}</div>
              <div className="auth-user-sub">
                {user.email_is_synthetic ? "Conta TikTok" : user.provider}
              </div>
              {tiktokConnected === true && (
                <div className="auth-status auth-status--ok">● TikTok conectado — pode publicar</div>
              )}
              {tiktokConnected === false && (
                <div className="auth-status auth-status--warn">● Reconectar necessário</div>
              )}
            </div>
          </button>
          <div className="auth-actions">
            <button type="button" onClick={onOpenProfile} className="btn btn--mini auth-action">
              Perfil
            </button>
            {tiktokConnected === false ? (
              <button type="button" onClick={onLogin} className="btn btn--hero btn--mini auth-action">
                Reconectar
              </button>
            ) : (
              <button type="button" onClick={onLogout} className="btn btn--mini auth-action">
                Sair
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onLogin}
            disabled={authLoading}
            className="btn btn--hero btn--block auth-login-btn"
          >
            <TikTokIcon size={18} />
            <span>{authLoading ? "Entrando com TikTok…" : "Entrar com TikTok"}</span>
          </button>
          {authError && <div className="auth-status auth-status--warn">{authError}</div>}
        </>
      )}
    </div>
  );
});
AuthBar.displayName = "AuthBar";
