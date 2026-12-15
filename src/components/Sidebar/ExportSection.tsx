import { memo } from "react";
import { TikTokIcon } from "../icons/TikTokIcon";
import { AuthUser } from "./AuthBar";
import {
  CheckboxRow,
  ControlSection,
  GlassPanel,
  SelectField,
  cn,
} from "../ui/MorfControls";
import { TikTokExport, type ExportedVideoItem } from "../TikTokExport";

const RESOLUTION_OPTIONS = [
  { value: "1080x1920", label: "TikTok 9:16 · 1080×1920" },
  { value: "720x1280", label: "Vertical 9:16 · 720×1280" },
  { value: "854x480", label: "480p · 854×480" },
  { value: "1280x720", label: "720p · 1280×720" },
  { value: "1920x1080", label: "1080p · 1920×1080" },
];

const FPS_OPTIONS = [
  { value: "30", label: "30 fps" },
  { value: "60", label: "60 fps" },
];

const TIMER_POSITION_OPTIONS = [
  { value: "top", label: "Topo do vídeo" },
  { value: "bottom", label: "Base do vídeo" },
];

const PUBLISH_MODE_OPTIONS = [
  { value: "draft", label: "Rascunho (Inbox)" },
  { value: "direct", label: "Publicar Diretamente" },
];

export interface AutoPublishStatus {
  state: "idle" | "sending" | "success" | "needs_login" | "error";
  message?: string;
  publishId?: string;
}

export interface EnsureExportResult {
  blockedByQuota?: boolean;
  video: ExportedVideoItem | null;
}

interface ExportSectionProps {
  resolution: string;
  fps: number;
  showTimer: boolean;
  timerPosition: "top" | "bottom";
  exportState: { active: boolean; phase: string; progress: number; etaSec: number; error: string | null };
  autoPublishTikTok: boolean;
  publishMode: "draft" | "direct";
  autoPublishStatus: AutoPublishStatus;
  user: AuthUser | null;
  exportedVideos: ExportedVideoItem[];
  selectedVideo: ExportedVideoItem | null;
  exportsRemaining: number;
  maxFreeExports: number;
  isUnlimited: boolean;
  onResolutionChange: (v: string) => void;
  onFpsChange: (v: number) => void;
  onShowTimerChange: (v: boolean) => void;
  onTimerPositionChange: (v: "top" | "bottom") => void;
  onExport: () => Promise<ExportedVideoItem | null>;
  onExportOnly: () => Promise<EnsureExportResult>;
  onCancelExport: () => void;
  onToggleAutoPublish: () => void;
  onPublishModeChange: (v: "draft" | "direct") => void;
  onSelectExportedVideo: (id: string) => void;
  onDownloadExportedVideo: (item: ExportedVideoItem) => void;
  onRemoveExportedVideo: (id: string) => void;
  onLoginWithTikTok: () => void;
  onOpenUnlockModal: () => void;
  onPublishBlob: (mode: "draft" | "direct", blob: Blob) => Promise<{ publishId?: string; error?: string }>;
}

