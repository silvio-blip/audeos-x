import React, { ChangeEvent, memo, useEffect, useRef, useState } from "react";

export const cn = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(" ");

export const GlassPanel = memo(({
  children,
  className = "",
  ariaLabel,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) => (
  <div aria-label={ariaLabel} className={cn("glass-panel morf-card relative", className)}>
    <div className="relative z-10 h-full">{children}</div>
  </div>
));
GlassPanel.displayName = "GlassPanel";

export const ControlSection = memo(({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) => (
  <section className="control-section" aria-labelledby={`section-${id}-title`}>
    <h2 id={`section-${id}-title`} className="section-title">{title}</h2>
    <div className="section-body">{children}</div>
  </section>
));
ControlSection.displayName = "ControlSection";

export const SelectField = memo(({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  className = "",
}: {
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const selectOption = (optionValue: string) => {
    onChange(optionValue);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const customSelect = (
    <div
      ref={rootRef}
      className={cn("custom-select", !label && className)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={cn("custom-select-btn morf-button", open && "is-open")}
        aria-label={label ?? ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="custom-select-value">{selected?.label ?? value}</span>
        <span aria-hidden="true" className={cn("custom-select-chevron", open && "is-open")}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <ul className="custom-select-list" role="listbox" aria-label={label ?? ariaLabel}>
          {options.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                className={cn("custom-select-option", option.value === value && "is-selected")}
                onClick={() => selectOption(option.value)}
              >
                <span>{option.label}</span>
                {option.value === value && <span aria-hidden="true" className="custom-select-check">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (!label) return customSelect;
  return (
    <div className={cn("field", className)}>
      <span className="field-label">{label}</span>
      {customSelect}
    </div>
  );
});
SelectField.displayName = "SelectField";

export const CheckboxRow = memo(({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className="visual-option"
    onClick={() => onChange(!checked)}
  >
    <span aria-hidden="true" className={cn("switch morf-switch", checked && "is-on")}>
      <span className="switch-thumb" />
    </span>
    <span>{label}</span>
  </button>
));
CheckboxRow.displayName = "CheckboxRow";

const COLOR_PRESETS = [
  "#00f5d4", "#00bbf9", "#3a86ff", "#7b2ff7", "#f72585", "#ff006e",
  "#fb5607", "#ffbe0b", "#ffdc5c", "#06d6a0", "#80ed99", "#118ab2",
  "#073b4c", "#65b2ff", "#9b5de5", "#f15bb5", "#fee440", "#8338ec",
  "#ffffff", "#e7e7e7", "#a6adb5", "#606670", "#303030", "#000000",
];

export const ColorField = memo(({
  ariaLabel,
  value,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(value.replace("#", ""));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setHexDraft(value.replace("#", ""));
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const applyHex = () => {
    const clean = hexDraft.trim().replace(/^#/, "");
    const expanded = clean.length === 3
      ? clean.split("").map((char) => char + char).join("")
      : clean;
    if (/^[0-9a-fA-F]{6}$/.test(expanded)) {
      onChange(`#${expanded.toLowerCase()}`);
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className={cn("color-field", open && "is-open")}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        className={cn("color-swatch", open && "is-open")}
        style={{ background: value }}
        aria-label={`${ariaLabel}: ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span aria-hidden="true" className="color-swatch-chevron">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <div className="color-picker-panel" role="dialog" aria-label={ariaLabel}>
          <div className="color-presets">
            {COLOR_PRESETS.map((color) => (
              <button
                key={color}
                type="button"
                className={cn("color-preset", value.toLowerCase() === color && "is-selected")}
                style={{ background: color }}
                aria-label={color}
                aria-pressed={value.toLowerCase() === color}
                onClick={() => { onChange(color); setOpen(false); }}
              />
            ))}
          </div>
          <div className="color-hex-row">
            <span aria-hidden="true">#</span>
            <input
              aria-label="Código de cor em hexadecimal"
              value={hexDraft}
              maxLength={6}
              onChange={(event) => setHexDraft(event.target.value.replace(/[^0-9a-fA-F]/g, ""))}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyHex();
                }
              }}
            />
            <button type="button" className="btn morf-button btn--mini" onClick={applyHex}>Aplicar</button>
          </div>
        </div>
      )}
    </div>
  );
});
ColorField.displayName = "ColorField";

export const MeterRow = memo(({ label, value }: { label: string; value: number }) => {
  const percent = Math.round((value || 0) * 100);
  return (
    <div className="frequency-row">
      <span className="range-row-heading">{label}</span>
      <div
        className="frequency-meter"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="frequency-value">{percent}%</span>
    </div>
  );
});
MeterRow.displayName = "MeterRow";

export const RangeRow = memo(({
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}) => (
  <label className="range-row">
    <span className="range-row-heading">{label}</span>
    <span
      className="range-control"
      style={{ "--range-value": `${((value - min) / (max - min)) * 100}` } as React.CSSProperties}
    >
      <input
        type="range"
        className="morf-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label={label}
      />
      <span className="range-value" aria-hidden="true">
        {format(value)}
      </span>
    </span>
  </label>
));
RangeRow.displayName = "RangeRow";

export const DropZone = memo(({
  accept,
  formats,
  maxLabel,
  fileName,
  fileMeta,
  loading,
  error,
  onChange,
  onDropFile,
}: {
  accept: string;
  formats: string;
  maxLabel: string;
  fileName?: string;
  fileMeta?: string;
  loading?: boolean;
  error?: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onDropFile: (file: File) => void;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const hasFile = !!fileName && !loading && !error;

  return (
    <div
      className={cn("drop-zone morf-well", dragging && "drop-zone-active", hasFile && "is-loaded")}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onDropFile(file);
      }}
    >
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="drop-zone-button"
        aria-label={loading ? "A carregar ficheiro" : "Selecionar ficheiro"}
        aria-busy={loading || undefined}
      >
        {loading ? (
          <>
            <span className="drop-zone-spinner" aria-hidden="true" />
            <span className="drop-zone-title">A carregar…</span>
            {fileName && <span className="drop-zone-filename">{fileName}</span>}
            {fileMeta && <span className="drop-zone-hint">{fileMeta}</span>}
          </>
        ) : error ? (
          <>
            <span className="drop-zone-title drop-zone-error">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "inline", verticalAlign: "-2px", marginRight: "6px" }}>
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4M12 16h.01" />
              </svg>
              {error}
            </span>
            <span className="drop-zone-hint">{formats} · até {maxLabel}</span>
          </>
        ) : fileName ? (
          <>
            <span className="drop-zone-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            </span>
            <span className="drop-zone-filename">{fileName}</span>
            <span className="drop-zone-hint">{fileMeta} · clica para trocar</span>
          </>
        ) : (
          <>
            <span className="drop-zone-title">Arrasta um ficheiro ou clica para selecionar</span>
            <span className="drop-zone-hint">{formats} · até {maxLabel}</span>
          </>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={onChange}
        className="sr-only"
      />
    </div>
  );
});
DropZone.displayName = "DropZone";
