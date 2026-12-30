import type { Actor, PendingRollRequest, SkillEntry } from '@aigm/domain';
import {
  type EffectiveStatBreakdown,
  abilityAdjustments,
  abilityModifier,
  computeEffectiveActorStats,
  computeUndeadControlPool,
  requiresTraining,
  skillBreakdown,
  skillCatalog,
  specialtyGroup,
} from '@aigm/rules-pf1e';
import { useMemo, useState } from 'react';
import { HitPoints, type HpControls, MaxHpTerms } from './HitPoints.js';
import { Modal } from './Modal.js';

function parseAttackBonus(raw: string): number {
  const m = raw.match(/[+-]?\d+/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

const abilityNames = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
} as const;
const abilityKeys = Object.keys(abilityNames) as (keyof typeof abilityNames)[];

type SheetTab = 'attacks' | 'vitals' | 'skills' | 'spells' | 'abilities' | 'minions' | 'bio';

interface CharacterSheetPanelProps extends HpControls {
  readonly campaignId: string;
  readonly actors: readonly Actor[];
  readonly selectedActorId: string | null;
  readonly sceneActorIds: readonly string[];
  readonly targetActorId: string | null;
  readonly diceMode: 'digital' | 'physical';
  readonly onSelectActor: (actorId: string) => void;
  readonly onSaveBio: (actorId: string, bio: string) => Promise<boolean>;
  readonly onSpendResource: (actorId: string, resourceId: string, delta: number) => void;
  readonly onRemoveCondition: (actorId: string, conditionId: string) => void;
  readonly onRollSkill: (actorId: string, skillName: string) => void;
  readonly onResolveAttack: (attackerId: string, targetId: string, attackName: string) => void;
  readonly onCastSpell: (casterId: string, spellName: string, targetId?: string) => void;
  readonly onUseGraveTouch: (casterId: string, targetId: string) => void;
  readonly onRequestPhysicalRoll: (request: PendingRollRequest) => void;
}

function formatMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function useSkillVisibility(campaignId: string, actorId?: string) {
  const key = `vtt:hidden-skills:${JSON.stringify([campaignId, actorId])}`;
  const [changes, setChanges] = useState<Record<string, Map<string, boolean>>>({});
  const visibility = useMemo(() => {
    if (changes[key]) return changes[key];
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
      // Older preferences contain only the names of hidden portfolio skills.
      if (Array.isArray(saved)) return new Map<string, boolean>(saved.map((name) => [name, false]));
      return new Map<string, boolean>(Object.entries(saved));
    } catch {
      // Private browsing may block storage.
    }
    return new Map<string, boolean>();
  }, [key, changes]);
  function setVisible(name: string, visible: boolean) {
    const next = new Map(visibility);
    next.set(name, visible);
    setChanges((prev) => ({ ...prev, [key]: next }));
    try {
      localStorage.setItem(key, JSON.stringify(Object.fromEntries(next)));
    } catch {
      // Keep the selection in this sheet even when persistence is unavailable.
    }
  }
  return { visibility, setVisible };
}

function appliedTerms(breakdown: EffectiveStatBreakdown) {
  return breakdown.terms.filter((term) => term.applied);
}

function formatBreakdownTooltip(label: string, breakdown: EffectiveStatBreakdown): string {
  const parts = appliedTerms(breakdown).map(
    (t) => `${t.label} ${formatMod(t.value)} (${t.bonusType})`,
  );
  return `${label} = ${breakdown.total}\n${parts.join('\n')}`;
}

