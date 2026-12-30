import type {
  Actor,
  AttackEntry,
  AttackModifier,
  FeatureChange,
  InventoryItem,
  PendingRollRequest,
  SheetModifier,
  SkillEntry,
  SpellEntry,
  Spellbook,
} from '@aigm/domain';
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
import { useEffect, useMemo, useState } from 'react';
import { vttApi } from '../lib/api.js';
import { computeLevelSpellsPerDay, getSpecialistSchoolInfo } from '../lib/arcane-schools.js';
import { CombatSection } from './CombatSection.js';
import { type ExpandableFeatureItem, ExpandableFeatureList } from './ExpandableFeatureList.js';
import { HitPoints, type HpControls, MaxHpTerms } from './HitPoints.js';
import { Modal } from './Modal.js';
import { PrepareSpellsModal } from './PrepareSpellsModal.js';
import {
  SectionGearButton,
  SectionModifierDrawer,
  type TargetOption,
} from './SectionModifierDrawer.js';
import { SpellbookModal } from './SpellbookModal.js';
import { btnPrimary, cardSurface, inputSurface, sectionHeader } from './panel-styles.js';

function baseEntryName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim();
}

async function fetchCompendiumEntryText(
  name: string,
  kind: ExpandableFeatureItem['fallbackKind'] | 'spell',
  compendiumSlug?: string | null,
): Promise<{ text: string; sourceBook?: string } | null> {
  if (compendiumSlug) {
    const direct = await vttApi.getRule(compendiumSlug).catch(() => null);
    if (direct?.rule.cleanText.trim()) {
      return {
        text: direct.rule.cleanText.trim(),
        sourceBook: direct.rule.sourceBook || undefined,
      };
    }
  }
  const candidates = [name.trim()];
  const stripped = baseEntryName(name);
  if (stripped && stripped.toLowerCase() !== candidates[0]?.toLowerCase()) {
    candidates.push(stripped);
  }
  const categories =
    kind === 'feat'
      ? (['feats', undefined] as const)
      : kind === 'spell'
        ? (['magic', undefined] as const)
        : kind === 'special'
          ? [undefined]
          : (['traits', undefined] as const);
  for (const category of categories) {
    for (const query of candidates) {
      const res = await vttApi.searchCompendium(query, category, 8).catch(() => null);
      if (!res?.results.length) continue;
      const lower = query.toLowerCase();
      // Magic items may be indexed noun first, e.g. "Belt, Heavyload".
      const exact = res.results.find((r) => {
        const title = r.title.trim().toLowerCase();
        return (
          title === lower || (kind === 'special' && title.split(', ').reverse().join(' ') === lower)
        );
      });
      if (kind === 'special' && !exact) continue;
      const match =
        exact ??
        res.results.find(
          (r) =>
            r.title.trim().toLowerCase().startsWith(`${lower} (`) &&
            !r.title.toLowerCase().includes('(mythic)'),
        ) ??
        res.results.find((r) => r.title.trim().toLowerCase().startsWith(lower)) ??
        res.results[0];
      if (!match) continue;
      const detail = await vttApi.getRule(match.slug).catch(() => null);
      const text = detail?.rule.cleanText.trim() || match.summary.trim();
      if (text)
        return { text, sourceBook: detail?.rule.sourceBook || match.sourceBook || undefined };
    }
  }
  return null;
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

type SheetTab = 'vitals' | 'skills' | 'spells' | 'abilities' | 'minions';

interface CharacterSheetPanelProps extends HpControls {
  readonly campaignId: string;
  readonly actors: readonly Actor[];
  readonly items?: readonly InventoryItem[];
  readonly selectedActorId: string | null;
  readonly sceneActorIds: readonly string[];
  readonly targetActorId: string | null;
  readonly diceMode: 'digital' | 'physical';
  readonly onSelectActor: (actorId: string) => void;
  readonly onSaveBio: (actorId: string, bio: string) => Promise<boolean>;
  readonly canEditFeatures: (actor: Actor) => boolean;
  readonly onSaveFeature: (change: FeatureChange) => Promise<boolean>;
  readonly onSaveAttacks: (actor: Actor, attacks: readonly AttackEntry[]) => Promise<boolean>;
  readonly onSaveCombatModifiers: (
    actor: Actor,
    combatModifiers: readonly AttackModifier[],
  ) => Promise<boolean>;
  readonly onSaveSheetModifiers: (
    actor: Actor,
    sheetModifiers: readonly SheetModifier[],
  ) => Promise<boolean>;
  readonly onSaveSkills: (actor: Actor, skills: readonly SkillEntry[]) => Promise<boolean>;
  readonly onSaveLanguages: (actor: Actor, languages: readonly string[]) => Promise<boolean>;
  readonly onSaveSpellbooks: (
    actor: Actor,
    spellbooks: readonly Spellbook[],
    spellsKnown: readonly SpellEntry[],
  ) => Promise<boolean>;
  readonly onSaveSpellsPrepared: (
    actor: Actor,
    spellsPrepared: readonly SpellEntry[],
  ) => Promise<boolean>;
  readonly onRemoveCondition: (actorId: string, conditionId: string) => void;
  readonly onRollSkill: (actorId: string, skillName: string) => void;
  readonly onResolveAttack: (
    attackerId: string,
    targetId: string,
    attackName: string,
    activeModifiers?: readonly AttackModifier[],
  ) => void;
  readonly onCastSpell: (casterId: string, spellName: string, targetId?: string) => void;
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
    items,
    selectedActorId,
    targetActorId,
    sceneActorIds,
    diceMode,
    onSelectActor,
    onSaveAttacks,
    onSaveCombatModifiers,
    onSaveSheetModifiers,
    onSaveSkills,
    onSaveLanguages,
    onSaveSpellbooks,
    onSaveSpellsPrepared,
    onModifyHp,
    onRemoveCondition,
    onRollSkill,
    onResolveAttack,
    onCastSpell,
    onRequestPhysicalRoll,
  } = props;
  const [expandedProfile, setExpandedProfile] = useState<string | null>(null);
  const [story, setStory] = useState<{ id: string; draft: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const [selectedTab, setSubTab] = useState<SheetTab>('vitals');
  const [expandedStat, setExpandedStat] = useState<string | null>(null);
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);
  const [spellbookOpen, setSpellbookOpen] = useState(false);
  const [prepareOpen, setPrepareOpen] = useState(false);
  const [openModSection, setOpenModSection] = useState<
    'hp' | 'abilities' | 'ac' | 'saves' | 'combat' | null
  >(null);
  const [editingSkillsMode, setEditingSkillsMode] = useState(false);
  const [skillDraft, setSkillDraft] = useState<{
    name: string;
    ranks: string;
    classSkill: boolean;
    manualMod: string;
  } | null>(null);
  const [editingLanguages, setEditingLanguages] = useState(false);
  const [newLanguageDraft, setNewLanguageDraft] = useState('');
  const [expandedEntries, setExpandedEntries] = useState<Record<string, boolean>>({});
  const [fetchedEntryText, setFetchedEntryText] = useState<
    Record<string, { loading: boolean; text: string | null; sourceBook?: string }>
  >({});
  const [compendiumRaceTraits, setCompendiumRaceTraits] = useState<
    Record<string, Array<{ name: string; description: string; level: number; source: string }>>
  >({});

  // Party & minion switcher prioritizes PCs, companions, minions, and controlled undead
  const controllableActors = useMemo(() => {
    const partyKinds = new Set(['pc', 'companion', 'minion', 'undead']);
    const party = actors.filter((a) => partyKinds.has(a.kind));
    return party.length > 0 ? party : actors;
  }, [actors]);

  const actor =
    actors.find((a) => a.id === selectedActorId) ?? controllableActors[0] ?? actors[0] ?? null;

  useEffect(() => {
    const raceKey = actor?.race?.trim().toLowerCase() ?? '';
    if (!raceKey || compendiumRaceTraits[raceKey]) return;
    let cancelled = false;
    void vttApi
      .getRaceTraits(raceKey)
      .then((res) => {
        if (!cancelled) {
          setCompendiumRaceTraits((prev) => ({ ...prev, [raceKey]: res.traits }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCompendiumRaceTraits((prev) => ({ ...prev, [raceKey]: [] }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [actor?.race, compendiumRaceTraits]);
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

  const specialistSchool = useMemo(() => (actor ? getSpecialistSchoolInfo(actor) : null), [actor]);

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
      ['vitals', 'Core'],
      ['skills', 'Skills'],
      ['spells', 'Spells'],
      ['abilities', 'Features'],
      ['minions', 'Minions'],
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
    Initiative: effective.combat.initiative,
    BAB: effective.combat.bab,
    CMB: effective.combat.cmb,
    CMD: effective.combat.cmd,
  };

  const ability = abilityKeys.find((key) => abilityNames[key] === expandedStat);
  const score = ability ? effective.abilities[ability].total : undefined;
  const base = ability ? actor.baseAbilities?.[ability] : undefined;
  const hpExpanded = expandedStat === 'Max HP';
  const sheetModifiers = actor.sheetModifiers ?? [];
  const sectionTargets: Record<
    'hp' | 'abilities' | 'ac' | 'saves' | 'combat',
    { title: string; defaultBonusType: string; targets: readonly TargetOption[] }
  > = {
    hp: {
      title: 'Hit Points',
      defaultBonusType: 'untyped',
      targets: [{ value: 'hp_max', label: 'Max HP' }],
    },
    abilities: {
      title: 'Ability Scores',
      defaultBonusType: 'enhancement',
      targets: [
        { value: 'str', label: 'Strength' },
        { value: 'dex', label: 'Dexterity' },
        { value: 'con', label: 'Constitution' },
        { value: 'int', label: 'Intelligence' },
        { value: 'wis', label: 'Wisdom' },
        { value: 'cha', label: 'Charisma' },
      ],
    },
    ac: {
      title: 'AC',
      defaultBonusType: 'armor',
      targets: [{ value: 'ac', label: 'Armor Class' }],
    },
    saves: {
      title: 'Saves',
      defaultBonusType: 'resistance',
      targets: [
        { value: 'all_saves', label: 'All Saves' },
        { value: 'fort', label: 'Fortitude' },
        { value: 'ref', label: 'Reflex' },
        { value: 'will', label: 'Will' },
      ],
    },
    combat: {
      title: 'Combat',
      defaultBonusType: 'untyped',
      targets: [
        { value: 'initiative', label: 'Initiative' },
        { value: 'bab', label: 'BAB' },
        { value: 'cmb', label: 'CMB' },
        { value: 'cmd', label: 'CMD' },
      ],
    },
  };
  const renderSectionGear = (sec: 'hp' | 'abilities' | 'ac' | 'saves' | 'combat') => {
    const cfg = sectionTargets[sec];
    const targetSet = new Set(cfg.targets.map((t) => t.value));
    const activeCount = sheetModifiers.filter((m) => m.enabled && targetSet.has(m.target)).length;
    return (
      <SectionGearButton
        label={cfg.title}
        open={openModSection === sec}
        activeCount={activeCount}
        onClick={() => setOpenModSection((prev) => (prev === sec ? null : sec))}
      />
    );
  };
  const renderSectionDrawer = (sec: 'hp' | 'abilities' | 'ac' | 'saves' | 'combat') => {
    if (openModSection !== sec) return null;
    const cfg = sectionTargets[sec];
    const targetSet = new Set(cfg.targets.map((t) => t.value));
    const mods = sheetModifiers.filter((m) => targetSet.has(m.target));
    return (
      <SectionModifierDrawer
        sectionTitle={cfg.title}
        targets={cfg.targets}
        defaultBonusType={cfg.defaultBonusType}
        modifiers={mods}
        allModifiers={sheetModifiers}
        onSave={(next) => onSaveSheetModifiers(actor, next)}
        onClose={() => setOpenModSection(null)}
      />
    );
  };
  const breakdown = expandedStat && (
    <section
      aria-label={`${expandedStat} breakdown`}
      className="rounded-lg border border-amber-500/40 bg-slate-950/90 p-2 text-[11px]"
    >
      <div className="mb-1 flex items-center justify-between font-semibold text-amber-200">
        <span>
          {expandedStat} Breakdown ={' '}
          {hpExpanded ? effective.hpMax.total : (score ?? statDetails[expandedStat]?.total)}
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
          <>
            <MaxHpTerms actor={actor} />
            {appliedTerms(effective.hpMax)
              .filter((t) => t.sourceId !== 'hp:base')
              .map((t, idx) => (
                <div key={`${t.sourceId}-${idx}`} className="flex justify-between text-amber-200">
                  <span>
                    {t.label} <span className="text-[10px] text-slate-400">({t.bonusType})</span>
                  </span>
                  <span className="font-mono">{formatMod(t.value)}</span>
                </div>
              ))}
          </>
        ) : score !== undefined && ability ? (
          <>
            <div className="flex justify-between">
              <span>{base === undefined ? 'Recorded score' : 'Base score'}</span>
              <span className="font-mono">{base ?? actor.abilities[ability]}</span>
            </div>
            {abilityAdjustments(actor, ability).map((term) => (
              <div key={term.label} className="flex justify-between">
                <span>{term.label.charAt(0).toUpperCase() + term.label.slice(1)}</span>
                <span className="font-mono">{formatMod(term.value)}</span>
              </div>
            ))}
            {appliedTerms(effective.abilities[ability])
              .filter((t) => !t.sourceId.endsWith(':base'))
              .map((t, idx) => (
                <div key={`${t.sourceId}-${idx}`} className="flex justify-between text-amber-200">
                  <span>
                    {t.label} <span className="text-[10px] text-slate-400">({t.bonusType})</span>
                  </span>
                  <span className="font-mono">{formatMod(t.value)}</span>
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
    <div className="flex min-h-full flex-col gap-2.5 text-xs">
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
                actor.deity,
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
            effectiveHpMax={effective.hpMax.total}
            onModifyHp={onModifyHp}
            onSetHp={props.onSetHp}
            expanded={hpExpanded}
            onToggle={() => setExpandedStat(hpExpanded ? null : 'Max HP')}
            headerAction={renderSectionGear('hp')}
            modifierDrawer={renderSectionDrawer('hp')}
          >
            {breakdown}
          </HitPoints>

          <section aria-label="Ability Scores" className={`flex flex-col gap-1.5 ${cardSurface}`}>
            <div className={`flex items-center justify-between gap-2 ${sectionHeader}`}>
              <h3>Ability Scores</h3>
              {renderSectionGear('abilities')}
            </div>
            {renderSectionDrawer('abilities')}
            <div className="grid grid-cols-6 gap-1">
              {abilityKeys.map((ab) => {
                const abScore = effective.abilities[ab].total;
                const mod = abilityModifier(abScore);
                const label = abilityNames[ab];
                return (
                  <button
                    key={ab}
                    type="button"
                    aria-expanded={expandedStat === label}
                    aria-label={`${label} ${abScore}, modifier ${formatMod(mod)}`}
                    title={`${label} ${abScore} · Click to inspect formula`}
                    onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                    className={`rounded border py-1 text-center transition ${expandedStat === label ? 'border-amber-400 bg-amber-950/30' : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'}`}
                  >
                    <div className="text-[10px] uppercase text-slate-400">{ab}</div>
                    <div className="font-bold text-slate-100">{abScore}</div>
                    <div className="text-[10px] text-amber-300">{formatMod(mod)}</div>
                  </button>
                );
              })}
            </div>
            {ability && breakdown}
          </section>

          <section aria-label="AC" className={`flex flex-col gap-1.5 ${cardSurface}`}>
            <div className={`flex items-center justify-between gap-2 ${sectionHeader}`}>
              <h3>AC</h3>
              {renderSectionGear('ac')}
            </div>
            {renderSectionDrawer('ac')}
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

          <section aria-label="Saves" className={`flex flex-col gap-1.5 ${cardSurface}`}>
            <div className={`flex items-center justify-between gap-2 ${sectionHeader}`}>
              <h3>Saves</h3>
              {renderSectionGear('saves')}
            </div>
            {renderSectionDrawer('saves')}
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

            {expandedStat && ['Fortitude', 'Reflex', 'Will'].includes(expandedStat) && breakdown}
          </section>

          <CombatSection
            campaignId={campaignId}
            actor={actor}
            items={items}
            effective={effective}
            defaultTarget={defaultTarget}
            diceMode={diceMode}
            expandedStat={expandedStat}
            onToggleStat={(label) => setExpandedStat((prev) => (prev === label ? null : label))}
            onResolveAttack={onResolveAttack}
            onRequestPhysicalRoll={onRequestPhysicalRoll}
            onSaveAttacks={onSaveAttacks}
            onSaveCombatModifiers={onSaveCombatModifiers}
            headerAction={renderSectionGear('combat')}
            modifierDrawer={renderSectionDrawer('combat')}
          >
            {expandedStat &&
              ['Initiative', 'BAB', 'CMB', 'CMD'].includes(expandedStat) &&
              breakdown}
          </CombatSection>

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

      {/* TAB 2: Skills */}
      {subTab === 'skills' && (
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5">
            <h3 className="text-xs font-semibold text-slate-200">Skills</h3>
            <SectionGearButton
              label="Skills"
              open={editingSkillsMode}
              activeCount={0}
              onClick={() => {
                setEditingSkillsMode((prev) => !prev);
                setSkillDraft(null);
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            {visibleSkills.map((sk) => {
              const { terms, total } = skillBreakdown(actor, sk, effective.skillModifier);
              const id = `${actor.id}:${sk.name}`;
              const open = expandedSkill === id;
              const isEditingThis = editingSkillsMode && skillDraft?.name === sk.name;
              const trainedOnly = !imported.has(sk) && requiresTraining(sk.name);
              const startEditSkill = () => {
                const abMod = sk.abilityBonus ?? abilityModifier(actor.abilities[sk.ability]);
                const baseTotal =
                  abMod +
                  sk.ranks +
                  (sk.classSkill && sk.ranks > 0 ? 3 : 0) +
                  (sk.armorCheckPenalty ?? 0);
                setSkillDraft({
                  name: sk.name,
                  ranks: String(sk.ranks),
                  classSkill: sk.classSkill,
                  manualMod: String(sk.total - baseTotal),
                });
              };
              const saveSkillEdit = async (e: React.FormEvent) => {
                e.preventDefault();
                if (!skillDraft) return;
                const nextRanks = Math.max(0, Number.parseInt(skillDraft.ranks, 10) || 0);
                const nextManual = Number.parseInt(skillDraft.manualMod, 10) || 0;
                const abMod = sk.abilityBonus ?? abilityModifier(actor.abilities[sk.ability]);
                const nextTotal =
                  abMod +
                  nextRanks +
                  (skillDraft.classSkill && nextRanks > 0 ? 3 : 0) +
                  (sk.armorCheckPenalty ?? 0) +
                  nextManual;
                const updated: SkillEntry = {
                  ...sk,
                  ranks: nextRanks,
                  classSkill: skillDraft.classSkill,
                  total: nextTotal,
                };
                const exists = actor.skills.some(
                  (s) => s.name.toLowerCase() === sk.name.toLowerCase(),
                );
                const nextSkills = exists
                  ? actor.skills.map((s) =>
                      s.name.toLowerCase() === sk.name.toLowerCase() ? updated : s,
                    )
                  : [...actor.skills, updated];
                const ok = await onSaveSkills(actor, nextSkills);
                if (ok) setSkillDraft(null);
              };
              return (
                <div
                  key={id}
                  className={`rounded-lg border bg-slate-900/60 ${
                    isEditingThis || open ? 'border-amber-400/70' : 'border-slate-800'
                  }`}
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
                        {sk.name}{' '}
                        <span className="text-[10px] font-normal text-slate-400">
                          ({sk.ability})
                        </span>
                        {sk.classSkill && (
                          <span className="ml-1 text-[10px] text-amber-400" title="Class skill">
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
                    {editingSkillsMode && (
                      <button
                        type="button"
                        onClick={() => (isEditingThis ? setSkillDraft(null) : startEditSkill())}
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          isEditingThis
                            ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                            : 'bg-slate-800 text-sky-300 hover:bg-slate-700'
                        }`}
                      >
                        {isEditingThis ? 'Close' : 'Edit'}
                      </button>
                    )}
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
                  {isEditingThis && skillDraft && (
                    <form
                      onSubmit={(e) => void saveSkillEdit(e)}
                      className="mx-1 mb-1 flex flex-col gap-1.5 rounded-md border border-amber-500/35 bg-slate-950/90 p-2 text-[11px]"
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                          Ranks
                          <input
                            type="number"
                            min={0}
                            value={skillDraft.ranks}
                            onChange={(e) =>
                              setSkillDraft({ ...skillDraft, ranks: e.target.value })
                            }
                            className={`${inputSurface} px-2 py-1 font-mono text-[11px]`}
                          />
                        </label>
                        <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                          Manual Modifier
                          <input
                            type="number"
                            value={skillDraft.manualMod}
                            onChange={(e) =>
                              setSkillDraft({ ...skillDraft, manualMod: e.target.value })
                            }
                            className={`${inputSurface} px-2 py-1 font-mono text-[11px]`}
                          />
                        </label>
                      </div>
                      <div className="flex items-center justify-between pt-0.5">
                        <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
                          <input
                            type="checkbox"
                            checked={skillDraft.classSkill}
                            onChange={(e) =>
                              setSkillDraft({ ...skillDraft, classSkill: e.target.checked })
                            }
                            className="accent-amber-400"
                          />
                          Class skill (+3 when trained)
                        </label>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSkillDraft(null)}
                            className="rounded bg-slate-800 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
                          >
                            Cancel
                          </button>
                          <button type="submit" className={btnPrimary}>
                            Save
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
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
          {(() => {
            const toggleKey = `skills-config:${actor.id}`;
            const configOpen = Boolean(expandedEntries[toggleKey]);
            return (
              <div className="rounded-lg border border-slate-800 bg-slate-900/60">
                <button
                  type="button"
                  aria-expanded={configOpen}
                  onClick={() =>
                    setExpandedEntries((prev) => ({ ...prev, [toggleKey]: !configOpen }))
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-slate-200 hover:bg-slate-800/60 hover:text-amber-200"
                >
                  <span>Show / Hide Skills</span>
                </button>
                {configOpen && (
                  <div className="border-t border-slate-800 px-2.5 py-1.5">
                    {allSkills.filter((sk) => !specialtyGroup(sk.name)).map(skillOption)}
                    {['Craft', 'Perform', 'Profession'].map((group) => {
                      const options = allSkills.filter(
                        (sk) => specialtyGroup(sk.name) === group.toLowerCase(),
                      );
                      const groupKey = `skills-group:${actor.id}:${group}`;
                      const groupOpen = Boolean(expandedEntries[groupKey]);
                      return (
                        <div key={group} className="border-t border-slate-800">
                          <button
                            type="button"
                            aria-expanded={groupOpen}
                            onClick={() =>
                              setExpandedEntries((prev) => ({ ...prev, [groupKey]: !groupOpen }))
                            }
                            className="flex w-full items-center justify-between py-1.5 text-left text-[11px] font-medium text-sky-200 hover:text-sky-100"
                          >
                            <span>{group} specialties</span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {options.length}
                            </span>
                          </button>
                          {groupOpen && <div className="pl-2">{options.map(skillOption)}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
          <section
            aria-label="Languages"
            className="sticky bottom-0 z-10 mt-auto flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900 p-2.5 shadow-[0_-8px_16px_-6px_rgba(2,6,23,0.9)]"
          >
            <div className={`flex items-center justify-between gap-2 ${sectionHeader}`}>
              <h3 className="text-amber-200">Languages</h3>
              <SectionGearButton
                label="Languages"
                open={editingLanguages}
                activeCount={0}
                onClick={() => setEditingLanguages((prev) => !prev)}
              />
            </div>
            {editingLanguages ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap gap-1">
                  {(actor.languages.length > 0 ? actor.languages : ['Common']).map((lang) => (
                    <span
                      key={lang}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200"
                    >
                      {lang}
                      <button
                        type="button"
                        aria-label={`Remove ${lang}`}
                        onClick={() => {
                          const current = actor.languages.length > 0 ? actor.languages : ['Common'];
                          void onSaveLanguages(
                            actor,
                            current.filter((l) => l !== lang),
                          );
                        }}
                        className="text-slate-400 hover:text-rose-300"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = newLanguageDraft.trim();
                    if (!trimmed) return;
                    const current = actor.languages.length > 0 ? actor.languages : ['Common'];
                    if (current.some((l) => l.toLowerCase() === trimmed.toLowerCase())) {
                      setNewLanguageDraft('');
                      return;
                    }
                    void onSaveLanguages(actor, [...current, trimmed]).then((ok) => {
                      if (ok) setNewLanguageDraft('');
                    });
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    placeholder="Add language (e.g., Necril, Draconic)"
                    value={newLanguageDraft}
                    onChange={(e) => setNewLanguageDraft(e.target.value)}
                    className={`min-w-0 flex-1 ${inputSurface} px-2 py-1 text-[11px]`}
                  />
                  <button type="submit" disabled={!newLanguageDraft.trim()} className={btnPrimary}>
                    Add
                  </button>
                </form>
              </div>
            ) : (
              <p className="text-[11px] text-slate-300">
                {actor.languages.length > 0 ? actor.languages.join(', ') : 'Common'}
              </p>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: Spells & Prep */}
      {subTab === 'spells' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300">
            <span>Concentration: {formatMod(actor.concentrationMod)}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPrepareOpen(true)}
                className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/35"
              >
                Prepare Spells
              </button>
              <button
                type="button"
                onClick={() => setSpellbookOpen(true)}
                className="rounded bg-purple-600/30 px-2 py-0.5 text-[10px] font-semibold text-purple-200 ring-1 ring-purple-400/40 hover:bg-purple-600/45"
              >
                Spellbook(s)
              </button>
            </div>
          </div>
          {specialistSchool &&
            (() => {
              const schoolHeaderKey = `school-section:${actor.id}:${specialistSchool.school}`;
              const schoolOpen = Boolean(expandedEntries[schoolHeaderKey]);
              return (
                <section
                  aria-label={`${specialistSchool.school} School Features`}
                  className="rounded-lg border border-purple-500/30 bg-purple-950/15"
                >
                  <button
                    type="button"
                    aria-expanded={schoolOpen}
                    onClick={() =>
                      setExpandedEntries((prev) => ({
                        ...prev,
                        [schoolHeaderKey]: !schoolOpen,
                      }))
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-purple-950/30"
                  >
                    <span className="font-semibold text-purple-200">
                      {specialistSchool.school} School Specialist
                    </span>
                  </button>
                  {schoolOpen && (
                    <div className="flex flex-col gap-1 border-t border-purple-500/20 p-2">
                      {specialistSchool.features.map((feat) => {
                        const key = `school:${actor.id}:${feat.id}`;
                        const open = Boolean(expandedEntries[key]);
                        const unlocked = actor.level >= feat.minLevel;
                        return (
                          <div
                            key={key}
                            className={`rounded-md border bg-slate-950/70 transition ${
                              open ? 'border-purple-400/60' : 'border-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() =>
                                setExpandedEntries((prev) => ({ ...prev, [key]: !open }))
                              }
                              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-slate-800/70"
                            >
                              <div className="min-w-0 flex-1">
                                <span
                                  className={`font-medium ${unlocked ? 'text-slate-100' : 'text-slate-400'}`}
                                >
                                  {feat.name}
                                </span>
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({feat.type})
                                </span>
                                <div className="text-[10px] text-purple-200/80">
                                  {feat.uses
                                    ? `${feat.uses.current}/${feat.uses.max} left • ${feat.summary}`
                                    : feat.summary}
                                </div>
                              </div>
                              <span className="flex shrink-0 items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                    unlocked
                                      ? 'bg-purple-900/50 text-purple-200'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {unlocked ? `Lv ${feat.minLevel}` : `Unlocks Lv ${feat.minLevel}`}
                                </span>
                              </span>
                            </button>
                            {open && (
                              <div className="border-t border-slate-800 px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
                                {feat.description}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })()}
          {(() => {
            const isPrepared = actor.spellsPrepared.length > 0;
            const sourceSpells = isPrepared ? actor.spellsPrepared : actor.spellsKnown;
            const sortedSpells = [...sourceSpells].sort(
              (a, b) => a.level - b.level || a.name.localeCompare(b.name),
            );
            const levels = Array.from(new Set(sortedSpells.map((s) => s.level))).sort(
              (a, b) => a - b,
            );

            return levels.map((lvl) => {
              const levelSpells = sortedSpells.filter((s) => s.level === lvl);
              const levelKey = `spell-level:${actor.id}:${lvl}`;
              const levelOpen = expandedEntries[levelKey] !== false;
              const levelLabel = lvl === 0 ? 'Level 0 (Cantrips)' : `Level ${lvl} Spells`;
              const slots = computeLevelSpellsPerDay(
                actor,
                lvl,
                levelSpells,
                Boolean(specialistSchool),
              );

              return (
                <section
                  key={levelKey}
                  aria-label={levelLabel}
                  className="rounded-lg border border-slate-800 bg-slate-900/50"
                >
                  <button
                    type="button"
                    aria-expanded={levelOpen}
                    onClick={() =>
                      setExpandedEntries((prev) => ({
                        ...prev,
                        [levelKey]: !levelOpen,
                      }))
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-semibold text-purple-200 hover:bg-slate-800/60"
                  >
                    <span>{levelLabel}</span>
                    <span className="font-mono text-[10px] text-slate-300">
                      {slots.remaining} / {slots.max}
                    </span>
                  </button>

                  {levelOpen && (
                    <div className="flex flex-col gap-1.5 border-t border-slate-800 p-1.5">
                      {levelSpells.map((sp) => {
                        const key = `spell:${actor.id}:${sp.id}`;
                        const open = Boolean(expandedEntries[key]);
                        const cached = fetchedEntryText[key];
                        const toggleSpell = () => {
                          const nextOpen = !open;
                          setExpandedEntries((prev) => ({ ...prev, [key]: nextOpen }));
                          if (nextOpen && !cached) {
                            setFetchedEntryText((prev) => ({
                              ...prev,
                              [key]: { loading: true, text: null },
                            }));
                            void fetchCompendiumEntryText(sp.name, 'spell', sp.compendiumSlug).then(
                              (result) => {
                                setFetchedEntryText((prev) => ({
                                  ...prev,
                                  [key]: {
                                    loading: false,
                                    text: result?.text ?? null,
                                    sourceBook: result?.sourceBook,
                                  },
                                }));
                              },
                            );
                          }
                        };

                        const computedDc = effective.spellDcByLevel(sp.level, sp.school);
                        const displayDc = sp.saveDc ?? computedDc.total;

                        return (
                          <div
                            key={sp.id}
                            className={`rounded-lg border bg-slate-950/70 transition ${
                              open ? 'border-purple-400/60' : 'border-slate-800'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 p-2">
                              <button
                                type="button"
                                aria-expanded={open}
                                onClick={toggleSpell}
                                className="min-w-0 flex-1 rounded text-left hover:bg-slate-800/40"
                              >
                                <div className="flex items-center gap-1.5 font-semibold text-purple-200">
                                  <span>{sp.name}</span>
                                  {sp.school && (
                                    <span className="text-[10px] font-normal text-slate-400">
                                      ({sp.school})
                                    </span>
                                  )}
                                </div>
                                {isPrepared ? (
                                  <div className="text-[10px] text-slate-400">
                                    DC {displayDc} • {sp.castingTime}
                                    {sp.saveText ? ` • ${sp.saveText}` : ''}
                                  </div>
                                ) : (
                                  <div className="text-[10px] text-slate-400">Known</div>
                                )}
                              </button>
                              {isPrepared && (
                                <button
                                  type="button"
                                  disabled={!sp.unlimited && sp.castsLeft <= 0}
                                  onClick={() => onCastSpell(actor.id, sp.name, defaultTarget?.id)}
                                  className="shrink-0 rounded bg-purple-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                                >
                                  Cast ({sp.unlimited ? '∞' : sp.castsLeft})
                                </button>
                              )}
                            </div>
                            {open && (
                              <div className="border-t border-slate-800 px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
                                {(sp.range || sp.duration || sp.spellResistance) && (
                                  <div className="mb-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                                    {sp.range && (
                                      <span>
                                        <strong className="text-slate-300">Range:</strong>{' '}
                                        {sp.range}
                                      </span>
                                    )}
                                    {sp.duration && (
                                      <span>
                                        <strong className="text-slate-300">Duration:</strong>{' '}
                                        {sp.duration}
                                      </span>
                                    )}
                                    {sp.spellResistance && (
                                      <span>
                                        <strong className="text-slate-300">SR:</strong>{' '}
                                        {sp.spellResistance}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {cached?.loading ? (
                                  <p className="text-slate-400">Loading spell entry…</p>
                                ) : cached?.text ? (
                                  <>
                                    <p className="whitespace-pre-wrap break-words">{cached.text}</p>
                                    {cached.sourceBook && (
                                      <p className="mt-1.5 text-[10px] text-slate-400">
                                        Source: {cached.sourceBook}
                                      </p>
                                    )}
                                  </>
                                ) : (
                                  <p className="text-slate-400">
                                    Full spell entry not found in the PF1e compendium.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            });
          })()}
        </div>
      )}

      {/* TAB 4: Features */}
      {subTab === 'abilities' &&
        (() => {
          const handleToggleFeature = (item: ExpandableFeatureItem, nextOpen: boolean) => {
            setExpandedEntries((prev) => ({ ...prev, [item.key]: nextOpen }));
            if (nextOpen && !item.description?.trim() && !fetchedEntryText[item.key]) {
              setFetchedEntryText((prev) => ({
                ...prev,
                [item.key]: { loading: true, text: null },
              }));
              void fetchCompendiumEntryText(item.name, item.fallbackKind).then((result) => {
                setFetchedEntryText((prev) => ({
                  ...prev,
                  [item.key]: {
                    loading: false,
                    text: result?.text ?? null,
                    sourceBook: result?.sourceBook,
                  },
                }));
              });
            }
          };

          const raceKey = actor.race.trim().toLowerCase();
          const recordedRacial = actor.racialAbilities ?? [];
          const recordedRacialNames = new Set(recordedRacial.map((a) => a.name.toLowerCase()));
          const standardRacial = (compendiumRaceTraits[raceKey] ?? []).filter(
            (t) =>
              !recordedRacialNames.has(t.name.toLowerCase()) &&
              !actor.excludedRacialAbilities?.includes(t.name.toLowerCase()),
          );
          const racialItems: ExpandableFeatureItem[] = [...recordedRacial, ...standardRacial].map(
            (a) => ({
              key: `racial:${actor.id}:${a.name}`,
              name: a.name,
              level: a.level,
              description: a.description,
              source: a.source,
              fallbackKind: 'trait',
            }),
          );

          const traitItems: ExpandableFeatureItem[] = actor.traits.map((trait) => ({
            key: `trait:${actor.id}:${trait}`,
            name: trait,
            level: actor.traitLevels?.[trait] ?? 1,
            description: actor.traitDescriptions?.[trait],
            fallbackKind: 'trait',
          }));

          const classItems: ExpandableFeatureItem[] = (actor.classAbilities ?? []).map((a) => ({
            key: `class:${actor.id}:${a.name}`,
            name: a.name,
            level: a.level,
            description: a.description,
            source: a.source,
            fallbackKind: 'trait',
          }));

          const featItems: ExpandableFeatureItem[] = actor.feats.map((feat) => ({
            key: `feat:${actor.id}:${feat}`,
            name: feat,
            level: actor.featLevels?.[feat] ?? 1,
            description: actor.featDescriptions?.[feat],
            fallbackKind: 'feat',
          }));

          const categorized = new Set([
            ...(actor.classAbilities ?? []).map((a) => a.name),
            ...racialItems.map((a) => a.name),
          ]);
          const specialItems: ExpandableFeatureItem[] = [...new Set(actor.specialAbilities)]
            .filter((name) => !categorized.has(name))
            .map((name) => ({
              key: `special:${actor.id}:${name}`,
              name,
              level: 1,
              ...actor.specialAbilityDetails?.find((detail) => detail.name === name),
              fallbackKind: 'special',
            }));

          return (
            <div className="flex flex-col gap-2">
              {(
                [
                  ['racial', 'Racial', 'purple', racialItems],
                  ['trait', 'Traits', 'sky', traitItems],
                  ['class', 'Class', 'emerald', classItems],
                  ['feat', 'Feats', 'amber', featItems],
                  ['special', 'Special Abilities', 'purple', specialItems],
                ] as const
              ).map(([section, title, accent, items]) => (
                <ExpandableFeatureList
                  key={`${actor.id}:${section}`}
                  actorId={actor.id}
                  section={section}
                  title={title}
                  accent={accent}
                  items={items}
                  onSave={props.canEditFeatures(actor) ? props.onSaveFeature : undefined}
                  expandedEntries={expandedEntries}
                  fetchedEntryText={fetchedEntryText}
                  onToggleItem={handleToggleFeature}
                />
              ))}
            </div>
          );
        })()}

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
      <SpellbookModal
        open={spellbookOpen}
        actor={actor}
        onClose={() => setSpellbookOpen(false)}
        onSave={onSaveSpellbooks}
      />
      <PrepareSpellsModal
        open={prepareOpen}
        actor={actor}
        onClose={() => setPrepareOpen(false)}
        onSave={onSaveSpellsPrepared}
      />
    </div>
  );
}
