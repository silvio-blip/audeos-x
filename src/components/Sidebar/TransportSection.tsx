import { memo, useEffect, useState } from "react";
import { ControlSection, GlassPanel, RangeRow } from "../ui/MorfControls";

interface TransportSectionProps {
  playing: boolean;
  duration: number;
  loop: boolean;
  volume: number;
  subscribeCurrentTime: (listener: (time: number) => void) => () => void;
  onPlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onVolumeChange: (v: number) => void;
}

const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, "0")}`;
};

export const TransportSection = memo<TransportSectionProps>(({
  playing,
  duration,
  loop,
  volume,
  subscribeCurrentTime,
  onPlay,
  onStop,
  onToggleLoop,
  onVolumeChange,
}) => {
  const [currentTime, setCurrentTime] = useState(0);

  useEffect(() => subscribeCurrentTime(setCurrentTime), [subscribeCurrentTime]);

  const progressPct = duration ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <ControlSection id="transport" title="Transporte">
      <GlassPanel ariaLabel="Transporte">
        <div className="transport-progress">
          <span>{fmtTime(currentTime)} / {fmtTime(duration)}</span>
          <div>
            <i style={{ width: `${progressPct}%` }} />
          </div>
        </div>
        <div className="transport-volume">
          <RangeRow
            label="Volume"
            value={volume}
            min={0}
            max={100}
            step={1}
            format={(v) => `${v}%`}
            onChange={onVolumeChange}
          />
        </div>
        <div className="transport-buttons">
          <button type="button" className="btn morf-button" onClick={onPlay} disabled={!duration}>
            {playing ? "❚❚ Pausa" : "▶ Play"}
          </button>
          <button type="button" className="btn morf-button" onClick={onStop} disabled={!duration}>
            ■ Stop
          </button>
          <button
            type="button"
            className="btn morf-button"
            onClick={onToggleLoop}
            aria-pressed={loop}
          >
            ↻ Repetir
          </button>
        </div>
      </GlassPanel>
    </ControlSection>
  );
});
TransportSection.displayName = "TransportSection";
