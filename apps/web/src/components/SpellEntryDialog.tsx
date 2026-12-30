import type { SpellEntry } from '@aigm/domain';
import { useEffect, useState } from 'react';
import { type RuleExcerptResponse, vttApi } from '../lib/api.js';
import { Modal } from './Modal.js';
import { btnSecondary } from './panel-styles.js';

export type SpellPreview = Pick<SpellEntry, 'name' | 'compendiumSlug'> & Partial<SpellEntry>;
type Rule = RuleExcerptResponse['rule'];

async function lookup(spell: SpellPreview) {
  if (spell.compendiumSlug) {
    const result = await vttApi.getRule(spell.compendiumSlug).catch(() => null);
    if (result?.rule.cleanText.trim()) return result.rule;
  }
  // Imported and custom spells may have no link. Never substitute a fuzzy match.
  const { results } = await vttApi.searchCompendium(spell.name, 'magic', 30);
  const exact = results.find(
    (r) => r.title.trim().toLowerCase() === spell.name.trim().toLowerCase(),
  );
  if (!exact) return null;
  return (await vttApi.getRule(exact.slug)).rule;
}

function savedDetails(spell: SpellPreview) {
  return [
    ['School', spell.school],
    ['Level', spell.level],
    ['Casting time', spell.castingTime],
    ['Range', spell.range],
    ['Duration', spell.duration],
    ['Saving throw', spell.saveText],
    ['Save DC', spell.saveDc],
    ['Spell resistance', spell.spellResistance],
  ]
    .filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => `${label}  ${value}`)
    .join('\n');
}

export function SpellEntryDialog({ spell, onClose }: { spell: SpellPreview; onClose: () => void }) {
  const [rule, setRule] = useState<Rule | null | undefined>(undefined);
  const [request, setRequest] = useState(spell);
  useEffect(() => {
    let active = true;
    setRule(undefined);
    void lookup(request)
      .catch(() => null)
      .then((result) => {
        if (active) setRule(result);
      });
    return () => {
      active = false;
    };
  }, [request]);
  return (
    <Modal title={spell.name} onDismiss={onClose}>
      <article className="flex max-h-[88dvh] flex-col rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-slate-700 p-4">
          <div className="min-w-0">
            <h2 className="break-words text-base font-semibold text-purple-200">{spell.name}</h2>
            {rule?.sourceBook && <p className="mt-0.5 text-xs text-slate-400">{rule.sourceBook}</p>}
          </div>
          <button type="button" className={btnSecondary} onClick={onClose}>
            Close
          </button>
        </header>
        <div
          className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4 text-[13px] leading-relaxed"
          aria-live="polite"
        >
          {rule === undefined ? (
            <p>Loading spell…</p>
          ) : rule?.cleanText.trim() ? (
            rule.cleanText
              .trim()
              .split(/\n\s*\n/)
              .map((part, index) =>
                /^(CASTING|EFFECTS?|DESCRIPTION|MYTHIC|AUGMENTED)$/.test(part.trim()) ? (
                  <h3
                    key={`${index}-${part}`}
                    className="border-b border-purple-400/20 pb-1 text-[11px] font-bold tracking-widest text-purple-300"
                  >
                    {part}
                  </h3>
                ) : (
                  <p key={`${index}-${part}`} className="whitespace-pre-wrap break-words">
                    {part}
                  </p>
                ),
              )
          ) : (
            <>
              <p className="whitespace-pre-line">{savedDetails(spell)}</p>
              <p className="text-slate-400">No full compendium entry available for this spell.</p>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setRequest({ ...spell })}
              >
                Retry lookup
              </button>
            </>
          )}
        </div>
      </article>
    </Modal>
  );
}
