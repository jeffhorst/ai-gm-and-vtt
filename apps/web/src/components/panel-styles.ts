export const fieldSurface = 'rounded border border-slate-700 bg-slate-950';

export const inputSurface = `${fieldSurface} text-slate-100 placeholder:text-slate-500 focus:border-amber-400/70 focus:outline-none`;

export const cardSurface = 'rounded-lg border border-slate-800 bg-slate-900/60 p-2.5';

export const subCardSurface = 'rounded-md border border-slate-800 bg-slate-950/70';

export const sectionHeader = 'border-b border-slate-800 pb-1 text-xs font-semibold text-slate-200';

export const btnPrimary =
  'rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-40';

export const btnSecondary =
  'rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40';

export function attentionClasses(highlighted: boolean, updated: boolean) {
  if (highlighted) return 'border-amber-400 bg-amber-950/25 shadow-md';
  if (updated) return 'border-sky-500/60 bg-slate-900/90';
  return 'border-slate-800 bg-slate-900/60';
}
