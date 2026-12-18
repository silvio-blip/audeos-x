import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ControlSection, GlassPanel, cn } from "../ui/MorfControls";

interface TikTokLinkSectionProps {
  onImportAudio: (url: string) => void;
  loading: boolean;
  error: string | null;
  importedName: string | null;
}

const TIKTOK_URL_REGEX =
  /^(https?:\/\/(?:www\.)?(?:tiktok\.com\/@[\w.]+\/video\/\d+|vm\.tiktok\.com\/[\w-]+|vt\.tiktok\.com\/[\w-]+|tiktok\.com\/t\/[\w-]+|tiktok\.com\/v\/\d+)).*$/;

const MIN_LOADING_MS = 500;

const Spinner = ({ size = 16 }: { size?: number }) => (
  <svg
    aria-hidden="true"
    className="tiktok-link-spinner"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M12 6a6 6 0 1 0 0 12a6 6 0 0 0 0-12Z" />
  </svg>
);

export const TikTokLinkSection = memo<TikTokLinkSectionProps>(({
  onImportAudio,
  loading,
  error,
  importedName,
}) => {
  const [url, setUrl] = useState("");
  const [displayLoading, setDisplayLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Garante minimo de duracao do loading para a animacao ser visível
  useEffect(() => {
    if (loading) {
      setDisplayLoading(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    } else {
      timerRef.current = setTimeout(() => {
        setDisplayLoading(false);
        timerRef.current = null;
      }, MIN_LOADING_MS);
    }
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [loading]);

  const handleImport = useCallback(() => {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (!TIKTOK_URL_REGEX.test(trimmed)) {
      return;
    }
    onImportAudio(trimmed);
  }, [url, onImportAudio]);

  const handleRetry = useCallback(() => {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (!TIKTOK_URL_REGEX.test(trimmed)) {
      return;
    }
    onImportAudio(trimmed);
  }, [url, onImportAudio]);

  const handleUrlChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setUrl(event.target.value);
  }, []);

  return (
    <ControlSection id="tiktok-link" title="Importar por Link do TikTok">
      <GlassPanel className="glass-panel--media media-panel" ariaLabel="Ligação TikTok">
        <div className="tiktok-link-section tiktok-link-input-wrap">
          <input
            type="text"
            placeholder="Cole aqui a ligação do TikTok (tiktok.com/@user/video/...)"
            value={url}
            onChange={handleUrlChange}
            className={cn("tiktok-link-input", displayLoading && "is-loading")}
            disabled={displayLoading}
            onKeyDown={(event) => {
              if (event.key === "Enter") handleImport();
            }}
          />
          <button
            type="button"
            onClick={handleImport}
            disabled={displayLoading || !url.trim() || !TIKTOK_URL_REGEX.test(url.trim())}
            className={cn(
              "btn morf-button btn--block",
              displayLoading && "is-loading",
              !url.trim() || !TIKTOK_URL_REGEX.test(url.trim()) ? "btn--disabled" : ""
            )}
          >
            {displayLoading ? (
              <>
                <Spinner size={16} />
                <span>A importar áudio…</span>
              </>
            ) : importedName
              ? `Áudio importado: ${importedName}`
              : "Importar áudio"}
          </button>
        </div>
        {error && (
          <div className="tiktok-link-error">
            <span aria-hidden="true">⚠</span>
            <span>{error}</span>
          </div>
        )}
        {error && url.trim() && TIKTOK_URL_REGEX.test(url.trim()) && (
          <button
            type="button"
            onClick={handleRetry}
            disabled={displayLoading}
            className={cn(
              "btn morf-button btn--block",
              displayLoading && "is-loading"
            )}
          >
            {displayLoading ? (
              <>
                <Spinner size={16} />
                <span>A tentar novamente…</span>
              </>
            ) : "Tentar novamente"}
          </button>
        )}
        {importedName && !error && !displayLoading && (
          <div className="tiktok-link-success">
            <span aria-hidden="true">✓</span>
            <span>Áudio pronto: {importedName}</span>
          </div>
        )}
        <p className="tiktok-link-hint">
          <span aria-hidden="true">ℹ</span>
          O TikTok pode bloquear descarregamentos diretos. Se falhar, descarrega o vídeo manualmente e
          usa a secção “Ficheiros” para fazer upload.
        </p>
      </GlassPanel>
    </ControlSection>
  );
});
TikTokLinkSection.displayName = "TikTokLinkSection";
