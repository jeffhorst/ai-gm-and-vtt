import type {
  AttackModifier,
  CampaignState,
  DomainEvent,
  ModulePackage,
  PendingRollRequest,
} from '@aigm/domain';
import type { ParsedBestiaryBlueprint, ParsedPf1eSpell, Pf1eCodexNodeRow } from '@aigm/rules-pf1e';

export interface HealthResponse {
  ok: boolean;
  phase: number;
  ruleset: string;
  renderer: string;
  playMode: string;
  diceModes: string[];
  campaignDb: {
    ready: boolean;
    schemaVersion: string;
  };
  pf1eDb: {
    mounted: boolean;
    rulesCount: number;
    codexNodesCount: number;
  };
  aiToolsCatalogCount: number;
}

export interface CompendiumSearchItem {
  slug: string;
  title: string;
  category: string;
  subcategory: string;
  sourceBook: string;
  summary: string;
  spellLevel?: number;
  school?: string;
}

export interface RuleExcerptResponse {
  rule: {
    slug: string;
    title: string;
    category: string;
    sourceBook: string;
    cleanHtml: string;
    cleanText: string;
  };
}

export interface PerspectiveOptions {
  viewAs: 'gm' | 'player';
  actorId?: string | null;
}

function makeOpId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const deadline = AbortSignal.timeout(url.endsWith('/ai/run-turn') ? 130000 : 30000);
  const res = await fetch(url, {
    ...init,
    signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(
      typeof errBody.error === 'string' ? errBody.error : `Request failed (HTTP ${res.status})`,
    );
  }
  return (await res.json()) as T;
}

