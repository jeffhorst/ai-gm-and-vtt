import { OPENAI_VOICES, type VoiceCast } from '@aigm/domain';
import { useState } from 'react';

export function VoicePicker({
  title,
  value,
  scope,
  preview,
  save,
  reset,
  disabled,
}: {
  title: string;
  value: VoiceCast;
  scope: string;
  preview: (cast: VoiceCast) => void;
  save: (cast: VoiceCast) => void;
  reset?: () => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState<VoiceCast>(value);
  const valid = Boolean(draft.direction.trim());
  const cast: VoiceCast = { ...draft, direction: draft.direction.trim(), source: 'manual' };
  const changed = draft.voice !== value.voice || cast.direction !== value.direction;
  return (
    <details className="col-span-2 rounded-lg border border-slate-700 bg-slate-950/50 px-2 py-1.5 text-[11px]">
      <summary className="cursor-pointer text-slate-200">
        {title} · <span className="capitalize text-amber-200">{value.voice}</span> · {scope}
      </summary>
      <div className="mt-2 grid gap-2">
        <div className="flex gap-2">
          <select
            aria-label={`${title} voice`}
            value={draft.voice}
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 p-1 capitalize text-slate-100"
            onChange={(e) => setDraft({ ...draft, voice: e.target.value as VoiceCast['voice'] })}
          >
            {OPENAI_VOICES.map((v) => (
              <option value={v} key={v}>
                {v[0]?.toUpperCase()}
                {v.slice(1)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={disabled || !valid}
            className="rounded bg-amber-500/15 px-2 text-amber-200 disabled:opacity-40"
            onClick={() => preview(cast)}
          >
            ▶ Preview
          </button>
        </div>
        <label className="grid gap-1 text-slate-400">
          Acting instructions
          <textarea
            rows={3}
            maxLength={450}
            className="w-full resize-y rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-100"
            value={draft.direction}
            onChange={(e) => setDraft({ ...draft, direction: e.target.value })}
          />
        </label>
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            disabled={!valid || !changed}
            onClick={() => save(cast)}
            className="rounded bg-amber-500 px-2 py-1 font-semibold text-slate-950 disabled:opacity-40"
          >
            {changed ? 'Save voice' : 'Saved'}
          </button>
          {reset && (
            <button type="button" className="text-slate-300 underline" onClick={reset}>
              Reset
            </button>
          )}
        </div>
        <span className="text-slate-400">
          {disabled ? 'Enable TTS to preview.' : 'Previews use OpenAI API credits.'}
        </span>
      </div>
    </details>
  );
}
