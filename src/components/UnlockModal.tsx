import { FormEvent, memo, useEffect, useState } from "react";
import { TikTokIcon } from "./icons/TikTokIcon";
import { cn } from "./ui/MorfControls";
import type { AuthUser } from "./Sidebar/AuthBar";
import {
  MAX_FREE_EXPORTS,
  isValidEmail,
  isValidPhone,
  type ExportQuotaState,
} from "../lib/exportQuota";
import {
  isEmailAuthConfigured,
  sendEmailConfirmation,
  verifyEmailCode,
} from "../lib/emailVerification";

interface UnlockModalProps {
  open: boolean;
  user: AuthUser | null;
  quota: ExportQuotaState;
  remainingExports: number;
  externalNotice?: string | null;
  onClose: () => void;
  onUpdateDraft: (patch: Partial<ExportQuotaState>) => void;
  onEmailConfirmed: (payload: { fullName: string; phone: string; verifiedEmail: string }) => void;
  onConnectTikTok: (payload: { fullName: string; phone: string; verifiedEmail: string }) => void;
  onFinalizeUnlock: (payload: { fullName: string; phone: string; verifiedEmail: string }) => Promise<void> | void;
}

export const UnlockModal = memo<UnlockModalProps>(({
  open,
  user,
  quota,
  remainingExports,
  externalNotice,
  onClose,
  onUpdateDraft,
  onEmailConfirmed,
  onConnectTikTok,
  onFinalizeUnlock,
}) => {
  const [fullName, setFullName] = useState(quota.fullName || user?.display_name || "");
  const [phone, setPhone] = useState(quota.phone || "");
  const [email, setEmail] = useState(quota.verifiedEmail || "");
  const [otpCode, setOtpCode] = useState("");
  const [emailSentTo, setEmailSentTo] = useState<string | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFullName((prev) => quota.fullName || prev || user?.display_name || "");
    setPhone((prev) => quota.phone || prev || "");
    setEmail((prev) => quota.verifiedEmail || prev || "");
    setErrorMsg(null);
    if (externalNotice) setInfoMsg(externalNotice);
  }, [open, quota.fullName, quota.phone, quota.verifiedEmail, user?.display_name, externalNotice]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const cleanName = fullName.trim();
  const cleanPhone = phone.trim();
  const cleanEmail = email.trim().toLowerCase();
  const emailAlreadyConfirmed =
    quota.emailVerified &&
    Boolean(quota.verifiedEmail) &&
    quota.verifiedEmail.toLowerCase() === cleanEmail;

  const fieldsValid =
    cleanName.length >= 2 && isValidPhone(cleanPhone) && isValidEmail(cleanEmail);
  const stepTwoReady = emailAlreadyConfirmed && cleanName.length >= 2 && isValidPhone(cleanPhone);
  const limitReached = remainingExports === 0;
  const supabaseReady = isEmailAuthConfigured();

  const validateBaseFields = (): boolean => {
    if (cleanName.length < 2) {
      setErrorMsg("Insere o teu nome completo.");
      return false;
    }
    if (!isValidPhone(cleanPhone)) {
      setErrorMsg("Insere um número de telemóvel válido.");
      return false;
    }
    if (!isValidEmail(cleanEmail)) {
      setErrorMsg("Insere um endereço de e-mail válido.");
      return false;
    }
    return true;
  };

  const handleSendConfirmation = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!validateBaseFields()) return;

    onUpdateDraft({
      fullName: cleanName,
      phone: cleanPhone,
      verifiedEmail: emailAlreadyConfirmed ? quota.verifiedEmail : cleanEmail,
      emailVerified: emailAlreadyConfirmed,
    });

    if (emailAlreadyConfirmed) {
      if (user) {
        setFinalizing(true);
        try {
          await onFinalizeUnlock({ fullName: cleanName, phone: cleanPhone, verifiedEmail: cleanEmail });
        } finally {
          setFinalizing(false);
        }
      }
      return;
    }

    setSendingEmail(true);
    try {
      const res = await sendEmailConfirmation(cleanEmail);
      if (!res.ok) {
        setErrorMsg(res.error || "Não foi possível enviar o e-mail de confirmação.");
        return;
      }
      setEmailSentTo(cleanEmail);
      setInfoMsg(
        `Enviámos uma confirmação para ${cleanEmail}. Clica no link do e-mail ou insere o código de confirmação abaixo.`
      );
    } finally {
      setSendingEmail(false);
    }
  };

  const handleVerifyCode = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!validateBaseFields()) return;
    if (!otpCode.trim()) {
      setErrorMsg("Insere o código de confirmação enviado para o teu e-mail.");
      return;
    }

    setVerifyingCode(true);
    try {
      const res = await verifyEmailCode(cleanEmail, otpCode);
      if (!res.ok || !res.verifiedEmail) {
        setErrorMsg(res.error || "Código inválido ou expirado.");
        return;
      }
      const confirmedEmail = res.verifiedEmail;
      setEmail(confirmedEmail);
      setOtpCode("");
      onEmailConfirmed({
        fullName: cleanName,
        phone: cleanPhone,
        verifiedEmail: confirmedEmail,
      });

      if (user) {
        setFinalizing(true);
        try {
          await onFinalizeUnlock({
            fullName: cleanName,
            phone: cleanPhone,
            verifiedEmail: confirmedEmail,
          });
        } finally {
          setFinalizing(false);
        }
      } else {
        setInfoMsg("E-mail confirmado. Conecta a tua conta TikTok para concluir o desbloqueio.");
      }
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleChangeEmail = () => {
    setEmailSentTo(null);
    setOtpCode("");
    setErrorMsg(null);
    setInfoMsg(null);
    onUpdateDraft({ emailVerified: false });
  };

  return (
    <div
      className="unlock-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="unlock-modal">
        <div className="unlock-modal-head">
          <div>
            <span className="unlock-modal-kicker">
              {limitReached
                ? `Limite de ${MAX_FREE_EXPORTS} exportações atingido`
                : `Exportações restantes: ${remainingExports}/${MAX_FREE_EXPORTS}`}
            </span>
            <h2 id="unlock-modal-title" className="unlock-modal-title">
              Desbloquear exportações ilimitadas
            </h2>
          </div>
          <button
            type="button"
            className="unlock-modal-close"
            onClick={onClose}
            aria-label="Fechar janela de desbloqueio"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <p className="unlock-modal-lead">
          {limitReached
            ? "Concluíste as 3 exportações iniciais. Confirma os teus dados e liga a tua conta TikTok para exportar sem limites e publicar diretamente."
            : "Vincula o teu nome, telemóvel, e-mail confirmado e conta TikTok para libertar exportações ilimitadas sem perder o projeto atual."}
        </p>

        <div className="unlock-steps" aria-label="Progresso do desbloqueio">
          <div className={cn("unlock-step", !stepTwoReady ? "is-current" : "is-done")}>
            <span className="unlock-step-num">1</span>
            <span>Dados e confirmação de e-mail</span>
          </div>
          <div className={cn("unlock-step", stepTwoReady && !user && "is-current", stepTwoReady && Boolean(user) && "is-done")}>
            <span className="unlock-step-num">2</span>
            <span>Conectar TikTok</span>
          </div>
        </div>

        {!stepTwoReady ? (
          <form className="unlock-form" onSubmit={(e) => void handleSendConfirmation(e)}>
            <label className="unlock-field">
              <span className="field-label">Nome completo</span>
              <input
                type="text"
                required
                className="unlock-input"
                placeholder="O teu nome"
                maxLength={80}
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  onUpdateDraft({ fullName: e.target.value });
                }}
              />
            </label>

            <label className="unlock-field">
              <span className="field-label">Número de telemóvel</span>
              <input
                type="tel"
                required
                className="unlock-input"
                placeholder="+351 912 345 678"
                maxLength={32}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  onUpdateDraft({ phone: e.target.value });
                }}
              />
              <span className="unlock-field-hint">Sem verificação por SMS.</span>
            </label>

            <label className="unlock-field">
              <span className="field-label">E-mail (requer confirmação)</span>
              <div className="unlock-email-row">
                <input
                  type="email"
                  required
                  className="unlock-input"
                  placeholder="nome@dominio.com"
                  maxLength={120}
                  value={email}
                  disabled={Boolean(emailSentTo)}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    onUpdateDraft({ emailVerified: false, verifiedEmail: e.target.value });
                  }}
                />
                {emailSentTo && (
                  <button
                    type="button"
                    className="btn unlock-secondary-btn"
                    onClick={handleChangeEmail}
                  >
                    Alterar
                  </button>
                )}
              </div>
            </label>

            {!supabaseReady && (
              <div className="unlock-status-box is-error" role="alert">
                Configuração do Supabase Auth necessária no ambiente para enviar o e-mail de confirmação.
              </div>
            )}

            {infoMsg && (
              <div className="unlock-status-box is-info" role="status">
                {infoMsg}
              </div>
            )}

            {errorMsg && (
              <div className="unlock-status-box is-error" role="alert">
                {errorMsg}
              </div>
            )}

            {emailSentTo ? (
              <div className="unlock-otp-box">
                <label className="unlock-field">
                  <span className="field-label">Código de confirmação do e-mail</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="unlock-input unlock-otp-input"
                    placeholder="000000"
                    maxLength={12}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                  />
                </label>
                <div className="unlock-otp-actions">
                  <button
                    type="button"
                    className="btn btn--hero btn--block"
                    disabled={verifyingCode || finalizing}
                    onClick={() => void handleVerifyCode()}
                  >
                    {verifyingCode ? "A validar código…" : "Confirmar e-mail"}
                  </button>
                  <button
                    type="submit"
                    className="btn btn--block unlock-secondary-btn"
                    disabled={sendingEmail}
                  >
                    {sendingEmail ? "A reenviar…" : "Reenviar e-mail de confirmação"}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="submit"
                className="btn btn--hero btn--block"
                disabled={sendingEmail || !supabaseReady || !fieldsValid}
              >
                {sendingEmail ? "A enviar confirmação…" : "Enviar confirmação para o e-mail"}
              </button>
            )}
          </form>
        ) : (
          <div className="unlock-step-two">
            <div className="unlock-verified-summary">
              <div>
                <span>Nome</span>
                <strong>{cleanName}</strong>
              </div>
              <div>
                <span>Telemóvel</span>
                <strong>{cleanPhone}</strong>
              </div>
              <div>
                <span>E-mail confirmado</span>
                <strong>{quota.verifiedEmail}</strong>
              </div>
            </div>

            {infoMsg && (
              <div className="unlock-status-box is-info" role="status">
                {infoMsg}
              </div>
            )}

            {errorMsg && (
              <div className="unlock-status-box is-error" role="alert">
                {errorMsg}
              </div>
            )}

            {user ? (
              <button
                type="button"
                className="btn btn--hero btn--block"
                disabled={finalizing}
                onClick={() =>
                  void onFinalizeUnlock({
                    fullName: cleanName,
                    phone: cleanPhone,
                    verifiedEmail: quota.verifiedEmail || cleanEmail,
                  })
                }
              >
                {finalizing ? "A concluir…" : "Concluir desbloqueio ilimitado"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--hero btn--block tiktok-btn"
                onClick={() =>
                  onConnectTikTok({
                    fullName: cleanName,
                    phone: cleanPhone,
                    verifiedEmail: quota.verifiedEmail || cleanEmail,
                  })
                }
              >
                <TikTokIcon size={18} className="tiktok-btn-icon tiktok-btn-icon--light" />
                <span>Conectar conta TikTok para desbloquear</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn--block unlock-secondary-btn"
              onClick={handleChangeEmail}
            >
              Editar dados ou e-mail
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
UnlockModal.displayName = "UnlockModal";