export const vttApi = {
  getModule(campaignId: string, id: string): Promise<ModulePackage> {
    return apiJson(
      `/api/campaigns/${encodeURIComponent(campaignId)}/modules/${encodeURIComponent(id)}`,
    );
  },

  signIn(username: string, password: string) {
    return apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },
  signOut() {
    return fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(30000) }).then(
      (res) => {
        if (!res.ok) throw new Error('Logout failed.');
      },
    );
  },
  me() {
    return apiJson<{ user: { id: string; isAdmin: boolean } }>('/api/auth/me');
  },
  getHealth(): Promise<HealthResponse> {
    return apiJson('/api/health');
  },

  listCampaigns(): Promise<{
    campaigns: Array<{ id: string; name: string; revision: number; updatedAt: string }>;
  }> {
    return apiJson('/api/campaigns');
  },

  seedDemo(): Promise<{
    campaignId: string;
    sceneId: string;
    dexterActorId: string;
    state: CampaignState;
  }> {
    return apiJson('/api/campaigns/seed-demo', { method: 'POST', body: '{}' });
  },

  getCampaignState(
    campaignId: string,
    perspective: PerspectiveOptions = { viewAs: 'gm' },
  ): Promise<{
    state: CampaignState;
    stream: { generation: string; seq: number };
    perspective: { role: 'gm' | 'player'; actorIds: string[] };
  }> {
    const params = new URLSearchParams();
    params.set('viewAs', perspective.viewAs);
    if (perspective.actorId) params.set('actorId', perspective.actorId);
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/state?${params.toString()}`);
  },

  dispatchCommand(
    campaignId: string,
    type: string,
    payload: Record<string, unknown>,
    opPrefix = 'ui',
  ): Promise<{
    revision: number;
    event: DomainEvent | null;
    state: CampaignState;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        opId: makeOpId(opPrefix),
        type,
        payload,
      }),
    });
  },

  undo(campaignId: string): Promise<{ event: DomainEvent; state: CampaignState }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/undo`, {
      method: 'POST',
      body: '{}',
    });
  },

  redo(campaignId: string): Promise<{ event: DomainEvent; state: CampaignState }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/redo`, {
      method: 'POST',
      body: '{}',
    });
  },

  importPor(
    campaignId: string,
    body: {
      opId?: string;
      porBase64: string;
      avatarBase64?: string;
      avatarMimeType?: string;
      avatarFilename?: string;
      backgroundText?: string;
    },
  ): Promise<{ primaryActorId: string; minionIds: string[]; state: CampaignState }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/import/por`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  uploadMap(
    campaignId: string,
    body: {
      name: string;
      mimeType: string;
      dataBase64: string;
      widthPx?: number;
      heightPx?: number;
    },
  ): Promise<{ assetId: string; sizeBytes: number }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/maps`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  spawnMonster(
    campaignId: string,
    body: {
      opId?: string;
      compendiumSlug: string;
      sceneId: string;
      x: number;
      y: number;
      label?: string;
      visibility?: 'gm_only' | 'party';
    },
  ): Promise<{ actorId: string; tokenId: string; state: CampaignState }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/spawn-monster`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: body.opId ?? makeOpId('spawn') }),
    });
  },

  rollSkillCheck(
    campaignId: string,
    body: { actorId: string; skillName: string; dc?: number | null },
  ): Promise<{
    result: { label: string; roll: { total: number }; success: boolean | null };
    event: DomainEvent;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/rules/skill-check`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: makeOpId('skill') }),
    });
  },

  resolveAttack(
    campaignId: string,
    body: {
      attackerId: string;
      targetId: string;
      attackName: string;
      acKind?: 'normal' | 'touch' | 'flatFooted';
      activeModifiers?: readonly AttackModifier[];
    },
  ): Promise<{
    result: { hit: boolean; finalDamage: number; attackRoll: { total: number } };
    event: DomainEvent;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/rules/attack`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: makeOpId('atk') }),
    });
  },

  castSpell(
    campaignId: string,
    body: { casterId: string; spellName: string; targetId?: string },
  ): Promise<{
    result: { saveDc: number; notes: string; castSucceeded: boolean };
    event: DomainEvent;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/rules/cast-spell`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: makeOpId('spell') }),
    });
  },

  useGraveTouch(
    campaignId: string,
    body: { casterId: string; targetId: string },
  ): Promise<{
    result: { appliedCondition: string | null; remainingUses: number };
    event: DomainEvent;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/rules/grave-touch`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: makeOpId('grave') }),
    });
  },

  submitPhysicalRoll(
    campaignId: string,
    body: { request: PendingRollRequest; reportedFaces: number[] },
  ): Promise<{ roll: { total: number }; success: boolean | null; event: DomainEvent }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/rules/physical-roll`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: makeOpId('phys') }),
    });
  },

  searchCompendium(
    q: string,
    category?: string,
    limit = 20,
    spellClass?: string,
    spellLevel?: number,
  ): Promise<{ mounted: boolean; count: number; results: CompendiumSearchItem[] }> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (category) params.set('category', category);
    if (spellClass) params.set('spellClass', spellClass);
    if (spellLevel !== undefined) params.set('spellLevel', String(spellLevel));
    return apiJson(`/api/compendium/search?${params.toString()}`);
  },

  getCodexChildren(parentPath = ''): Promise<{ mounted: boolean; nodes: Pf1eCodexNodeRow[] }> {
    const params = new URLSearchParams({ parentPath });
    return apiJson(`/api/compendium/codex?${params.toString()}`);
  },

  getRule(slug: string): Promise<RuleExcerptResponse> {
    return apiJson(`/api/compendium/rule/${slug}`);
  },

  getMonsterBlueprint(slug: string): Promise<{ blueprint: ParsedBestiaryBlueprint }> {
    return apiJson(`/api/compendium/monsters/${slug}`);
  },

  getSpellDetails(slug: string): Promise<{ spell: ParsedPf1eSpell }> {
    return apiJson(`/api/compendium/spells/${slug}`);
  },

  getAiTraces(
    campaignId: string,
    limit = 40,
  ): Promise<{
    traces: Array<{
      id: string;
      toolName: string;
      category: string;
      mutatesState: boolean;
      ok: boolean;
      summary: string;
      ruleCitations: string[];
      warnings: string[];
      createdAt: string;
    }>;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/ai/traces?limit=${limit}`);
  },

  getAiApprovals(campaignId: string): Promise<{
    approvals: Array<{
      id: string;
      toolName: string;
      args: Record<string, unknown>;
      reason: string;
      status: 'pending' | 'approved' | 'rejected';
      createdAt: string;
    }>;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/ai/approvals`);
  },

  resolveAiApproval(
    campaignId: string,
    approvalId: string,
    decision: 'approve' | 'reject',
  ): Promise<{
    approval: { id: string; status: string; executionOk?: boolean; executionSummary?: string };
  }> {
    return apiJson(
      `/api/campaigns/${encodeURIComponent(campaignId)}/ai/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      },
    );
  },

  getAiInbox(campaignId: string): Promise<{
    actions: Array<{
      id: string;
      kind: string;
      actorName: string;
      summary: string;
      createdAt: string;
    }>;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/ai/inbox`);
  },

  runAiTurn(
    campaignId: string,
    body: {
      playerInput: string;
      provider: 'mock' | 'gemini' | 'openai';
      apiKey?: string;
      role: string;
      autonomyMode: 'autonomous' | 'confirm_mechanics' | 'co_gm_copilot';
    },
  ): Promise<{
    turn: {
      provider: string;
      role: string;
      autonomyMode: string;
      stepsExecuted: number;
      finalNarration: string;
      pendingApprovalIds: string[];
      executedTools: Array<{ toolName: string; ok: boolean; summary: string }>;
    };
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/ai/run-turn`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  searchCampaignMemory(
    campaignId: string,
    q: string,
    perspective: PerspectiveOptions = { viewAs: 'gm' },
  ): Promise<{
    count: number;
    hits: Array<{
      entityType: string;
      entityId: string;
      title: string;
      snippet: string;
      visibility: string;
      updatedAt: string;
    }>;
  }> {
    const params = new URLSearchParams({ q, viewAs: perspective.viewAs });
    if (perspective.actorId) params.set('actorId', perspective.actorId);
    return apiJson(
      `/api/campaigns/${encodeURIComponent(campaignId)}/memory/search?${params.toString()}`,
    );
  },

  compactChapter(
    campaignId: string,
    body: { title?: string; customSummary?: string } = {},
  ): Promise<{
    chapter: { id: string; title: string; fromSeq: number; toSeq: number; summary: string };
    eventsCompacted: number;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/memory/compact`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  travelToHex(
    campaignId: string,
    body: { opId?: string; targetHexId: string; forage?: boolean; markSurveyed?: boolean },
  ): Promise<{
    travel: { summary: string; travelHours: number; weather: string; encounterTriggered: boolean };
    event: DomainEvent;
    state: CampaignState;
  }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/overland/travel`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: body.opId ?? makeOpId('travel') }),
    });
  },

  restParty(
    campaignId: string,
    body: {
      opId?: string;
      hours?: number;
      restoreSpells?: boolean;
      restoreResources?: boolean;
      note?: string;
    } = {},
  ): Promise<{ event: DomainEvent; state: CampaignState }> {
    return apiJson(`/api/campaigns/${encodeURIComponent(campaignId)}/overland/rest`, {
      method: 'POST',
      body: JSON.stringify({ ...body, opId: body.opId ?? makeOpId('rest') }),
    });
  },

  getTtsStatus(): Promise<{
    geminiAvailable: boolean;
    openaiAvailable: boolean;
    geminiModel: string;
    profiles: Array<{ id: string; geminiVoice: string; openaiVoice: string }>;
  }> {
    return apiJson('/api/tts/status');
  },

  getParsedSpell(slug: string): Promise<{ spell: ParsedPf1eSpell }> {
    return apiJson(`/api/compendium/spells/${slug.split('/').map(encodeURIComponent).join('/')}`);
  },

  getRaceTraits(race: string): Promise<{
    race: string;
    slug: string;
    sourceBook: string;
    traits: Array<{ name: string; description: string; level: number; source: string }>;
  }> {
    return apiJson(`/api/compendium/races/${encodeURIComponent(race)}`);
  },
};