export function CharacterSheetPanel(props: CharacterSheetPanelProps) {
  const {
    campaignId,
    actors,
    selectedActorId,
    targetActorId,
    sceneActorIds,
    diceMode,
    onSelectActor,
    onModifyHp,
    onSpendResource,
    onRemoveCondition,
    onRollSkill,
    onResolveAttack,
    onCastSpell,
    onUseGraveTouch,
    onRequestPhysicalRoll,
  } = props;
  const [expandedProfile, setExpandedProfile] = useState<string | null>(null);
  const [story, setStory] = useState<{ id: string; draft: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const [selectedTab, setSubTab] = useState<SheetTab>('vitals');
  const [expandedStat, setExpandedStat] = useState<string | null>(null);
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);

  // Party & minion switcher prioritizes PCs, companions, minions, and controlled undead
  const controllableActors = useMemo(() => {
    const partyKinds = new Set(['pc', 'companion', 'minion', 'undead']);
    const party = actors.filter((a) => partyKinds.has(a.kind));
    return party.length > 0 ? party : actors;
  }, [actors]);

  const actor =
    actors.find((a) => a.id === selectedActorId) ?? controllableActors[0] ?? actors[0] ?? null;
  const { visibility, setVisible } = useSkillVisibility(campaignId, actor?.id);
  const allSkills = useMemo(() => (actor ? skillCatalog(actor) : []), [actor]);

  const hostileTargets = useMemo(
    () =>
      actors.filter(
        (a) =>
          sceneActorIds.includes(a.id) &&
          a.id !== actor?.id &&
          (a.kind === 'monster' || a.kind === 'npc'),
      ),
    [actors, actor?.id, sceneActorIds],
  );
  const defaultTarget =
    hostileTargets.find((t) => t.id === targetActorId) ?? hostileTargets[0] ?? null;

  const effective = useMemo(() => (actor ? computeEffectiveActorStats(actor) : null), [actor]);

  const minions = useMemo(
    () => (actor ? actors.filter((a) => a.ownerActorId === actor.id) : []),
    [actors, actor],
  );

  const undeadPool = useMemo(() => {
    if (!actor) return null;
    const controlledHd = minions
      .filter((m) => m.kind === 'undead')
      .reduce((sum, m) => sum + Math.max(1, m.level), 0);
    return computeUndeadControlPool({ actor, controlledUndeadHd: controlledHd });
  }, [actor, minions]);

  if (!actor || !effective) {
    return (
      <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-400">
        No character loaded yet. Import a Hero Lab .por file or seed the Roadside Ambush demo.
      </div>
    );
  }

  const spellCount = actor.spellsPrepared.length || actor.spellsKnown.length;
  const imported = new Set(actor.skills);
  const isVisible = (skill: SkillEntry) => visibility.get(skill.name) ?? imported.has(skill);
  const visibleSkills = allSkills.filter(isVisible);
  const skillOption = (sk: SkillEntry) => (
    <label
      key={sk.name}
      className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 hover:bg-slate-800"
    >
      <input
        type="checkbox"
        className="accent-amber-400"
        checked={isVisible(sk)}
        onChange={(e) => setVisible(sk.name, e.target.checked)}
      />
      {sk.name}
    </label>
  );
  const tabs = (
    [
      ['vitals', 'Vitals'],
      ['attacks', 'Attacks'],
      ['skills', 'Skills'],
      ['spells', `Spells (${spellCount})`],
      ['abilities', 'Feats & Res'],
      ['minions', `Minions (${minions.length})`],
      ['bio', 'Bio'],
    ] as const
  ).filter(
    ([id]) => (id !== 'spells' || spellCount > 0) && (id !== 'minions' || minions.length > 0),
  );
  const subTab = tabs.some(([id]) => id === selectedTab) ? selectedTab : 'vitals';

  const triggerSkillRoll = (skillName: string, totalMod: number) => {
    if (diceMode === 'physical') {
      onRequestPhysicalRoll({
        requestId: `phys-skill-${Date.now()}`,
        campaignId,
        actorId: actor.id,
        label: `${actor.name}: ${skillName} Check`,
        diceSides: [20],
        modifierTotal: totalMod,
        targetDc: null,
        preferredMode: 'physical',
        visibility: actor.visibility,
      });
    } else {
      onRollSkill(actor.id, skillName);
    }
  };

  const triggerSaveRoll = (saveLabel: string, saveMod: number) => {
    onRequestPhysicalRoll({
      requestId: `phys-save-${Date.now()}`,
      campaignId,
      actorId: actor.id,
      label: `${actor.name}: ${saveLabel} Save`,
      diceSides: [20],
      modifierTotal: saveMod,
      targetDc: null,
      preferredMode: diceMode,
      visibility: actor.visibility,
    });
  };

  const triggerAttack = (attackName: string, attackBonusStr: string) => {
    if (diceMode === 'physical') {
      const baseBonus = parseAttackBonus(attackBonusStr) + effective.attackModifier.total;
      onRequestPhysicalRoll({
        requestId: `phys-atk-${Date.now()}`,
        campaignId,
        actorId: actor.id,
        label: `${actor.name}: ${attackName} Attack${defaultTarget ? ` vs ${defaultTarget.name}` : ''}`,
        diceSides: [20],
        modifierTotal: baseBonus,
        targetDc: defaultTarget ? defaultTarget.ac.normal : null,
        preferredMode: 'physical',
        visibility: actor.visibility,
      });
    } else if (defaultTarget) {
      onResolveAttack(actor.id, defaultTarget.id, attackName);
    }
  };

  const avatarUrl = actor.avatarAssetId
    ? `/api/assets/${encodeURIComponent(actor.avatarAssetId)}`
    : null;

  const titleCase = (text: string) => text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  const personal = actor.personal;
  const profileOpen = expandedProfile === actor.id;
  const background = (
    <section className="border-t border-slate-700 pt-2 text-[11px]">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-amber-200">Background Story</h3>
        <button
          type="button"
          className="rounded bg-slate-800 px-2 py-1 text-sky-200 hover:bg-slate-700"
          onClick={() => {
            setSaveFailed(false);
            setStory({ id: actor.id, draft: actor.bio });
          }}
        >
          {actor.bio ? 'Edit story' : 'Add story'}
        </button>
      </div>
      {actor.bio && (
        <p className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed text-slate-300">
          {actor.bio}
        </p>
      )}
    </section>
  );
  const details = [
    ['Gender', personal?.gender],
    ['Age', personal?.age],
    ['Height', personal?.height],
    ['Weight', personal?.weight?.replace(/lb\.$/, 'lb')],
    ['Hair color', personal?.hair],
    ['Skin color', personal?.skin],
    ['Eye color', personal?.eyes],
  ] as const;
  const className = actor.classSummary.replace(new RegExp(` ${actor.level}$`), '');
  const statDetails: Record<string, EffectiveStatBreakdown> = {
    'AC (Normal)': effective.ac.normal,
    'AC (Touch)': effective.ac.touch,
    'AC (Flat-Footed)': effective.ac.flatFooted,
    Fortitude: effective.saves.fort,
    Reflex: effective.saves.ref,
    Will: effective.saves.will,
  };

  const ability = abilityKeys.find((key) => abilityNames[key] === expandedStat);
  const score = ability ? actor.abilities[ability] : undefined;
  const base = ability ? actor.baseAbilities?.[ability] : undefined;
  const hpExpanded = expandedStat === 'Max HP';
  const breakdown = expandedStat && (
    <section
      aria-label={`${expandedStat} breakdown`}
      className="rounded-lg border border-amber-500/40 bg-slate-950/90 p-2 text-[11px]"
    >
      <div className="mb-1 flex items-center justify-between font-semibold text-amber-200">
        <span>
          {expandedStat} Breakdown ={' '}
          {hpExpanded ? actor.hpMax : (score ?? statDetails[expandedStat]?.total)}
        </span>
        <button
          type="button"
          onClick={() => setExpandedStat(null)}
          aria-label="Close breakdown"
          className="text-slate-400 hover:text-slate-200"
        >
          ✕
        </button>
      </div>
      <div className="flex flex-col gap-0.5">
        {hpExpanded ? (
          <MaxHpTerms actor={actor} />
        ) : score !== undefined ? (
          <>
            <div className="flex justify-between">
              <span>{base === undefined ? 'Recorded score' : 'Base score'}</span>
              <span className="font-mono">{base ?? score}</span>
            </div>
            {ability &&
              abilityAdjustments(actor, ability).map((term) => (
                <div key={term.label} className="flex justify-between">
                  <span>{term.label.charAt(0).toUpperCase() + term.label.slice(1)}</span>
                  <span className="font-mono">{formatMod(term.value)}</span>
                </div>
              ))}
          </>
        ) : (
          statDetails[expandedStat] &&
          appliedTerms(statDetails[expandedStat]).map((t, idx) => (
            <div
              key={`${t.sourceId}-${idx}`}
              className="flex items-center justify-between text-slate-200"
            >
              <span>
                {t.label} <span className="text-[10px] text-slate-400">({t.bonusType})</span>
              </span>
              <span className="font-mono">{formatMod(t.value)}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {/* Quick PC / Companion / Minion Switcher */}
      {controllableActors.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {controllableActors.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => onSelectActor(a.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                a.id === actor.id
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {a.name}
              <span className="ml-1 text-[10px] text-slate-400">
                {a.hpCurrent}/{a.hpMax}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Header Banner */}
      {story && story.id === actor.id && (
        <Modal title="Background Story" busy={saving} onDismiss={() => setStory(null)}>
          <div className="mx-auto max-w-lg rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm text-slate-100">
            <label className="block font-semibold text-amber-200">
              {actor.name} · Background Story
              <textarea
                rows={10}
                className="mt-2 block w-full rounded border border-slate-700 bg-slate-950 p-2 font-normal text-slate-100"
                value={story.draft}
                disabled={saving}
                onChange={(e) => setStory({ ...story, draft: e.target.value })}
              />
            </label>
            <p className="mt-1 text-xs text-slate-400">
              Visible to everyone who can view this character.
            </p>
            {saveFailed && (
              <p role="alert" className="text-rose-300">
                Could not save the story. Your draft is still here.
              </p>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setStory(null)}
                className="rounded bg-slate-700 px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || actor.bio === story.draft}
                onClick={async () => {
                  setSaving(true);
                  const saved = await props.onSaveBio(story.id, story.draft);
                  setSaving(false);
                  setSaveFailed(!saved);
                  if (saved) setStory(null);
                }}
                className="rounded bg-amber-400 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save story'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="rounded-lg border border-slate-800 bg-slate-900/80">
        <button
          type="button"
          aria-expanded={profileOpen}
          onClick={() => setExpandedProfile(profileOpen ? null : actor.id)}
          className="flex w-full items-center gap-2.5 rounded-lg p-2.5 text-left hover:bg-slate-800/60 focus-visible:outline-amber-400"
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt=""
              className="h-12 w-12 shrink-0 rounded-full border border-amber-500/50 object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-sm font-bold text-amber-300"
            >
              {actor.name.slice(0, 2).toUpperCase()}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-slate-100">{actor.name}</span>
            <span className="block text-[11px] leading-4 text-slate-300">
              {[
                titleCase(actor.race),
                titleCase(className),
                `Level ${actor.level}`,
                actor.alignment,
                actor.size,
              ]
                .filter(Boolean)
                .join(' • ')}
            </span>
          </span>
        </button>
        {profileOpen && (
          <dl
            aria-label="Character details"
            className="mx-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-700 py-2.5 text-[11px]"
          >
            {details.map(([label, value]) => (
              <div key={label} className="flex flex-wrap justify-between gap-x-1">
                <dt className="text-slate-400">{label}</dt>
                <dd className="font-medium text-slate-100">
                  {value ? value.charAt(0).toUpperCase() + value.slice(1) : '—'}
                </dd>
              </div>
            ))}
            {actor.casterLevel > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-400">Caster level</dt>
                <dd>{actor.casterLevel}</dd>
              </div>
            )}
          </dl>
        )}
        {profileOpen && <div className="px-2.5 pb-2.5">{background}</div>}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-900/90 p-1 text-[11px]">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`flex-auto rounded px-1.5 py-1 font-medium transition ${
              subTab === id
                ? 'bg-slate-800 text-amber-200 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Vitals */}
      {subTab === 'vitals' && (
        <div className="flex flex-col gap-2">
          <HitPoints
            key={actor.id}
            actor={actor}
            onModifyHp={onModifyHp}
            onSetHp={props.onSetHp}
            expanded={hpExpanded}
            onToggle={() => setExpandedStat(hpExpanded ? null : 'Max HP')}
          >
            {breakdown}
          </HitPoints>

          <section
            aria-label="Ability Scores"
            className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2"
          >
            <h3 className="text-xs font-semibold text-slate-200">Ability Scores</h3>
            <div className="grid grid-cols-6 gap-1">
              {abilityKeys.map((ab) => {
                const score = actor.abilities[ab];
                const mod = abilityModifier(score);
                const label = abilityNames[ab];
                return (
                  <button
                    key={ab}
                    type="button"
                    aria-expanded={expandedStat === label}
                    aria-label={`${label} ${score}, modifier ${formatMod(mod)}`}
                    title={`${label} ${score} · Click to inspect formula`}
                    onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                    className={`rounded border py-1 text-center transition ${expandedStat === label ? 'border-amber-400 bg-amber-950/30' : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'}`}
                  >
                    <div className="text-[9px] uppercase text-slate-400">{ab}</div>
                    <div className="font-bold text-slate-100">{score}</div>
                    <div className="text-[10px] text-amber-300">{formatMod(mod)}</div>
                  </button>
                );
              })}
            </div>
            {ability && breakdown}
          </section>

          <section
            aria-label="AC"
            className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2"
          >
            <h3 className="text-xs font-semibold text-slate-200">AC</h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['AC (Normal)', effective.ac.normal],
                  ['AC (Touch)', effective.ac.touch],
                  ['AC (Flat-Footed)', effective.ac.flatFooted],
                ] as const
              ).map(([label, stat]) => (
                <button
                  key={label}
                  type="button"
                  title={formatBreakdownTooltip(label, stat)}
                  onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                  className={`rounded-lg border p-2 text-center transition ${
                    expandedStat === label
                      ? 'border-amber-400 bg-amber-950/30'
                      : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                  }`}
                >
                  <div className="text-[10px] text-slate-400">{label.replace('AC ', '')}</div>
                  <div className="text-base font-bold text-slate-100">{stat.total}</div>
                </button>
              ))}
            </div>
            {expandedStat?.startsWith('AC ') && breakdown}
          </section>

          <section
            aria-label="Saving Throws"
            className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2"
          >
            <h3 className="text-xs font-semibold text-slate-200">Saving Throws</h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['Fortitude', effective.saves.fort],
                  ['Reflex', effective.saves.ref],
                  ['Will', effective.saves.will],
                ] as const
              ).map(([label, stat]) => (
                <button
                  key={label}
                  type="button"
                  title={`${formatBreakdownTooltip(label, stat)}\nClick to inspect formula`}
                  onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                  onDoubleClick={() => triggerSaveRoll(label, stat.total)}
                  className={`rounded-lg border p-2 text-center transition ${
                    expandedStat === label
                      ? 'border-sky-400 bg-sky-950/30'
                      : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                  }`}
                >
                  <div className="text-[10px] text-slate-400">{label}</div>
                  <div className="text-sm font-bold text-sky-300">{formatMod(stat.total)}</div>
                </button>
              ))}
            </div>

            {!hpExpanded && !ability && !expandedStat?.startsWith('AC ') && breakdown}
          </section>

          {/* Active Conditions */}
          {actor.conditions.length > 0 && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/20 p-2">
              <div className="mb-1 text-[10px] font-semibold uppercase text-rose-300">
                Active Conditions
              </div>
              <div className="flex flex-wrap gap-1">
                {actor.conditions.map((cond) => (
                  <span
                    key={cond.id}
                    className="inline-flex items-center gap-1 rounded bg-rose-900/60 px-2 py-0.5 text-[11px] text-rose-100"
                  >
                    {cond.name}
                    {cond.remainingRounds !== null ? ` (${cond.remainingRounds}r)` : ''}
                    <button
                      type="button"
                      onClick={() => onRemoveCondition(actor.id, cond.id)}
                      className="text-rose-300 hover:text-white"
                      title="Remove condition"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'attacks' && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-slate-200">Attacks</span>
            <span className="text-[10px] text-slate-400">
              Target: {defaultTarget ? defaultTarget.name : 'Select enemy'}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            {actor.attacks.map((atk) => (
              <div
                key={atk.id}
                className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1"
              >
                <div>
                  <div className="font-medium text-slate-100">{atk.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {atk.attackBonus} • {atk.damage} ({atk.crit})
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!defaultTarget && diceMode === 'digital'}
                  onClick={() => triggerAttack(atk.name, atk.attackBonus)}
                  className="rounded bg-amber-600/80 px-2 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-500 disabled:opacity-40"
                >
                  {diceMode === 'physical' ? 'Phys Roll' : 'Attack'}
                </button>
              </div>
            ))}

            {/* Signature Necromancer Action: Grave Touch */}
            {actor.trackedResources.some((r) => r.name.toLowerCase().includes('grave touch')) && (
              <div className="flex items-center justify-between rounded border border-purple-500/30 bg-purple-950/30 px-2 py-1">
                <div>
                  <div className="font-medium text-purple-200">Grave Touch (Sp)</div>
                  <div className="text-[10px] text-purple-300/80">
                    Melee touch • Shaken (or Frightened if already shaken)
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!defaultTarget}
                  onClick={() => defaultTarget && onUseGraveTouch(actor.id, defaultTarget.id)}
                  className="rounded bg-purple-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                >
                  Touch
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* TAB 2: Skills */}
      {subTab === 'skills' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-col gap-1">
            {visibleSkills.map((sk) => {
              const { terms, total } = skillBreakdown(actor, sk, effective.skillModifier);
              const id = `${actor.id}:${sk.name}`;
              const open = expandedSkill === id;
              const trainedOnly = !imported.has(sk) && requiresTraining(sk.name);
              return (
                <div
                  key={id}
                  className={`rounded-lg border bg-slate-900/60 ${open ? 'border-amber-400/70' : 'border-slate-800'}`}
                >
                  <div className="flex items-center gap-1 pr-1.5">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${sk.name} ${formatMod(total)} breakdown${sk.armorCheckPenalty !== undefined ? `, armor check penalty applies (${formatMod(sk.armorCheckPenalty)})` : ''}`}
                      onClick={() => setExpandedSkill(open ? null : id)}
                      className="flex min-w-0 flex-1 items-center gap-1 rounded px-2 py-2 text-left hover:bg-slate-800/70"
                    >
                      <span className="font-medium text-slate-100">
                        {sk.name}
                        {sk.classSkill && (
                          <span className="ml-1 text-[9px] text-amber-400" title="Class skill">
                            ★
                          </span>
                        )}
                      </span>
                      {sk.armorCheckPenalty !== undefined && (
                        <svg
                          viewBox="0 0 16 18"
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 fill-sky-400/20 stroke-sky-300"
                          strokeWidth="1.5"
                        >
                          <title>
                            Armor check penalty applies ({formatMod(sk.armorCheckPenalty)})
                          </title>
                          <path d="M8 1 14 3.5V8Q14 13 8 17Q2 13 2 8V3.5Z" />
                          <path d="M5 8h6" />
                        </svg>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`Roll ${sk.name} ${formatMod(total)}`}
                      disabled={trainedOnly}
                      title={
                        trainedOnly ? 'Requires training' : `Roll ${sk.name} ${formatMod(total)}`
                      }
                      onClick={() => triggerSkillRoll(sk.name, total)}
                      className="min-w-10 shrink-0 rounded px-2 py-1 font-mono font-semibold text-sky-300 hover:bg-sky-900/50"
                    >
                      {trainedOnly ? 'Trained only' : formatMod(total)}
                    </button>
                  </div>
                  {open && (
                    <section
                      aria-label={`${sk.name} breakdown`}
                      className="mx-1 mb-1 rounded-md bg-slate-950/90 p-2 text-[11px]"
                    >
                      <div className="mb-1 flex justify-between gap-2 font-semibold text-amber-200">
                        <span>
                          {sk.name} Breakdown = {formatMod(total)}
                        </span>
                        <button
                          type="button"
                          aria-label="Close breakdown"
                          onClick={() => setExpandedSkill(null)}
                          className="px-1 text-slate-400 hover:text-slate-100"
                        >
                          ✕
                        </button>
                      </div>
                      {terms.map((term, index) => (
                        <div
                          key={`${term.label}-${index}`}
                          className="flex justify-between gap-2 text-slate-200"
                        >
                          <span>{term.label}</span>
                          <span className="font-mono">{formatMod(term.value)}</span>
                        </div>
                      ))}
                      {sk.situational && (
                        <p className="mt-1.5 border-t border-slate-800 pt-1 text-slate-400">
                          Situational · {sk.situational}
                        </p>
                      )}
                    </section>
                  )}
                </div>
              );
            })}
          </div>
          {visibleSkills.length === 0 && <p className="p-2 text-slate-400">No skills selected.</p>}
          <details className="rounded-lg border border-slate-800 bg-slate-900/60">
            <summary className="cursor-pointer p-2 font-semibold text-slate-200 hover:text-amber-200">
              Show / Hide Skills
            </summary>
            <div className="border-t border-slate-800 px-2 py-1">
              {allSkills.filter((sk) => !specialtyGroup(sk.name)).map(skillOption)}
              {['Craft', 'Perform', 'Profession'].map((group) => {
                const options = allSkills.filter(
                  (sk) => specialtyGroup(sk.name) === group.toLowerCase(),
                );
                return (
                  <details key={group} className="border-t border-slate-800">
                    <summary className="cursor-pointer py-2 text-sky-200">
                      {group} specialties ({options.length})
                    </summary>
                    <div className="pl-2">{options.map(skillOption)}</div>
                  </details>
                );
              })}
            </div>
          </details>
        </div>
      )}

      {/* TAB 3: Spells & Prep */}
      {subTab === 'spells' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300">
            <span>Concentration: {formatMod(actor.concentrationMod)}</span>
            {actor.oppositionSchools.length > 0 && (
              <span className="text-rose-300">Opp: {actor.oppositionSchools.join(', ')}</span>
            )}
          </div>
          {actor.spellsPrepared.length === 0
            ? actor.spellsKnown.map((spell) => (
                <div key={spell.id} className="rounded border border-slate-800 bg-slate-900/50 p-2">
                  {spell.name} • Level {spell.level} • Known
                </div>
              ))
            : actor.spellsPrepared.map((sp) => {
                const computedDc = effective.spellDcByLevel(sp.level, sp.school);
                const displayDc = sp.saveDc ?? computedDc.total;
                return (
                  <div
                    key={sp.id}
                    className="rounded-lg border border-slate-800 bg-slate-900/70 p-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-purple-200">
                          {sp.name}{' '}
                          <span className="text-[10px] text-slate-400">
                            (Lvl {sp.level} {sp.school})
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          DC {displayDc} • {sp.castingTime}
                          {sp.saveText ? ` • ${sp.saveText}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!sp.unlimited && sp.castsLeft <= 0}
                        onClick={() => onCastSpell(actor.id, sp.name, defaultTarget?.id)}
                        className="rounded bg-purple-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                      >
                        Cast ({sp.unlimited ? '∞' : sp.castsLeft})
                      </button>
                    </div>
                  </div>
                );
              })}
        </div>
      )}

      {/* TAB 4: Abilities & Feats */}
      {subTab === 'abilities' && (
        <div className="flex flex-col gap-2">
          {/* Clickable Tracked Resource Pips */}
          {actor.trackedResources.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="mb-1.5 font-semibold text-slate-200">Tracked Resources</div>
              <div className="flex flex-col gap-2">
                {actor.trackedResources.map((res) => (
                  <div key={res.id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-medium text-slate-200">{res.name}</span>
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-amber-300">
                          {res.current}/{res.max}
                        </span>
                        <button
                          type="button"
                          disabled={res.current <= 0}
                          onClick={() => onSpendResource(actor.id, res.id, -1)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          disabled={res.current >= res.max}
                          onClick={() => onSpendResource(actor.id, res.id, 1)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    {res.max <= 12 && (
                      <div className="flex flex-wrap gap-1">
                        {Array.from({ length: res.max }).map((_, idx) => {
                          const filled = idx < res.current;
                          return (
                            <button
                              key={`${res.id}-pip-${idx}`}
                              type="button"
                              aria-label={`${res.name} pip ${idx + 1}`}
                              onClick={() => onSpendResource(actor.id, res.id, filled ? -1 : 1)}
                              className={`h-3 w-3 rounded-full border transition ${
                                filled
                                  ? 'border-amber-300 bg-amber-400'
                                  : 'border-slate-600 bg-slate-900'
                              }`}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
            <div className="mb-1 font-semibold text-amber-200">Feats ({actor.feats.length})</div>
            <div className="flex flex-wrap gap-1">
              {actor.feats.map((f) => (
                <span
                  key={f}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                >
                  {f}
                </span>
              ))}
            </div>
          </div>
          {actor.traits.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
              <div className="mb-1 font-semibold text-sky-200">Traits</div>
              <div className="flex flex-wrap gap-1">
                {actor.traits.map((t) => (
                  <span
                    key={t}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
            <div className="mb-1 font-semibold text-purple-200">Special Abilities</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
              {actor.specialAbilities.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* TAB 5: Minions & Undead Control Pool */}
      {subTab === 'minions' && (
        <div className="flex flex-col gap-2">
          {undeadPool && actor.casterLevel > 0 && (
            <div className="rounded-lg border border-purple-500/40 bg-purple-950/20 p-2.5">
              <div className="flex items-center justify-between font-semibold text-purple-200">
                <span>Undead Control Pool</span>
                {undeadPool.hasUndeadMaster && (
                  <span className="rounded bg-purple-800/70 px-1.5 py-0.5 text-[10px]">
                    Undead Master (+4 CL)
                  </span>
                )}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-1.5 text-[11px] text-slate-300">
                <div>
                  Control Cap: {undeadPool.controlledHd} / {undeadPool.maxControlPoolHd} HD
                </div>
                <div>Single Cast: up to {undeadPool.maxAnimateSingleCastHd} HD</div>
              </div>
            </div>
          )}

          {minions.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 p-2"
            >
              <div>
                <div className="font-semibold text-slate-100">{m.name}</div>
                <div className="text-[10px] text-slate-400">
                  {m.kind} • HP {m.hpCurrent}/{m.hpMax} • AC {m.ac.normal} • Speed {m.speedFt} ft
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectActor(m.id)}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-amber-200 hover:bg-slate-700"
              >
                Open Sheet
              </button>
            </div>
          ))}
        </div>
      )}

      {/* TAB 6: Bio */}
      {subTab === 'bio' && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 text-[11px] leading-relaxed text-slate-300">
          <div className="mb-1 font-semibold text-amber-200">Languages</div>
          <div className="mb-2 text-slate-400">
            {actor.languages.length > 0 ? actor.languages.join(', ') : 'Common'}
          </div>
          {!profileOpen && background}
        </div>
      )}
    </div>
  );
}
