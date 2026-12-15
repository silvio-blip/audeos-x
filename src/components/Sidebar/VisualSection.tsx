import { memo } from "react";
import {
  CheckboxRow,
  ColorField,
  ControlSection,
  GlassPanel,
  RangeRow,
  SelectField,
  cn,
} from "../ui/MorfControls";

export interface VisualStateSnapshot {
  mode: "circular" | "triangular" | "vertical";
  palette: string;
  sensitivity: number;
  bars: number;
  brightness: number;
  pulse: number;
  centerSize: number;
  rotationSpeed: number;
  bgDim: number;
  particles: boolean;
  particleCount: number;
  particleReactivity: number;
  particleStyle: "sparks" | "leaves" | "geometric";
  ring: boolean;
  glow: boolean;
  mirror: boolean;
  customColorA: string;
  customColorB: string;
  showTimer: boolean;
  timerPosition: "top" | "bottom";
}

const VISUAL_SLIDERS = [
  { label: "Sensibilidade do áudio", key: "sensitivity", min: 0.2, max: 3, step: 0.05, format: (v: number) => `${v.toFixed(2)}×` },
  { label: "Barras / pontos do círculo", key: "bars", min: 16, max: 180, step: 2, format: (v: number) => String(Math.round(v)) },
  { label: "Brilho", key: "brightness", min: 30, max: 220, step: 5, format: (v: number) => `${Math.round(v)}%` },
  { label: "Impacto das batidas", key: "pulse", min: 0, max: 2.5, step: 0.05, format: (v: number) => `${v.toFixed(2)}×` },
  { label: "Tamanho central", key: "centerSize", min: 40, max: 170, step: 5, format: (v: number) => `${Math.round(v)}%` },
  { label: "Velocidade de rotação", key: "rotationSpeed", min: 0, max: 3, step: 0.1, format: (v: number) => `${v.toFixed(1)}×` },
  { label: "Escurecer fundo (imagem)", key: "bgDim", min: 0, max: 95, step: 5, format: (v: number) => `${Math.round(v)}%` },
  { label: "Quantidade de partículas", key: "particleCount", min: 0, max: 400, step: 10, format: (v: number) => String(Math.round(v)) },
  { label: "Reatividade ao beat", key: "particleReactivity", min: 0, max: 2.5, step: 0.05, format: (v: number) => `${v.toFixed(2)}×` },
] as const;

const PERCENT_SLIDER_KEYS = new Set(["brightness", "centerSize", "bgDim"]);

const VISUAL_OPTIONS = [
  { label: "Partículas", key: "particles" },
  { label: "Anel de ondas", key: "ring" },
  { label: "Brilho (glow)", key: "glow" },
  { label: "Espelho (vert.)", key: "mirror" },
] as const;

const PALETTES = [
  { value: "neon", label: "Neon Cinético" },
  { value: "sunset", label: "Pôr-do-sol" },
  { value: "ocean", label: "Oceano Profundo" },
  { value: "violet", label: "Nebulosa Roxa" },
  { value: "fire", label: "Fogo" },
  { value: "mono", label: "Monocromo" },
  { value: "custom", label: "Personalizada…" },
];

const PARTICLE_STYLES = [
  { value: "sparks", label: "Faíscas e brilhos" },
  { value: "leaves", label: "Folhas / pétalas" },
  { value: "geometric", label: "Fragmentos geométricos" },
];

const SHAPES = ["circular", "triangular", "vertical"] as const;

interface VisualSectionProps {
  visualState: VisualStateSnapshot;
  colorA: string;
  colorB: string;
  onSelectShape: (shape: "circular" | "triangular" | "vertical") => void;
  onColorChange: (which: "a" | "b", value: string) => void;
  onPaletteChange: (palette: string) => void;
  onSliderChange: (key: string, value: number) => void;
  onOptionChange: (key: string, checked: boolean) => void;
  onParticleStyleChange: (style: "sparks" | "leaves" | "geometric") => void;
}

export const VisualSection = memo<VisualSectionProps>(({
  visualState,
  colorA,
  colorB,
  onSelectShape,
  onColorChange,
  onPaletteChange,
  onSliderChange,
  onOptionChange,
  onParticleStyleChange,
}) => (
  <ControlSection id="visual" title="Modo Visual">
    <GlassPanel ariaLabel="Configuração visual">
      <div className="segmented-control shape-buttons">
        {SHAPES.map((shape) => (
          <button
            type="button"
            key={shape}
            onClick={() => onSelectShape(shape)}
            className={cn("segmented-btn morf-button", visualState.mode === shape && "is-active")}
            aria-pressed={visualState.mode === shape}
          >
            {shape.charAt(0).toUpperCase() + shape.slice(1)}
          </button>
        ))}
      </div>

      <div className="color-controls">
        <span>DE</span>
        <ColorField
          ariaLabel="Cor inicial"
          value={colorA}
          onChange={(value) => onColorChange("a", value)}
        />
        <span>Até</span>
        <ColorField
          ariaLabel="Cor final"
          value={colorB}
          onChange={(value) => onColorChange("b", value)}
        />
      </div>

      <SelectField
        ariaLabel="Paleta de cores"
        className="field-select--spaced"
        value={visualState.palette}
        onChange={onPaletteChange}
        options={PALETTES}
      />

      <div className="visual-sliders">
        {VISUAL_SLIDERS.map((slider) => {
          let val = Number((visualState as unknown as Record<string, unknown>)[slider.key] ?? 0);
          if (PERCENT_SLIDER_KEYS.has(slider.key)) {
            val = val * 100;
          }
          return (
            <RangeRow
              key={slider.key}
              label={slider.label}
              value={val}
              min={slider.min}
              max={slider.max}
              step={slider.step}
              format={slider.format}
              onChange={(v) => onSliderChange(slider.key, v)}
            />
          );
        })}
      </div>

      <div className="visual-options">
        {VISUAL_OPTIONS.map((option) => (
          <CheckboxRow
            key={option.key}
            label={option.label}
            checked={Boolean((visualState as unknown as Record<string, unknown>)[option.key])}
            onChange={(checked) => onOptionChange(option.key, checked)}
          />
        ))}
      </div>

      {visualState.particles && (
        <div className="visual-particle-style">
          <SelectField
            label="Estilo das partículas"
            value={visualState.particleStyle}
            onChange={(value) => onParticleStyleChange(value as "sparks" | "leaves" | "geometric")}
            options={PARTICLE_STYLES}
          />
        </div>
      )}
    </GlassPanel>
  </ControlSection>
));
VisualSection.displayName = "VisualSection";
