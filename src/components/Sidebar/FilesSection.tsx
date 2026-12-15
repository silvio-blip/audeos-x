import { ChangeEvent, memo } from "react";
import { ControlSection, DropZone, GlassPanel } from "../ui/MorfControls";

interface FilesSectionProps {
  fileMeta: { audio?: { name: string; size: number }; image?: { name: string; size: number } };
  hasImage: boolean;
  loadingFile: "audio" | "image" | null;
  fileError: { audio?: string; image?: string };
  showRemoveImage: boolean;
  onFileInput: (type: "audio" | "image", event: ChangeEvent<HTMLInputElement>) => void;
  onDropFile: (type: "audio" | "image", file: File) => void;
  onClearImage: () => void;
}

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

export const FilesSection = memo<FilesSectionProps>(({
  fileMeta,
  hasImage,
  loadingFile,
  fileError,
  showRemoveImage,
  onFileInput,
  onDropFile,
  onClearImage,
}) => (
  <ControlSection id="files" title="Ficheiros (MP3 · MP4 · PNG)">
    <GlassPanel className="glass-panel--media media-panel" ariaLabel="Ficheiro de áudio">
      <DropZone
        accept=".mp3,.wav,.ogg,.m4a,.mp4,.mov,.webm,.m4v,.mkv"
        formats="Áudio MP3/WAV/OGG/M4A ou Vídeo MP4/MOV/WEBM"
        maxLabel="200 MB"
        fileName={fileMeta.audio?.name}
        fileMeta={fileMeta.audio ? formatBytes(fileMeta.audio.size) : undefined}
        loading={loadingFile === "audio"}
        error={fileError.audio}
        onChange={(event) => onFileInput("audio", event)}
        onDropFile={(file) => onDropFile("audio", file)}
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
        onChange={(event) => onFileInput("image", event)}
        onDropFile={(file) => onDropFile("image", file)}
      />
      {hasImage && showRemoveImage && (
        <button type="button" className="text-btn" onClick={onClearImage}>
          Remover imagem
        </button>
      )}
    </GlassPanel>
  </ControlSection>
));
FilesSection.displayName = "FilesSection";
