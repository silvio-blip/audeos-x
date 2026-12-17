import { memo, useCallback, useEffect, useRef, useState } from "react";
import { TikTokIcon } from "./icons/TikTokIcon";
import type { AuthUser } from "./Sidebar/AuthBar";

export interface ExportedVideoItem {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  size: number;
  resolution: string;
  fps: number;
  createdAt: number;
}

interface TikTokExportProps {
  user: AuthUser | null;
  selectedVideo: ExportedVideoItem | null;
  loginWithTikTok: () => void;
  onEnsureExport: () => Promise<ExportedVideoItem | null>;
  onPublishBlob: (
    mode: "draft" | "direct",
    blob: Blob,
    onProgress?: (phase: string, progress: number) => void
  ) => Promise<{ publishId?: string; status?: string; privacyUsed?: string; creatorUsername?: string; error?: string }>;
  onCheckPublishStatus?: (publishId: string) => Promise<{ status?: string; error?: string }>;
}

const VIDEO_MAX_BYTES = 500 * 1024 * 1024; // 500 MB
const VIDEO_EXTS = [".mp4", ".mov", ".webm", ".mkv", ".avi"];

const fmtSize = (bytes: number) => {
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

export const TikTokExport = memo<TikTokExportProps>(({
  user,
  selectedVideo,
  loginWithTikTok,
  onEnsureExport,
  onPublishBlob,
  onCheckPublishStatus,
}) => {
  const [publishState, setPublishState] = useState<{
    active: boolean;
    phase: string;
    progress: number;
    publishId?: string;
    status?: string;
    privacyUsed?: string;
    creatorUsername?: string;
    checkingStatus?: boolean;
    error: string | null;
  }>({
    active: false,
    phase: "",
    progress: 0,
    publishId: undefined,
    status: undefined,
    privacyUsed: undefined,
    creatorUsername: undefined,
    checkingStatus: false,
    error: null,
  });

  const [directVideoFile, setDirectVideoFile] = useState<{ file: File; url: string } | null>(null);
  const directVideoUrlRef = useRef<string | null>(null);
  const directVideoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    directVideoUrlRef.current = directVideoFile?.url ?? null;
  }, [directVideoFile]);

  useEffect(() => {
    return () => {
      if (directVideoUrlRef.current) {
        URL.revokeObjectURL(directVideoUrlRef.current);
      }
    };
  }, []);

  const handleTikTokPublish = useCallback(async (publishMode: "draft" | "direct") => {
    if (!user) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "Faça login com TikTok primeiro.",
      });
      return;
    }

    let targetVideo = selectedVideo;
    if (!targetVideo) {
      setPublishState({
        active: true,
        phase: "A gerar vídeo antes de enviar…",
        progress: 15,
        publishId: undefined,
        error: null,
      });
      targetVideo = await onEnsureExport();
      if (!targetVideo) {
        setPublishState({
          active: false,
          phase: "",
          progress: 0,
          publishId: undefined,
          error: "Exporte um vídeo primeiro (carregue um áudio válido).",
        });
        return;
      }
    }

    setPublishState({
      active: true,
      phase: `A enviar "${targetVideo.name}" para o TikTok…`,
      progress: 25,
      publishId: undefined,
      status: undefined,
      error: null,
    });

    const result = await onPublishBlob(publishMode, targetVideo.blob, (phase, progress) => {
      setPublishState((prev) => ({ ...prev, active: true, phase, progress }));
    });
    if (result.error) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        status: undefined,
        error: result.error,
      });
      return;
    }

    setPublishState({
      active: false,
      phase: "Concluído",
      progress: 100,
      publishId: result.publishId,
      status: result.status,
      privacyUsed: result.privacyUsed,
      creatorUsername: result.creatorUsername,
      checkingStatus: false,
      error: null,
    });
  }, [user, selectedVideo, onEnsureExport, onPublishBlob]);

  const handleDirectVideoChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!VIDEO_EXTS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: `Formato não suportado (${file.name}). Use MP4, MOV, WEBM, MKV ou AVI.`,
      });
      return;
    }
    if (file.size === 0) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "O arquivo de vídeo selecionado está vazio.",
      });
      return;
    }
    if (file.size > VIDEO_MAX_BYTES) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: `Vídeo muito grande (${fmtSize(file.size)}). Máximo 500 MB.`,
      });
      return;
    }
    if (directVideoUrlRef.current) {
      URL.revokeObjectURL(directVideoUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    setPublishState((prev) => ({ ...prev, error: null, publishId: undefined }));
    setDirectVideoFile({ file, url });
  }, []);

  const handleRemoveDirectVideo = useCallback(() => {
    if (directVideoFile) {
      URL.revokeObjectURL(directVideoFile.url);
    }
    setDirectVideoFile(null);
  }, [directVideoFile]);

  const handlePublishDirectVideo = useCallback(async (publishMode: "draft" | "direct") => {
    if (!user) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "Faça login com TikTok primeiro.",
      });
      return;
    }
    if (!directVideoFile) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: "Selecione um arquivo de vídeo primeiro.",
      });
      return;
    }

    setPublishState({
      active: true,
      phase: `A enviar "${directVideoFile.file.name}" para o TikTok…`,
      progress: 25,
      publishId: undefined,
      status: undefined,
      error: null,
    });

    const result = await onPublishBlob(publishMode, directVideoFile.file, (phase, progress) => {
      setPublishState((prev) => ({ ...prev, active: true, phase, progress }));
    });
    if (result.error) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        status: undefined,
        error: result.error,
      });
      return;
    }

    setPublishState({
      active: false,
      phase: "Concluído",
      progress: 100,
      publishId: result.publishId,
      status: result.status,
      privacyUsed: result.privacyUsed,
      creatorUsername: result.creatorUsername,
      checkingStatus: false,
      error: null,
    });
  }, [user, directVideoFile, onPublishBlob]);

  const handleRecheckStatus = useCallback(async () => {
    if (!onCheckPublishStatus || !publishState.publishId) return;
    setPublishState((prev) => ({ ...prev, checkingStatus: true, error: null }));
    const res = await onCheckPublishStatus(publishState.publishId);
    if (res.error) {
      setPublishState((prev) => ({ ...prev, checkingStatus: false, status: res.status ?? prev.status, error: res.error || null }));
      return;
    }
    setPublishState((prev) => ({
      ...prev,
      checkingStatus: false,
      status: res.status || prev.status,
      error: null,
    }));
  }, [onCheckPublishStatus, publishState.publishId]);

  return (
    <div className="tiktok-export">
      <h3 className="tiktok-export-heading">Publicar no TikTok</h3>

      {user ? (
        <>
          <div className="tiktok-export-user">
            Conectado como: <strong>{user.display_name}</strong>
          </div>

          {/* Upload direto de vídeo */}
          <div className="tiktok-direct-upload">
            <div className="tiktok-video-drop">
              <input
                type="file"
                accept=".mp4,.mov,.webm,.mkv,.avi"
                ref={directVideoInputRef}
                onChange={handleDirectVideoChange}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => directVideoInputRef.current?.click()}
                className="btn morf-button btn--block btn--outline"
              >
                <TikTokIcon size={16} className="tiktok-btn-icon" />
                <span>Selecionar vídeo para publicar diretamente</span>
              </button>
              <p className="tiktok-video-hint">MP4 · MOV · WEBM · MKV · AVI · até 500 MB</p>
            </div>
            {directVideoFile && (
              <div className="tiktok-video-selected">
                <span className="tiktok-video-name">{directVideoFile.file.name}</span>
                <span className="tiktok-video-size">{fmtSize(directVideoFile.file.size)}</span>
                <button
                  type="button"
                  onClick={handleRemoveDirectVideo}
                  className="btn morf-button btn--mini btn--danger"
                  aria-label="Remover vídeo selecionado"
                >
                  ✕
                </button>
              </div>
            )}
          </div>

          {directVideoFile ? (
            <div className="tiktok-export-target">
              Vídeo para publicar: <strong>{directVideoFile.file.name}</strong>
            </div>
          ) : selectedVideo && (
            <div className="tiktok-export-target">
              Vídeo da exportação: <strong>{selectedVideo.name}</strong>
            </div>
          )}

          <div className="tiktok-export-actions">
            {directVideoFile ? (
              <>
                <button
                  type="button"
                  disabled={publishState.active}
                  onClick={() => void handlePublishDirectVideo("draft")}
                  className="btn morf-button btn--block tiktok-btn"
                >
                  <TikTokIcon size={18} className="tiktok-btn-icon" />
                  <span>{publishState.active ? "Enviando…" : "Enviar Vídeo como Rascunho"}</span>
                </button>
                <button
                  type="button"
                  disabled={publishState.active}
                  onClick={() => void handlePublishDirectVideo("direct")}
                  className="btn morf-button btn--block btn--hero tiktok-btn"
                >
                  <TikTokIcon size={18} className="tiktok-btn-icon tiktok-btn-icon--light" />
                  <span>{publishState.active ? "Publicando…" : "Publicar Vídeo Diretamente"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={publishState.active || !selectedVideo}
                  onClick={() => void handleTikTokPublish("draft")}
                  className="btn morf-button btn--block tiktok-btn"
                >
                  <TikTokIcon size={18} className="tiktok-btn-icon" />
                  <span>{publishState.active ? "Enviando…" : "Enviar como Rascunho (Inbox)"}</span>
                </button>
                <button
                  type="button"
                  disabled={publishState.active || !selectedVideo}
                  onClick={() => void handleTikTokPublish("direct")}
                  className="btn morf-button btn--block btn--hero tiktok-btn"
                >
                  <TikTokIcon size={18} className="tiktok-btn-icon tiktok-btn-icon--light" />
                  <span>{publishState.active ? "Publicando…" : "Publicar Diretamente"}</span>
                </button>
              </>
            )}
          </div>

          {publishState.active && (
            <div className="export-progress tiktok-export-progress">
              <div className="export-progress-phase">{publishState.phase}</div>
              <div className="transport-progress">
                <span>{publishState.progress}%</span>
                <div>
                  <i style={{ width: `${publishState.progress}%` }} />
                </div>
              </div>
            </div>
          )}
          {publishState.publishId && (
            <div className="flex flex-col gap-2">
              <p className="tiktok-export-success">
                <TikTokIcon size={15} className="tiktok-btn-icon" />
                <span>
                  {(() => {
                    const acct = publishState.creatorUsername ? ` (@${publishState.creatorUsername})` : "";
                    const isSelfOnly = (publishState.privacyUsed || "").includes("SELF_ONLY");
                    if (publishState.status === "PUBLISH_COMPLETE") {
                      return isSelfOnly
                        ? `Publicado no TikTok em modo PRIVADO (Só você 🔒)${acct}. Como o app ainda está em análise do TikTok, ele não aparece no feed público — abre o teu perfil no TikTok e toca no ícone do cadeado 🔒 (Vídeos privados). ID: ${publishState.publishId}`
                        : `Publicado no perfil do TikTok${acct}! ID: ${publishState.publishId}`;
                    }
                    if (publishState.status === "SEND_TO_USER_INBOX") {
                      return `Entregue na Caixa de Entrada do TikTok${acct} (ainda NÃO publicado no perfil). Abre o app TikTok → Caixa de Entrada → Notificações do sistema e toca na notificação para finalizar/publicar. ID: ${publishState.publishId}`;
                    }
                    return `Vídeo enviado para o TikTok${acct}, mas ainda em processamento (${publishState.status || "PROCESSING"}) — ainda não aparece no perfil. Clica abaixo para verificar novamente em instantes. ID: ${publishState.publishId}`;
                  })()}
                </span>
              </p>
              {onCheckPublishStatus && (
                <button
                  type="button"
                  disabled={publishState.checkingStatus}
                  onClick={() => void handleRecheckStatus()}
                  className="btn morf-button btn--mini btn--outline"
                >
                  {publishState.checkingStatus ? "A verificar no TikTok…" : "Verificar estado no TikTok"}
                </button>
              )}
            </div>
          )}
          {publishState.error && (
            <p className="export-error">{publishState.error}</p>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={loginWithTikTok}
          className="btn morf-button btn--block btn--hero tiktok-btn"
        >
          <TikTokIcon size={18} className="tiktok-btn-icon tiktok-btn-icon--light" />
          <span>Entrar com TikTok para publicar</span>
        </button>
      )}
    </div>
  );
});
TikTokExport.displayName = "TikTokExport";
