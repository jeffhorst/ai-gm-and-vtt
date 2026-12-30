import type { LightKind } from '@aigm/domain';

export const RULESET_ID = 'pf1e' as const;

export type Pf1eBonusType =
  | 'class'
  | 'untyped'
  | 'dodge'
  | 'circumstance'
  | 'penalty'
  | 'enhancement'
  | 'morale'
  | 'deflection'
  | 'armor'
  | 'shield'
  | 'natural-armor'
  | 'resistance'
  | 'luck'
  | 'insight'
  | 'sacred'
  | 'profane'
  | 'competence'
  | 'alchemical'
  | 'size'
  | 'trait'
  | 'bab'
  | 'ability';

export interface TypedModifierInput {
  readonly label: string;
  readonly value: number;
  readonly bonusType: Pf1eBonusType;
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly active?: boolean;
  readonly targetMatches?: boolean;
  readonly expired?: boolean;
}

export interface ModifierTerm {
  readonly label: string;
  readonly value: number;
  readonly bonusType: Pf1eBonusType;
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly applied: boolean;
  readonly reason?: string;
}

export interface Pf1eLightPreset {
  readonly name: string;
  readonly kind: LightKind;
  readonly spellLevel: number;
  readonly innerRadiusFt: number;
  readonly outerRadiusFt: number;
  readonly color: string;
}

/**
 * Canonical PF1e lighting presets carried forward from jeffhorst/vtt.
 */
export const PF1E_LIGHT_PRESETS: readonly Pf1eLightPreset[] = [
  {
    name: 'Candle',
    kind: 'mundane',
    spellLevel: 0,
    innerRadiusFt: 0,
    outerRadiusFt: 5,
    color: '#fb923c',
  },
  {
    name: 'Torch',
    kind: 'mundane',
    spellLevel: 0,
    innerRadiusFt: 20,
    outerRadiusFt: 40,
    color: '#ffb347',
  },
  {
    name: 'Lantern (Hooded)',
    kind: 'mundane',
    spellLevel: 0,
    innerRadiusFt: 30,
    outerRadiusFt: 60,
    color: '#ffd166',
  },
  {
    name: 'Sunrod',
    kind: 'mundane',
    spellLevel: 0,
    innerRadiusFt: 30,
    outerRadiusFt: 60,
    color: '#fef08a',
  },
  {
    name: 'Light',
    kind: 'light-spell',
    spellLevel: 0,
    innerRadiusFt: 20,
    outerRadiusFt: 40,
    color: '#bae6fd',
  },
  {
    name: 'Continual Flame',
    kind: 'light-spell',
    spellLevel: 2,
    innerRadiusFt: 20,
    outerRadiusFt: 40,
    color: '#93c5fd',
  },
  {
    name: 'Daylight',
    kind: 'light-spell',
    spellLevel: 3,
    innerRadiusFt: 60,
    outerRadiusFt: 120,
    color: '#fef9c3',
  },
  {
    name: 'Darkness',
    kind: 'darkness-spell',
    spellLevel: 2,
    innerRadiusFt: 20,
    outerRadiusFt: 20,
    color: '#312e81',
  },
];

/**
 * Exact shape of rows inside the read-only pf1e.sqlite sidecar database.
 */
export interface Pf1eCompendiumRuleRow {
  readonly id: number;
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly subcategory: string;
  readonly summary: string;
  readonly contentHtml: string;
  readonly structuredJson: string;
  readonly sourceBook: string;
  readonly publisher: string;
  readonly spellLevel?: number;
}

export interface Pf1eCodexNodeRow {
  readonly id: number;
  readonly parentPath: string;
  readonly nodePath: string;
  readonly label: string;
  readonly isFolder: boolean;
  readonly ruleId: number | null;
  readonly childCount: number;
}

export interface CompendiumSearchFilters {
  readonly category?: string;
  readonly subcategory?: string;
  readonly sourceBook?: string;
  readonly spellClass?: string;
  readonly spellLevel?: number;
  readonly crMin?: number;
  readonly crMax?: number;
  readonly limit?: number;
}

/**
 * Read-only compendium lookup contract implemented by apps/server against data/pf1e.sqlite,
 * keeping SQLite drivers cleanly out of packages/rules-pf1e.
 */
export interface Pf1eCompendiumPort {
  getBySlug(slug: string): Pf1eCompendiumRuleRow | null;
  searchFts(query: string, filters?: CompendiumSearchFilters): readonly Pf1eCompendiumRuleRow[];
  getCodexChildren(parentPath: string): readonly Pf1eCodexNodeRow[];
}