const fmtEta = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const fmtSize = (bytes: number) => {
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

const fmtTimeStamp = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const ExportSection = memo<ExportSectionProps>(({
  resolution,
  fps,
  showTimer,
  timerPosition,
  exportState,
  autoPublishTikTok,
  publishMode,
  autoPublishStatus,
  user,
  exportedVideos,
  selectedVideo,
  exportsRemaining,
  maxFreeExports,
  isUnlimited,
  onResolutionChange,
  onFpsChange,
  onShowTimerChange,
  onTimerPositionChange,
  onExport,
  onExportOnly,
  onCancelExport,
  onToggleAutoPublish,
  onPublishModeChange,
  onSelectExportedVideo,
  onDownloadExportedVideo,
  onRemoveExportedVideo,
  onLoginWithTikTok,
  onOpenUnlockModal,
  onPublishBlob,
}) => (
  <ControlSection id="export" title="Exportar Vídeo">
    <GlassPanel ariaLabel="Exportar vídeo">
      <div className="export-options">
        <SelectField
          label="Resolução"
          value={resolution}
          onChange={onResolutionChange}
          options={RESOLUTION_OPTIONS}
        />
        <SelectField
          label="FPS"
          value={String(fps)}
          onChange={(value) => onFpsChange(Number(value))}
          options={FPS_OPTIONS}
        />
        <CheckboxRow
          label="Cronômetro no vídeo"
          checked={showTimer}
          onChange={onShowTimerChange}
        />
        {showTimer && (
          <SelectField
            label="Posição do cronômetro"
            value={timerPosition}
            onChange={(value) => onTimerPositionChange(value as "top" | "bottom")}
            options={TIMER_POSITION_OPTIONS}
          />
        )}

        <div className={cn("export-quota-card", isUnlimited && "is-unlimited", !isUnlimited && exportsRemaining === 0 && "is-exhausted")}>
          <div className="export-quota-text">
            <strong>
              {isUnlimited
                ? "Exportações ilimitadas"
                : `Exportações restantes: ${exportsRemaining}/${maxFreeExports}`}
            </strong>
            <span>
              {isUnlimited
                ? "Conta e e-mail verificados."
                : exportsRemaining === 0
                  ? "Limite gratuito atingido."
                  : "Mesma regra com ou sem TikTok."}
            </span>
          </div>
          {!isUnlimited && (
            <button
              type="button"
              className="btn btn--mini export-quota-unlock-btn"
              onClick={onOpenUnlockModal}
            >
              Desbloquear
            </button>
          )}
        </div>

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
              onClick={onCancelExport}
              className="btn morf-button btn--block btn--danger"
            >
              Cancelar exportação
            </button>
          </div>
        ) : (
          <>
            <div className={cn("tiktok-auto-wrap", autoPublishTikTok && "is-on")}>
              <div className={cn("tiktok-auto-card", autoPublishTikTok && "is-on")}>
                <div className="tiktok-auto-info">
                  <div className="tt-title">
                    <TikTokIcon size={16} className="tt-icon" />
                    <span>Publicar no TikTok automaticamente</span>
                  </div>
                  <div className="tt-sub">
                    {autoPublishTikTok
                      ? user
                        ? "Após exportar, o vídeo é enviado direto."
                        : "Ativado — entra com o TikTok para enviar automaticamente."
                      : "Desativado — só faz download."}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPublishTikTok}
                  aria-label="Auto-publicar no TikTok após exportar"
                  className="tiktok-auto-switch-btn"
                  onClick={onToggleAutoPublish}
                >
                  <span aria-hidden="true" className={cn("switch morf-switch", autoPublishTikTok && "is-on")}>
                    <span className="switch-thumb" />
                  </span>
                </button>
              </div>

              {autoPublishTikTok && (
                <div className="tiktok-auto-expand">
                  <SelectField
                    label="Modo de publicação"
                    value={publishMode}
                    onChange={(value) => onPublishModeChange(value as "draft" | "direct")}
                    options={PUBLISH_MODE_OPTIONS}
                  />
                  {!user && (
                    <span className="tiktok-auto-warn">
                      Entra com o TikTok para ativar o envio automático assim que o download terminar.
                    </span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void onExport()}
              className="btn morf-button btn--block btn--hero export-primary-btn"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
                <path d="M8 5.5v13l10-6.5-10-6.5z" />
              </svg>
              <span>
                {!isUnlimited && exportsRemaining === 0
                  ? "Desbloquear para exportar"
                  : "Exportar vídeo"}
              </span>
            </button>

            {autoPublishStatus.state !== "idle" && (
              <div className={cn("tiktok-auto-status", `is-${autoPublishStatus.state}`)} role="status">
                <TikTokIcon size={15} className="tiktok-auto-status-icon" />
                <span>
                  {autoPublishStatus.message}
                  {autoPublishStatus.publishId ? ` · ID: ${autoPublishStatus.publishId}` : ""}
                </span>
              </div>
            )}

            {exportState.error && <p className="export-error">{exportState.error}</p>}
            <p>Exporta o áudio completo com a duração exata da faixa — o download começa sozinho no fim.</p>
          </>
        )}

        {exportedVideos.length > 0 && (
          <div className="exported-videos">
            <div className="exported-videos-head">
              <h3 className="exported-videos-title">Vídeos exportados</h3>
              <span className="exported-videos-count">{exportedVideos.length}</span>
            </div>

            {selectedVideo && (
              <div className="exported-video-preview">
                <video
                  key={selectedVideo.id}
                  src={selectedVideo.url}
                  controls
                  playsInline
                  preload="metadata"
                  className="exported-video-player"
                />
              </div>
            )}

            <div className="exported-video-list" role="radiogroup" aria-label="Selecionar vídeo exportado">
              {exportedVideos.map((item) => {
                const isSelected = selectedVideo?.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={cn("exported-video-item", isSelected && "is-selected")}
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      className="exported-video-select"
                      onClick={() => onSelectExportedVideo(item.id)}
                    >
                      <span className={cn("exported-video-dot", isSelected && "is-selected")} aria-hidden="true" />
                      <span className="exported-video-meta">
                        <span className="exported-video-name">{item.name}</span>
                        <span className="exported-video-sub">
                          {item.resolution.replace("x", "×")} · {item.fps}fps · {fmtSize(item.size)} · {fmtTimeStamp(item.createdAt)}
                        </span>
                      </span>
                    </button>
                    <div className="exported-video-actions">
                      <button
                        type="button"
                        className="btn morf-button btn--mini exported-video-btn"
                        aria-label={`Baixar ${item.name}`}
                        title="Baixar vídeo"
                        onClick={() => onDownloadExportedVideo(item)}
                      >
                        <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 4v11m0 0l-4-4m4 4l4-4M4 19h16" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="btn morf-button btn--mini exported-video-btn exported-video-btn--del"
                        aria-label={`Remover ${item.name}`}
                        title="Remover da lista"
                        onClick={() => onRemoveExportedVideo(item.id)}
                      >
                        <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                          <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <TikTokExport
          user={user}
          selectedVideo={selectedVideo}
          loginWithTikTok={onLoginWithTikTok}
          onEnsureExport={onExportOnly}
          onPublishBlob={onPublishBlob}
        />
      </div>
    </GlassPanel>
  </ControlSection>
));
ExportSection.displayName = "ExportSection";
