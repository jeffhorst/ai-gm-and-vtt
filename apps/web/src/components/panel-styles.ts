export const fieldSurface = 'rounded border border-slate-700 bg-slate-950';

export function attentionClasses(highlighted: boolean, updated: boolean) {
  if (highlighted) return 'border-amber-400 bg-amber-950/25 shadow-md';
  if (updated) return 'border-sky-500/60 bg-slate-900/90';
  return 'border-slate-800 bg-slate-900/60';
}
