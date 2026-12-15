import { memo, useEffect, useState } from "react";
import { ControlSection, GlassPanel, MeterRow } from "../ui/MorfControls";

export interface FrequencyLevels {
  bass: number;
  mid: number;
  treble: number;
  level: number;
  beat: number;
  ringDrive: number;
}

const FREQUENCY_BANDS = [
  { label: "Grave", key: "bass" as const },
  { label: "Médio", key: "mid" as const },
  { label: "Agudo", key: "treble" as const },
];

interface FrequencySectionProps {
  subscribeLevels: (listener: (levels: FrequencyLevels) => void) => () => void;
}

export const FrequencySection = memo<FrequencySectionProps>(({ subscribeLevels }) => {
  const [levels, setLevels] = useState<FrequencyLevels>({
    bass: 0,
    mid: 0,
    treble: 0,
    level: 0,
    beat: 0,
    ringDrive: 0,
  });

  useEffect(() => subscribeLevels(setLevels), [subscribeLevels]);

  return (
    <ControlSection id="frequency" title="Frequências/Tempo real">
      <GlassPanel ariaLabel="Frequências em tempo real">
        <div className="frequency-controls">
          {FREQUENCY_BANDS.map((band) => (
            <MeterRow
              key={band.key}
              label={band.label}
              value={levels[band.key]}
            />
          ))}
        </div>
      </GlassPanel>
    </ControlSection>
  );
});
FrequencySection.displayName = "FrequencySection";
