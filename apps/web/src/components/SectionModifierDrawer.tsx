import type { SheetModifier, SheetModifierTarget } from '@aigm/domain';
import { useState } from 'react';
import { btnPrimary, inputSurface } from './panel-styles.js';

export interface TargetOption {
  readonly value: SheetModifierTarget;
  readonly label: string;
}

export const PF1E_BONUS_TYPE_OPTIONS: readonly {
  readonly value: string;
  readonly label: string;
}[] = [
  { value: 'untyped', label: 'Untyped' },
  { value: 'enhancement', label: 'Enhancement' },
  { value: 'armor', label: 'Armor' },
  { value: 'shield', label: 'Shield' },
  { value: 'deflection', label: 'Deflection' },
  { value: 'natural-armor', label: 'Natural Armor' },
  { value: 'dodge', label: 'Dodge' },
  { value: 'resistance', label: 'Resistance' },
  { value: 'morale', label: 'Morale' },
  { value: 'luck', label: 'Luck' },
  { value: 'competence', label: 'Competence' },
  { value: 'insight', label: 'Insight' },
  { value: 'sacred', label: 'Sacred' },
  { value: 'profane', label: 'Profane' },
  { value: 'alchemical', label: 'Alchemical' },
  { value: 'circumstance', label: 'Circumstance' },
  { value: 'size', label: 'Size' },
  { value: 'trait', label: 'Trait' },
  { value: 'racial', label: 'Racial' },
  { value: 'penalty', label: 'Penalty' },
];

interface SectionGearButtonProps {
  readonly label: string;
  readonly open: boolean;
  readonly activeCount: number;
  readonly onClick: () => void;
}

export function SectionGearButton({ label, open, activeCount, onClick }: SectionGearButtonProps) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`Manage ${label} modifiers`}
      title={`Add or toggle ${label} modifiers`}
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
        open
          ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
          : activeCount > 0
            ? 'bg-slate-800 text-amber-200 hover:bg-slate-700'
            : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
      }`}
    >
      <span aria-hidden="true">⚙</span>
      {activeCount > 0 && <span className="font-mono text-[10px]">{activeCount}</span>}
    </button>
  );
}

interface SectionModifierDrawerProps {
  readonly sectionTitle: string;
  readonly targets: readonly TargetOption[];
  readonly defaultBonusType?: string;
  readonly modifiers: readonly SheetModifier[];
  readonly allModifiers: readonly SheetModifier[];
  readonly onSave: (next: readonly SheetModifier[]) => Promise<boolean>;
  readonly onClose: () => void;
}

function formatMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

export function SectionModifierDrawer({
  sectionTitle,
  targets,
  defaultBonusType = 'untyped',
  modifiers,
  allModifiers,
  onSave,
  onClose,
}: SectionModifierDrawerProps) {
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState<SheetModifierTarget>(targets[0]?.value ?? 'ac');
  const [valueStr, setValueStr] = useState('1');
  const [bonusType, setBonusType] = useState(defaultBonusType);
  const [busy, setBusy] = useState(false);

  const targetLabelMap = new Map(targets.map((t) => [t.value, t.label]));

  const handleToggle = async (modId: string) => {
    setBusy(true);
    try {
      const next = allModifiers.map((m) => (m.id === modId ? { ...m, enabled: !m.enabled } : m));
      await onSave(next);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (modId: string) => {
    setBusy(true);
    try {
      const next = allModifiers.filter((m) => m.id !== modId);
      await onSave(next);
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = label.trim();
    const parsed = Number.parseInt(valueStr, 10);
    if (!cleaned || Number.isNaN(parsed) || parsed === 0) return;
    const nextMod: SheetModifier = {
      id: `smod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: cleaned,
      target,
      value: parsed,
      bonusType,
      enabled: true,
    };
    setBusy(true);
    try {
      const ok = await onSave([...allModifiers, nextMod]);
      if (ok) {
        setLabel('');
        setValueStr('1');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-amber-500/35 bg-slate-950/90 p-2 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-amber-200">{sectionTitle} Modifiers</span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-slate-200"
          aria-label={`Close ${sectionTitle} modifiers`}
        >
          ✕
        </button>
      </div>

      {modifiers.length > 0 && (
        <div className="flex flex-col gap-1">
          {modifiers.map((mod) => (
            <div
              key={mod.id}
              className="flex items-center justify-between gap-1.5 rounded bg-slate-900/90 px-2 py-1"
            >
              <button
                type="button"
                disabled={busy}
                aria-pressed={mod.enabled}
                onClick={() => void handleToggle(mod.id)}
                className={`min-w-0 flex-1 truncate text-left transition ${
                  mod.enabled ? 'text-slate-100' : 'text-slate-500 line-through'
                }`}
                title="Click to toggle modifier on or off"
              >
                <span className="font-medium">{mod.label}</span>
                <span className="ml-1 font-mono text-amber-300">{formatMod(mod.value)}</span>
                <span className="ml-1 text-[10px] text-slate-400">
                  ({mod.bonusType}
                  {targets.length > 1 ? ` • ${targetLabelMap.get(mod.target) ?? mod.target}` : ''})
                </span>
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${mod.label}`}
                onClick={() => void handleRemove(mod.id)}
                className="shrink-0 rounded px-1 text-slate-400 hover:text-rose-300"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={(e) => void handleAdd(e)} className="flex flex-col gap-1.5">
        <div className="flex gap-1.5">
          <input
            type="text"
            required
            placeholder="Label (e.g., Mage Armor, Cloak)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className={`min-w-0 flex-1 ${inputSurface} px-2 py-1 text-[11px]`}
          />
          <input
            type="number"
            required
            aria-label="Modifier value"
            value={valueStr}
            onChange={(e) => setValueStr(e.target.value)}
            className={`w-14 ${inputSurface} px-1.5 py-1 text-center font-mono text-[11px]`}
          />
        </div>
        <div className="flex items-center gap-1.5">
          {targets.length > 1 && (
            <select
              aria-label="Target stat"
              value={target}
              onChange={(e) => setTarget(e.target.value as SheetModifierTarget)}
              className={`min-w-0 flex-1 ${inputSurface} px-1.5 py-1 text-[11px]`}
            >
              {targets.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Bonus type"
            value={bonusType}
            onChange={(e) => setBonusType(e.target.value)}
            className={`min-w-0 flex-1 ${inputSurface} px-1.5 py-1 text-[11px]`}
          >
            {PF1E_BONUS_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button type="submit" disabled={busy || !label.trim()} className={btnPrimary}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
