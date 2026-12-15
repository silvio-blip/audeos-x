import { memo, useCallback, useState } from "react";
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
  onEnsureExport: () => Promise<{ blockedByQuota?: boolean; video: ExportedVideoItem | null }>;
  onPublishBlob: (mode: "draft" | "direct", blob: Blob) => Promise<{ publishId?: string; error?: string }>;
}

export const TikTokExport = memo<TikTokExportProps>(({
  user,
  selectedVideo,
  loginWithTikTok,
  onEnsureExport,
  onPublishBlob,
}) => {
  const [publishState, setPublishState] = useState<{
    active: boolean;
    phase: string;
    progress: number;
    publishId?: string;
    error: string | null;
  }>({ active: false, phase: "", progress: 0, publishId: undefined, error: null });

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
      const ensureRes = await onEnsureExport();
      if (ensureRes.blockedByQuota) {
        setPublishState({
          active: false,
          phase: "",
          progress: 0,
          publishId: undefined,
          error: null,
        });
        return;
      }
      targetVideo = ensureRes.video;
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
      progress: 55,
      publishId: undefined,
      error: null,
    });

    const result = await onPublishBlob(publishMode, targetVideo.blob);
    if (result.error) {
      setPublishState({
        active: false,
        phase: "",
        progress: 0,
        publishId: undefined,
        error: result.error,
      });
      return;
    }

    setPublishState({
      active: false,
      phase: "Concluído",
      progress: 100,
      publishId: result.publishId,
      error: null,
    });
  }, [user, selectedVideo, onEnsureExport, onPublishBlob]);

  return (
    <div className="tiktok-export">
      <h3 className="tiktok-export-heading">Publicar no TikTok</h3>
      {user ? (
        <>
          <div className="tiktok-export-user">
            Conectado como: <strong>{user.display_name}</strong>
          </div>
          {selectedVideo && (
            <div className="tiktok-export-target">
              Vídeo selecionado: <strong>{selectedVideo.name}</strong>
            </div>
          )}
          <div className="tiktok-export-actions">
            <button
              type="button"
              disabled={publishState.active}
              onClick={() => void handleTikTokPublish("draft")}
              className="btn morf-button btn--block tiktok-btn"
            >
              <TikTokIcon size={18} className="tiktok-btn-icon" />
              <span>{publishState.active ? "Enviando…" : "Enviar como Rascunho (Inbox)"}</span>
            </button>
            <button
              type="button"
              disabled={publishState.active}
              onClick={() => void handleTikTokPublish("direct")}
              className="btn morf-button btn--block btn--hero tiktok-btn"
            >
              <TikTokIcon size={18} className="tiktok-btn-icon tiktok-btn-icon--light" />
              <span>{publishState.active ? "Publicando…" : "Publicar Diretamente"}</span>
            </button>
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
            <p className="tiktok-export-success">
              <TikTokIcon size={15} className="tiktok-btn-icon" />
              <span>Publicado no TikTok! ID: {publishState.publishId}</span>
            </p>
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
