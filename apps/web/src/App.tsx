import { TABLE_EVENTS, controlsActor } from '@aigm/domain';
import type {
  AtlasHexSite,
  CampaignState,
  DomainEvent,
  InventoryItem,
  LightSource,
  MapPin,
  NpcAttitude,
  NpcDossier,
  PendingRollRequest,
  Quest,
  QuestStatus,
  Token,
  UiAttentionDomain,
  WallSegment,
} from '@aigm/domain';
import { type AoeShape, PF1E_LIGHT_PRESETS } from '@aigm/rules-pf1e';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiGmPanel } from './components/AiGmPanel.js';
import { AtlasHexView } from './components/AtlasHexView.js';
import { CharacterSheetPanel } from './components/CharacterSheetPanel.js';
import { ChatVoicePanel } from './components/ChatVoicePanel.js';
import { ChroniclePanel } from './components/ChroniclePanel.js';
import { CombatTrackerPanel } from './components/CombatTrackerPanel.js';
import { CompendiumPanel } from './components/CompendiumPanel.js';
import { MapUploadModal, PhysicalRollModal, PorImportModal } from './components/ImportModals.js';
import { ModuleStudio } from './components/ModuleStudio.js';
import { MoveToken } from './components/MoveToken.js';
import { NpcDirectoryPanel } from './components/NpcDirectoryPanel.js';
import { PartyGearPanel } from './components/PartyGearPanel.js';
import { QuestsPanel } from './components/QuestsPanel.js';
import { type HealthResponse, vttApi } from './lib/api.js';
import { type LiveSignal, useCampaignStream } from './lib/use-campaign-stream.js';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings, VoiceTtsController } from './lib/voice.js';
import { BattlemapCanvas, type VttToolMode } from './vtt/BattlemapCanvas.js';

type LeftTab = 'character' | 'party_gear' | 'quests' | 'npcs' | 'chronicle' | 'compendium';
type RightTab = 'chat' | 'combat' | 'ai';
type CenterView = 'map' | 'atlas';

interface UpdateToast {
  readonly id: string;
  readonly summary: string;
  readonly domains: readonly UiAttentionDomain[];
  readonly entityId?: string;
  readonly severity: 'info' | 'highlight' | 'urgent';
  readonly createdAt: number;
}

const TOOL_ITEMS: ReadonlyArray<{ id: VttToolMode; label: string; gmOnly?: boolean }> = [
  { id: 'select', label: 'Select' },
  { id: 'pan', label: 'Pan' },
  { id: 'ruler', label: 'Ruler' },
  { id: 'aoe', label: 'AoE' },
  { id: 'ping', label: 'Ping' },
  { id: 'paint', label: 'Paint' },
  { id: 'wall', label: 'Wall', gmOnly: true },
  { id: 'door', label: 'Door', gmOnly: true },
  { id: 'secret-door', label: 'Secret Door', gmOnly: true },
  { id: 'light', label: 'PF1e Light', gmOnly: true },
];

export function App() {
  const [signIn, setSignIn] = useState(false);
  const [userId, setUserId] = useState('');
  const [assignedIds, setAssignedIds] = useState<string[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [state, setState] = useState<CampaignState | null>(null);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  // Navigation & Perspective
  const [pane, setPane] = useState<'Party' | 'Board' | 'Table'>('Board');
  const [centerView, changeCenter] = useState<CenterView>('map');
  const [leftTab, changeLeft] = useState<LeftTab>('character');
  const [rightTab, changeRight] = useState<RightTab>('chat');
  const setCenterView = useCallback((view: CenterView) => {
    changeCenter(view);
    setPane('Board');
  }, []);
  function setLeftTab(tab: LeftTab) {
    changeLeft(tab);
    setPane('Party');
  }
  function setRightTab(tab: RightTab) {
    changeRight(tab);
    setPane('Table');
  }
  const [perspective, setPerspective] = useState<'gm' | 'player'>('gm');
  const [losPeek, setLosPeek] = useState(false);
  const [diceMode, setDiceMode] = useState<'digital' | 'physical'>('digital');

  // Map Tools
  const [tool, setTool] = useState<VttToolMode>('select');
  const [selectedLightPreset, setSelectedLightPreset] = useState<string>(
    PF1E_LIGHT_PRESETS[0]?.name ?? 'Torch',
  );
  const [aoeShape, setAoeShape] = useState<AoeShape>('burst');
  const [aoeRadiusFt, setAoeRadiusFt] = useState<number>(20);
  const [focusTarget, setFocusTarget] = useState<{ x: number; y: number; seq: number } | null>(
    null,
  );

  // Active Selections & Highlights
  const [selectedActorId, setSelectedActorId] = useState<string | null>(null);
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);
  const [selectedHexId, setSelectedHexId] = useState<string | null>(null);
  const [highlightedQuestId, setHighlightedQuestId] = useState<string | null>(null);
  const [highlightedNpcId, setHighlightedNpcId] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [chatDraft, setChatDraft] = useState('');

  // "What Changed" Update Visibility Engine
  const [recentEvents, setRecentEvents] = useState<DomainEvent[]>([]);
  const [unreadCounts, setUnreadCounts] = useState<Record<UiAttentionDomain, number>>({
    map: 0,
    atlas: 0,
    quests: 0,
    npcs: 0,
    character: 0,
    party_gear: 0,
    chronicle: 0,
    combat: 0,
  });
  const [updatedEntityIds, setUpdatedEntityIds] = useState<Set<string>>(() => new Set());
  const [toasts, setToasts] = useState<UpdateToast[]>([]);

  // Modals
  const [porModalOpen, setPorModalOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [isGm, setIsGm] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [pendingPhysicalRoll, setPendingPhysicalRoll] = useState<PendingRollRequest | null>(null);
  const [rollReceipt, setRollReceipt] = useState<string | null>(null);

  // Voice I/O Controller
  const ttsRef = useRef<VoiceTtsController | null>(null);
  if (!ttsRef.current) ttsRef.current = new VoiceTtsController();
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS);

  const primaryPcActor = useMemo(() => {
    if (!state) return null;
    const all = Object.values(state.actors);
    return (
      all.find((a) => assignedIds.includes(a.id)) ??
      all.find((a) => a.kind === 'pc') ??
      all[0] ??
      null
    );
  }, [state, assignedIds]);

  const perspectiveRef = useRef({ perspective, actorId: primaryPcActor?.id ?? null });
  perspectiveRef.current = { perspective, actorId: primaryPcActor?.id ?? null };

  const voiceSettingsRef = useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;

  const stream = useRef({ seq: 0, generation: '' });
  const latest = useRef(0);
  const activeId = useRef<string | null>(null);
  const refreshState = useCallback(
    async (cid: string, nextPerspective?: 'gm' | 'player', explicitActorId?: string | null) => {
      if (activeId.current !== cid) return;
      const version = ++latest.current;
      const p = nextPerspective ?? perspectiveRef.current.perspective;
      const aid = explicitActorId !== undefined ? explicitActorId : perspectiveRef.current.actorId;
      const res = await vttApi.getCampaignState(cid, {
        viewAs: p,
        actorId: p === 'player' ? aid : null,
      });
      if (version !== latest.current || activeId.current !== cid) return;
      stream.current = res.stream;
      setState(res.state);
      return res.state;
    },
    [],
  );

  // Record incoming DomainEvents into unread tab badges, UPDATED pills, and click-to-jump toasts
  const seenEvents = useRef(new Set<string>());
  const handleDomainEvent = useCallback((event: DomainEvent, catchUp = false) => {
    if (event.campaignId !== activeId.current) return;
    // HTTP receipts and the websocket can deliver the same event in either order.
    const seen = seenEvents.current;
    if (seen.has(event.eventId)) return;
    seen.add(event.eventId);
    if (seen.size > 256) seen.delete(seen.values().next().value ?? '');
    setRecentEvents((prev) => {
      if (prev.some((e) => e.eventId === event.eventId)) return prev;
      return [...prev.slice(-49), event];
    });

    const attn = event.uiAttention;
    if (attn) {
      setUnreadCounts((prev) => {
        const next = { ...prev };
        for (const d of attn.domains) {
          next[d] = (next[d] ?? 0) + 1;
        }
        return next;
      });
      if (attn.entityId) {
        const eid = attn.entityId;
        setUpdatedEntityIds((prev) => {
          const next = new Set(prev);
          next.add(eid);
          return next;
        });
      }
      setToasts((prev) => [
        ...prev.slice(-3),
        {
          id: event.eventId,
          summary: attn.summary,
          domains: attn.domains,
          entityId: attn.entityId,
          severity: attn.severity,
          createdAt: Date.now(),
        },
      ]);
    }

    if (
      !catchUp &&
      event.origin !== 'ai' &&
      event.type === TABLE_EVENTS.chat &&
      voiceSettingsRef.current.autoSpeakNarration
    ) {
      const payload = event.payload as {
        senderName?: string;
        body?: string;
        channelId?: string;
      };
      if (payload.body) {
        ttsRef.current?.enqueue({
          speaker: payload.senderName ?? 'GM',
          text: payload.body,
          profileId: payload.channelId?.includes('signet') ? 'valerius-whisper' : 'gm-narrator',
        });
      }
    }
  }, []);

  const leftScrollRef = useRef<HTMLDivElement | null>(null);

  // Scroll left panel to top whenever switching left dock tabs
  useEffect(() => {
    if (leftTab) {
      leftScrollRef.current?.scrollTo({ top: 0 });
    }
  }, [leftTab]);

  // Initial bootstrap: load health + existing campaign or auto-seed Roadside Ambush demo
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const h = await vttApi.getHealth();
        if (cancelled) return;
        setHealth(h);
        const account = await vttApi.me().catch(() => null);
        if (cancelled) return;
        if (!account) {
          setSignIn(true);
          return;
        }
        const list = await vttApi.listCampaigns();
        if (cancelled) return;
        const requested = new URLSearchParams(window.location.search).get('campaign');
        let cid = requested ?? list.campaigns[0]?.id ?? null;
        if (requested && !list.campaigns.some((campaign) => campaign.id === requested))
          throw new Error('The requested campaign is unavailable to this account.');
        if (!cid) {
          if (!account.user.isAdmin)
            throw new Error(
              `No assigned campaign. Ask the GM to add your user ID ${account.user.id} and reload.`,
            );
          cid = (await vttApi.seedDemo()).campaignId;
        }
        // Start solo Nightshade in character, including on a fresh reload.
        const res = await vttApi.getCampaignState(
          cid,
          cid === 'nightshade-ashes'
            ? { viewAs: 'player', actorId: 'actor-dexter-nightshade' }
            : { viewAs: 'gm' },
        );
        if (cancelled) return;
        const loadedState = res.state;
        setUserId(account.user.id);
        setAssignedIds(res.perspective.actorIds);
        setIsGm(res.perspective.role === 'gm');
        setPerspective(res.perspective.role);
        activeId.current = cid;
        stream.current = res.stream;
        setCampaignId(cid);
        setState(loadedState);
        const pc =
          Object.values(loadedState.actors).find((a) => res.perspective.actorIds.includes(a.id)) ??
          Object.values(loadedState.actors).find((a) => a.kind === 'pc');
        if (pc) setSelectedActorId(pc.id);
        const firstChan = Object.values(loadedState.channels)[0];
        if (firstChan) setActiveChannelId(firstChan.id);
      } catch (err) {
        if (!cancelled) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to connect to VTT server');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Reconnect from a consistent snapshot. The history revision can decrease
  // after undo, so the socket cursor must always come from the server.
  const previewActor = perspective === 'player' ? primaryPcActor?.id : null;
  const onSignal = useCallback(
    (sig: LiveSignal) => {
      if (
        (sig.kind === 'camera_focus' || sig.kind === 'square_ping') &&
        typeof sig.x === 'number' &&
        typeof sig.y === 'number'
      ) {
        setCenterView('map');
        setFocusTarget({ x: sig.x, y: sig.y, seq: Date.now() });
      } else if (sig.kind === 'tts_speak' && sig.text) {
        ttsRef.current?.enqueue({
          speaker: sig.speaker ?? 'GM Narrator',
          text: sig.text,
          profileId: sig.profileId ?? 'gm-narrator',
        });
      } else if (sig.kind === 'roll_request' && sig.request) {
        setPendingPhysicalRoll(sig.request);
      }
    },
    [setCenterView],
  );
  useCampaignStream({
    campaignId,
    stream,
    previewActor,
    perspective,
    refreshState,
    handleDomainEvent,
    onSignal,
    setWsConnected,
    setErrorBanner,
  });

  // Auto-expire toasts after 9 seconds
  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setToasts((prev) => prev.filter((t) => now - t.createdAt < 9000));
    }, 1500);
    return () => window.clearInterval(timer);
  }, [toasts.length]);

  const dispatchCmd = useCallback(
    async (type: string, payload: Record<string, unknown>, opPrefix = 'ui') => {
      if (!campaignId) return false;
      setErrorBanner(null);
      try {
        const res = await vttApi.dispatchCommand(campaignId, type, payload, opPrefix);
        if (res.event && !(isGm && perspectiveRef.current.perspective === 'player'))
          handleDomainEvent(res.event);
        await refreshState(campaignId);
        return true;
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Command failed');
        return false;
      }
    },
    [campaignId, handleDomainEvent, refreshState, isGm],
  );

  const togglePerspective = async (next: 'gm' | 'player') => {
    if (!isGm) return;
    setPerspective(next);
    if (next === 'player') {
      setRightTab('chat');
      setChatDraft('');
      setStudioOpen(false);
    }
    ttsRef.current?.stopAll();
    setRecentEvents([]);
    setToasts([]);
    setPendingPhysicalRoll(null);
    setRollReceipt(null);
    if (next === 'player' && ['wall', 'door', 'secret-door', 'light'].includes(tool)) {
      setTool('select');
    }
    if (campaignId) {
      try {
        await refreshState(campaignId, next, primaryPcActor?.id ?? null);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to switch perspective');
      }
    }
  };

  const clearDomainUnread = (domain: UiAttentionDomain) => {
    setUnreadCounts((prev) => (prev[domain] === 0 ? prev : { ...prev, [domain]: 0 }));
  };

  const acknowledgeEntity = (entityId: string) => {
    setUpdatedEntityIds((prev) => {
      if (!prev.has(entityId)) return prev;
      const next = new Set(prev);
      next.delete(entityId);
      return next;
    });
  };

  // Click-to-jump handler for Update Toasts
  const handleJumpToast = (toast: UpdateToast) => {
    const primaryDomain = toast.domains[0];
    if (primaryDomain === 'quests') {
      setLeftTab('quests');
      clearDomainUnread('quests');
      if (toast.entityId) setHighlightedQuestId(toast.entityId);
    } else if (primaryDomain === 'npcs') {
      setLeftTab('npcs');
      clearDomainUnread('npcs');
      if (toast.entityId) setHighlightedNpcId(toast.entityId);
    } else if (primaryDomain === 'party_gear') {
      setLeftTab('party_gear');
      clearDomainUnread('party_gear');
    } else if (primaryDomain === 'character') {
      setLeftTab('character');
      clearDomainUnread('character');
      if (toast.entityId && state?.actors[toast.entityId]) setSelectedActorId(toast.entityId);
    } else if (primaryDomain === 'atlas') {
      setCenterView('atlas');
      clearDomainUnread('atlas');
      if (toast.entityId) setSelectedHexId(toast.entityId);
    } else if (primaryDomain === 'combat') {
      setRightTab('combat');
      clearDomainUnread('combat');
    } else if (primaryDomain === 'chronicle') {
      setRightTab('chat');
      clearDomainUnread('chronicle');
    } else if (primaryDomain === 'map') {
      setCenterView('map');
      clearDomainUnread('map');
    }
    if (toast.entityId) acknowledgeEntity(toast.entityId);
    setToasts((prev) => prev.filter((t) => t.id !== toast.id));
  };

  // Derived view models from authoritative state
  const activeScene = useMemo(() => {
    if (!state) return null;
    if (state.campaign.activeSceneId && state.scenes[state.campaign.activeSceneId]) {
      return state.scenes[state.campaign.activeSceneId] ?? null;
    }
    return Object.values(state.scenes)[0] ?? null;
  }, [state]);

  const sceneTokens = useMemo(() => {
    if (!state || !activeScene) return [];
    return Object.values(state.tokens).filter((t) => t.sceneId === activeScene.id);
  }, [state, activeScene]);

  const activeCombat = useMemo(() => {
    if (!state) return null;
    return Object.values(state.combats).find((c) => c.active) ?? null;
  }, [state]);

  const actorsList = useMemo(() => (state ? Object.values(state.actors) : []), [state]);
  const containersList = useMemo(() => (state ? Object.values(state.containers) : []), [state]);
  const itemsList = useMemo(() => (state ? Object.values(state.items) : []), [state]);
  const lootDropsList = useMemo(() => (state ? Object.values(state.lootDrops) : []), [state]);
  const questsList = useMemo(() => (state ? Object.values(state.quests) : []), [state]);
  const npcsList = useMemo(() => (state ? Object.values(state.npcs) : []), [state]);
  const hexesList = useMemo(() => (state ? Object.values(state.atlasHexes) : []), [state]);
  const channelsList = useMemo(() => (state ? Object.values(state.channels) : []), [state]);

  const relicChannel = useMemo(
    () => channelsList.find((c) => c.kind === 'relic') ?? null,
    [channelsList],
  );

  const effectiveChannelId = channelsList.some((c) => c.id === activeChannelId)
    ? activeChannelId
    : (channelsList[0]?.id ?? '');

  // Selected target actor for attacks/spells (if a non-PC token is selected)
  const selectedToken = sceneTokens.find((t) => t.id === selectedTokenId) ?? null;
  const targetActorId =
    selectedToken && state?.actors[selectedToken.actorId]?.kind !== 'pc'
      ? selectedToken.actorId
      : null;

  // Map interaction callbacks
  const handleMoveToken = (tokenId: string, x: number, y: number) => {
    return dispatchCmd('token.move', { tokenId, x, y }, 'move');
  };

  const handleToggleDoor = (wall: WallSegment) => {
    if (!activeScene) return;
    if (wall.secret && !wall.revealed && perspective === 'gm') {
      void dispatchCmd(
        'scene.toggle_door',
        { sceneId: activeScene.id, wallId: wall.id, revealed: true, open: true },
        'door',
      );
    } else {
      void dispatchCmd('scene.toggle_door', { sceneId: activeScene.id, wallId: wall.id }, 'door');
    }
  };

  const handleAddWall = (wall: WallSegment) => {
    if (!activeScene) return;
    void dispatchCmd('scene.upsert_wall', { sceneId: activeScene.id, wall }, 'wall');
  };

  const handleAddLight = (light: LightSource) => {
    if (!activeScene) return;
    void dispatchCmd('scene.upsert_light', { sceneId: activeScene.id, light }, 'light');
  };

  const handleAddPaintLine = (x1: number, y1: number, x2: number, y2: number) => {
    if (!activeScene) return;
    void dispatchCmd(
      'scene.add_paint',
      {
        sceneId: activeScene.id,
        annotation: {
          id: `paint-${Date.now()}`,
          kind: 'line',
          color: '#f59e0b',
          strokeWidth: 4,
          points: [x1, y1, x2, y2],
          visibility: 'party',
        },
      },
      'paint',
    );
  };

  const handleClickPin = (pin: MapPin) => {
    if (pin.linkedQuestId) {
      setLeftTab('quests');
      setHighlightedQuestId(pin.linkedQuestId);
    }
  };

  // Combat start (auto-rolls 1d20 + initiativeMod for every visible scene token)
  const handleStartCombat = () => {
    if (!activeScene || !state || sceneTokens.length === 0) return;
    const combatants = sceneTokens.map((tok) => {
      const actor = state.actors[tok.actorId];
      const mod = actor?.initiativeMod ?? 0;
      const roll = Math.floor(Math.random() * 20) + 1 + mod;
      return {
        id: `cmb-${tok.id}`,
        actorId: tok.actorId,
        tokenId: tok.id,
        name: tok.label,
        initiative: roll,
        tieBreaker: mod,
        visibility: tok.visibility,
      };
    });
    void dispatchCmd(
      'combat.start',
      {
        combatId: `combat-${Date.now()}`,
        sceneId: activeScene.id,
        combatants,
      },
      'combat',
    );
  };

  // Rules & Roll actions
  const handleRollSkill = async (actorId: string, skillName: string, dc?: number) => {
    if (!campaignId) return;
    try {
      const res = await vttApi.rollSkillCheck(campaignId, { actorId, skillName, dc });
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Skill roll failed');
    }
  };

  const handleResolveAttack = async (attackerId: string, targetId: string, attackName: string) => {
    if (!campaignId) return;
    try {
      const res = await vttApi.resolveAttack(campaignId, { attackerId, targetId, attackName });
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Attack resolution failed');
    }
  };

  const handleCastSpell = async (casterId: string, spellName: string, targetId?: string) => {
    if (!campaignId) return;
    try {
      const res = await vttApi.castSpell(campaignId, { casterId, spellName, targetId });
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Spell cast failed');
    }
  };

  const handleUseGraveTouch = async (casterId: string, targetId: string) => {
    if (!campaignId) return;
    try {
      const res = await vttApi.useGraveTouch(campaignId, { casterId, targetId });
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Grave Touch failed');
    }
  };

  const handleIdentifyLootItem = async (actorId: string, item: InventoryItem) => {
    await handleRollSkill(actorId, 'Spellcraft', 16);
    if (!state) return;
    const drop = lootDropsList.find((d) => d.items.some((i) => i.id === item.id));
    if (drop) {
      const updatedDrop = {
        ...drop,
        items: drop.items.map((i) => (i.id === item.id ? { ...i, identified: true } : i)),
      };
      await dispatchCmd('loot.create_drop', { drop: updatedDrop }, 'identify');
    }
  };

  const handleSpawnMonster = async (slug: string, label: string) => {
    if (!campaignId || !activeScene) return;
    try {
      const x = activeScene.grid.cellSizePx * 9 + activeScene.grid.cellSizePx / 2;
      const y = activeScene.grid.cellSizePx * 6 + activeScene.grid.cellSizePx / 2;
      await vttApi.spawnMonster(campaignId, {
        compendiumSlug: slug,
        sceneId: activeScene.id,
        x,
        y,
        label,
      });
      await refreshState(campaignId);
      setCenterView('map');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Spawn failed');
    }
  };

  const handleSendMessage = (channelId: string, body: string) => {
    const senderName =
      perspective === 'player' && primaryPcActor ? primaryPcActor.name : 'Game Master';
    void dispatchCmd(
      'message.post',
      {
        messageId: `msg-${Date.now()}`,
        channelId,
        senderName,
        senderActorId: perspective === 'player' ? (primaryPcActor?.id ?? null) : null,
        body,
      },
      'chat',
    );
  };

  const handleUndo = async () => {
    if (!campaignId) return;
    try {
      const res = await vttApi.undo(campaignId);
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Nothing to undo');
    }
  };

  const handleRedo = async () => {
    if (!campaignId) return;
    try {
      const res = await vttApi.redo(campaignId);
      handleDomainEvent(res.event);
      await refreshState(campaignId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Nothing to redo');
    }
  };

  const handleSeedDemo = async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const seeded = await vttApi.seedDemo();
      const snapshot = await vttApi.getCampaignState(seeded.campaignId);
      latest.current++;
      activeId.current = seeded.campaignId;
      stream.current = snapshot.stream;
      setCampaignId(seeded.campaignId);
      setState(snapshot.state);
      setSelectedActorId(seeded.dexterActorId);
      setPerspective('gm');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Seed demo failed');
    } finally {
      setLoading(false);
    }
  };

  const handleImportPor = async (payload: {
    porBase64: string;
    avatarBase64?: string;
    avatarMimeType?: string;
    avatarFilename?: string;
    backgroundText?: string;
  }) => {
    if (!campaignId) return;
    const res = await vttApi.importPor(campaignId, payload);
    setSelectedActorId(res.primaryActorId);
    await refreshState(campaignId);
    setLeftTab('character');
  };

  const handleApplyMap = async (payload: {
    name: string;
    mimeType: string;
    dataBase64: string;
    widthPx: number;
    heightPx: number;
    cellSizePx: number;
    offsetX: number;
    offsetY: number;
  }) => {
    if (!campaignId || !activeScene) return;
    const uploaded = await vttApi.uploadMap(campaignId, {
      name: payload.name,
      mimeType: payload.mimeType,
      dataBase64: payload.dataBase64,
      widthPx: payload.widthPx,
      heightPx: payload.heightPx,
    });
    await dispatchCmd(
      'scene.upsert',
      {
        activate: true,
        scene: {
          ...activeScene,
          mapAssetId: uploaded.assetId,
          widthPx: payload.widthPx,
          heightPx: payload.heightPx,
          grid: {
            ...activeScene.grid,
            cellSizePx: payload.cellSizePx,
            offsetX: payload.offsetX,
            offsetY: payload.offsetY,
          },
        },
      },
      'map-upload',
    );
  };

  const renderBadge = (count: number) =>
    count > 0 ? (
      <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-bold text-slate-950">
        {count > 9 ? '9+' : count}
      </span>
    ) : null;

  if (signIn)
    return (
      <form
        className="mx-auto mt-24 grid max-w-sm gap-4 rounded-xl bg-slate-900 p-6 text-white"
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          try {
            await vttApi.signIn(String(data.get('username')), String(data.get('password')));
            window.location.reload();
          } catch {
            setErrorBanner('Sign in failed. Check the username and password.');
          }
        }}
      >
        <h1 className="text-lg font-bold">Sign in to the tabletop</h1>
        <input
          className="rounded bg-slate-800 p-2"
          aria-label="Username"
          name="username"
          autoComplete="username"
          required
        />
        <input
          className="rounded bg-slate-800 p-2"
          aria-label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          required
        />
        {errorBanner && <p role="alert">{errorBanner}</p>}
        <button className="rounded bg-amber-300 p-2 text-slate-950" type="submit">
          Sign in
        </button>
      </form>
    );
  if (loading && !state) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-sm text-amber-300">
        Initializing Pathfinder 1e 2D Virtual Tabletop…
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {toasts.at(-1)?.summary}
      </div>
      {/* TOP BAR */}
      <header className="app-header flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2.5">
          <span className="font-bold tracking-tight text-amber-300">AI GM & 2D VTT</span>
          <span className="hidden text-slate-500 sm:inline">|</span>
          <span className="max-w-xs truncate font-medium text-slate-200">
            {state?.campaign.name ?? 'No Campaign'}
          </span>
          <span
            aria-live="polite"
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              wsConnected
                ? 'bg-emerald-950/80 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {wsConnected ? '● Live' : '○ Offline'}
          </span>
          {health?.pf1eDb.mounted && (
            <span className="hidden rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 lg:inline">
              PF1e Codex: {health.pf1eDb.rulesCount.toLocaleString()} rules
            </span>
          )}
        </div>

        {/* Center View Mode Switcher */}
        <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-0.5">
          <button
            type="button"
            onClick={() => {
              setCenterView('map');
              clearDomainUnread('map');
            }}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
              centerView === 'map'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            2D Battlemap{renderBadge(unreadCounts.map)}
          </button>
          <button
            type="button"
            onClick={() => {
              setCenterView('atlas');
              clearDomainUnread('atlas');
            }}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
              centerView === 'atlas'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Overland Hex Atlas{renderBadge(unreadCounts.atlas)}
          </button>
        </div>

        {/* Right Controls: Perspective, Dice Mode, Undo/Redo, Imports */}
        <div className="flex flex-wrap items-center gap-1.5">
          {health?.playMode === 'shared' && (
            <button
              type="button"
              onClick={() =>
                void vttApi
                  .signOut()
                  .then(() => window.location.reload())
                  .catch(() => setErrorBanner('Unable to sign out.'))
              }
            >
              Sign out
            </button>
          )}
          {/* GM vs Player Perspective Toggle */}
          <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            <button
              type="button"
              disabled={!isGm}
              onClick={() => void togglePerspective('gm')}
              className={`rounded px-2 py-0.5 font-medium ${
                perspective === 'gm'
                  ? 'bg-amber-500/25 text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              GM View
            </button>
            <button
              type="button"
              onClick={() => void togglePerspective('player')}
              className={`rounded px-2 py-0.5 font-medium ${
                perspective === 'player'
                  ? 'bg-sky-500/25 text-sky-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Player ({primaryPcActor ? primaryPcActor.name.split(' ')[0] : 'PC'})
            </button>
          </div>

          {perspective === 'gm' && (
            <button
              type="button"
              onClick={() => setLosPeek((v) => !v)}
              className={`rounded px-2 py-1 text-[11px] ${
                losPeek
                  ? 'bg-purple-600/40 text-purple-100 ring-1 ring-purple-400'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="Preview 2D Line-of-Sight vision polygon from Dexter"
            >
              LOS Peek
            </button>
          )}

          {/* Digital vs Physical Dice Mode Toggle */}
          <button
            type="button"
            onClick={() => setDiceMode((m) => (m === 'digital' ? 'physical' : 'digital'))}
            className={`rounded px-2 py-1 text-[11px] font-medium ${
              diceMode === 'physical'
                ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/60'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
            title="Switch between 1-click Digital Dice and Physical Die-Face entry"
          >
            {diceMode === 'physical' ? '🎲 Physical Dice' : '🎲 Digital Dice'}
          </button>

          {perspective === 'gm' && (
            <>
              <button
                type="button"
                onClick={() => void handleUndo()}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                title="Undo last command"
              >
                ↶ Undo
              </button>
              <button
                type="button"
                onClick={() => void handleRedo()}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                title="Redo"
              >
                ↷ Redo
              </button>
              <button
                type="button"
                onClick={() => setPorModalOpen(true)}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-amber-200 hover:bg-slate-700"
              >
                Import .por
              </button>
              {isGm && state && (
                <button
                  type="button"
                  onClick={() => setStudioOpen(true)}
                  className="rounded bg-slate-800 px-2 py-1 text-[11px] text-amber-200 hover:bg-slate-700"
                >
                  Modules
                </button>
              )}
              <button
                type="button"
                onClick={() => setMapModalOpen(true)}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-sky-200 hover:bg-slate-700"
              >
                Upload Map
              </button>
              {!state && (
                <button
                  type="button"
                  onClick={() => void handleSeedDemo()}
                  className="rounded bg-amber-500 px-2 py-1 text-[11px] font-bold text-slate-950"
                >
                  Load Demo
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {rollReceipt && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/40 bg-slate-900 px-3 py-2 text-sm text-amber-100">
          <output>{rollReceipt}</output>
          <button type="button" onClick={() => setRollReceipt(null)} className="text-amber-300">
            Dismiss
          </button>
        </div>
      )}

      {errorBanner && (
        <div className="flex items-center justify-between border-b border-rose-500/40 bg-rose-950/70 px-3 py-1 text-xs text-rose-100">
          <span role="alert">{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-300 hover:text-white"
          >
            ✕
          </button>
        </div>
      )}

      {/* MAIN 3-COLUMN DOCKED WORKSPACE */}
      <nav
        aria-label="Workspace"
        className="pane-switch hidden shrink-0 justify-center gap-1 border-b border-slate-700 bg-slate-900 p-1 text-xs"
      >
        {(['Party', 'Board', 'Table'] as const).map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={pane === name}
            className="rounded px-4 py-1.5 font-semibold aria-pressed:bg-amber-300 aria-pressed:text-slate-950"
            onClick={() => setPane(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div data-pane={pane} className="workspace flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT DOCKED PANEL */}
        <aside
          aria-label="Party tools"
          className="party-tools flex w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-900/75 xl:w-96"
        >
          <nav className="grid grid-cols-6 border-b border-slate-800 bg-slate-950/70 text-[10px]">
            {(
              [
                ['character', 'Sheet', unreadCounts.character],
                ['party_gear', 'Gear', unreadCounts.party_gear],
                ['quests', 'Quests', unreadCounts.quests],
                ['npcs', 'NPCs', unreadCounts.npcs],
                ['chronicle', 'Lore', unreadCounts.chronicle],
                ['compendium', 'Rules', 0],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setLeftTab(id);
                  if (id !== 'compendium') clearDomainUnread(id);
                }}
                className={`flex items-center justify-center border-b-2 px-0.5 py-2 font-medium transition ${
                  leftTab === id
                    ? 'border-amber-400 bg-slate-900 text-amber-200'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{label}</span>
                {renderBadge(count)}
              </button>
            ))}
          </nav>

          <div ref={leftScrollRef} className="min-h-0 flex-1 overflow-y-auto p-2.5">
            {leftTab === 'character' && campaignId && (
              <CharacterSheetPanel
                campaignId={campaignId}
                actors={actorsList}
                selectedActorId={selectedActorId}
                targetActorId={targetActorId}
                sceneActorIds={sceneTokens.map((t) => t.actorId)}
                diceMode={diceMode}
                onSelectActor={setSelectedActorId}
                onSaveBio={(actorId, bio) => dispatchCmd('actor.set_bio', { actorId, bio }, 'bio')}
                onSetHp={(actorId, field, value) =>
                  dispatchCmd('actor.set_hp', { actorId, field, value }, 'set-hp')
                }
                onModifyHp={(actorId, delta, reason) =>
                  void dispatchCmd('actor.modify_hp', { actorId, delta, reason }, 'hp')
                }
                onSpendResource={(actorId, resourceId, delta) =>
                  void dispatchCmd('actor.spend_resource', { actorId, resourceId, delta }, 'res')
                }
                onRemoveCondition={(actorId, conditionId) =>
                  void dispatchCmd('actor.remove_condition', { actorId, conditionId }, 'cond')
                }
                onRollSkill={(actorId, skillName) => void handleRollSkill(actorId, skillName)}
                onResolveAttack={(attackerId, targetId, attackName) =>
                  void handleResolveAttack(attackerId, targetId, attackName)
                }
                onCastSpell={(casterId, spellName, tId) =>
                  void handleCastSpell(casterId, spellName, tId)
                }
                onUseGraveTouch={(casterId, targetId) =>
                  void handleUseGraveTouch(casterId, targetId)
                }
                onRequestPhysicalRoll={(req) => setPendingPhysicalRoll(req)}
              />
            )}

            {leftTab === 'party_gear' && state && (
              <PartyGearPanel
                actors={actorsList}
                containers={containersList}
                items={itemsList}
                lootDrops={lootDropsList}
                partyTreasury={state.partyTreasury}
                updatedEntityIds={updatedEntityIds}
                onEquipItem={(itemId, equippedSlot) =>
                  void dispatchCmd('inventory.equip_item', { itemId, equippedSlot }, 'equip')
                }
                onUnequipItem={(itemId) =>
                  void dispatchCmd('inventory.unequip_item', { itemId }, 'unequip')
                }
                onTransferItem={(itemId, targetOwnerActorId, targetContainerId) =>
                  void dispatchCmd(
                    'inventory.transfer_item',
                    { itemId, targetOwnerActorId, targetContainerId },
                    'xfer',
                  )
                }
                onConsumeItem={(itemId) =>
                  void dispatchCmd('inventory.consume_item', { itemId, amount: 1 }, 'consume')
                }
                onAdjustQuantity={(itemId, delta) =>
                  dispatchCmd('inventory.adjust_quantity', { itemId, delta }, 'quantity')
                }
                onRemoveItem={(itemId, expectedQuantity) =>
                  dispatchCmd('inventory.remove_item', { itemId, expectedQuantity }, 'remove')
                }
                onClaimLootItem={(dropId, itemId, targetOwnerActorId, targetContainerId) =>
                  void dispatchCmd(
                    'loot.claim_item',
                    { dropId, itemId, targetOwnerActorId, targetContainerId },
                    'claim',
                  )
                }
                onClaimLootCurrency={(dropId, targetActorId) =>
                  void dispatchCmd('loot.claim_currency', { dropId, targetActorId }, 'claim-gp')
                }
                onIdentifyLootItem={(actorId, item) => void handleIdentifyLootItem(actorId, item)}
                onAcknowledge={acknowledgeEntity}
              />
            )}

            {leftTab === 'quests' && state && (
              <QuestsPanel
                quests={questsList}
                hexes={state.atlasHexes}
                npcs={state.npcs}
                updatedEntityIds={updatedEntityIds}
                highlightedQuestId={highlightedQuestId}
                onUpdateQuestStatus={(quest: Quest, status: QuestStatus) =>
                  void dispatchCmd('quest.upsert', { quest: { ...quest, status } }, 'quest')
                }
                onToggleObjective={(quest: Quest, objectiveId: string) =>
                  void dispatchCmd(
                    'quest.upsert',
                    {
                      quest: {
                        ...quest,
                        objectives: quest.objectives.map((o) =>
                          o.id === objectiveId ? { ...o, completed: !o.completed } : o,
                        ),
                      },
                    },
                    'quest-obj',
                  )
                }
                onJumpToHex={(siteId) => {
                  setSelectedHexId(siteId);
                  setCenterView('atlas');
                }}
                onJumpToNpc={(npcId) => {
                  setHighlightedNpcId(npcId);
                  setLeftTab('npcs');
                }}
                onAcknowledge={acknowledgeEntity}
              />
            )}

            {leftTab === 'npcs' && (
              <NpcDirectoryPanel
                npcs={npcsList}
                sceneTokens={sceneTokens}
                perspective={perspective}
                updatedEntityIds={updatedEntityIds}
                highlightedNpcId={highlightedNpcId}
                onUpdateAttitude={(npc: NpcDossier, attitude: NpcAttitude) =>
                  void dispatchCmd(
                    'npc.update_attitude',
                    { npcId: npc.id, attitude, note: `Attitude shifted to ${attitude}.` },
                    'npc-att',
                  )
                }
                onUpdateVoiceProfile={(npc: NpcDossier, voiceProfileId: string) =>
                  void dispatchCmd('npc.upsert', { npc: { ...npc, voiceProfileId } }, 'npc-voice')
                }
                onSpeakSample={(npc: NpcDossier) =>
                  ttsRef.current?.enqueue({
                    speaker: npc.name,
                    text: npc.publicSummary || `Greetings, I am ${npc.name}.`,
                    profileId: npc.voiceProfileId ?? 'neutral-npc',
                  })
                }
                onSocialCheck={(npc, skillName) => {
                  if (!primaryPcActor) return;
                  if (diceMode === 'physical') {
                    const sk = primaryPcActor.skills.find((s) =>
                      s.name.toLowerCase().startsWith(skillName.toLowerCase()),
                    );
                    setPendingPhysicalRoll({
                      requestId: `phys-soc-${Date.now()}`,
                      campaignId: campaignId ?? '',
                      actorId: primaryPcActor.id,
                      label: `${primaryPcActor.name}: ${skillName} vs ${npc.name}`,
                      diceSides: [20],
                      modifierTotal: sk?.total ?? 0,
                      targetDc: 15,
                      preferredMode: 'physical',
                      visibility: 'party',
                    });
                  } else {
                    void handleRollSkill(primaryPcActor.id, skillName, 15);
                  }
                }}
                onAddressNpc={(npc) => {
                  setRightTab('chat');
                  setChatDraft(`@${npc.name}: `);
                }}
                onLocateNpcOnMap={(tok: Token) => {
                  setCenterView('map');
                  setSelectedTokenId(tok.id);
                  setFocusTarget({ x: tok.x, y: tok.y, seq: Date.now() });
                }}
                onAcknowledge={acknowledgeEntity}
              />
            )}

            {leftTab === 'chronicle' && campaignId && state && (
              <ChroniclePanel
                campaignId={campaignId}
                chapters={Object.values(state.chapters)}
                factions={Object.values(state.factions)}
                journals={Object.values(state.journals)}
                perspective={perspective}
                perspectiveActorId={primaryPcActor?.id ?? null}
                onCompactChapter={async (title) => {
                  try {
                    await vttApi.compactChapter(campaignId, { title });
                    await refreshState(campaignId);
                  } catch (err) {
                    setErrorBanner(
                      err instanceof Error ? err.message : 'Chapter compaction failed',
                    );
                  }
                }}
                onAdvanceClock={(clockId, delta) =>
                  void dispatchCmd('faction.advance_clock', { clockId, delta }, 'clock')
                }
                onRestParty={async (hours) => {
                  try {
                    const res = await vttApi.restParty(campaignId, { hours });
                    handleDomainEvent(res.event);
                    await refreshState(campaignId);
                  } catch (err) {
                    setErrorBanner(err instanceof Error ? err.message : 'Party rest failed');
                  }
                }}
              />
            )}

            {leftTab === 'compendium' && (
              <CompendiumPanel
                canSpawn={perspective === 'gm' && Boolean(activeScene)}
                onSpawnMonster={(slug, label) => void handleSpawnMonster(slug, label)}
              />
            )}
          </div>
        </aside>

        {/* CENTER VIEWPORT: Scene Presence Bar + Map Tools + PixiJS 2D Battlemap / Overland Hex Atlas */}
        <main
          aria-label="Game board"
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950"
        >
          {/* Scene Presence Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-slate-800 bg-slate-900/60 px-2.5 py-1 text-[10px]">
            <div className="flex flex-wrap items-center gap-1">
              <span className="shrink-0 font-semibold uppercase tracking-wide text-slate-400">
                In Scene:
              </span>
              {sceneTokens.map((tok) => {
                const actor = state?.actors[tok.actorId];
                const isSelected = tok.id === selectedTokenId;
                return (
                  <button
                    key={tok.id}
                    aria-describedby={`token-status-${tok.id}`}
                    aria-label={`Select ${tok.label}`}
                    aria-pressed={isSelected}
                    type="button"
                    onClick={() => {
                      setSelectedTokenId(tok.id);
                      if (actor) setSelectedActorId(actor.id);
                      setCenterView('map');
                      setFocusTarget({ x: tok.x, y: tok.y, seq: Date.now() });
                    }}
                    className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 transition ${
                      isSelected
                        ? 'border-amber-400 bg-amber-950/50 text-amber-100'
                        : tok.visibility === 'gm_only'
                          ? 'border-purple-500/50 bg-purple-950/30 text-purple-200'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    <span className="font-medium">{tok.label}</span>
                    <span className="sr-only" id={`token-status-${tok.id}`}>
                      {actor ? `${actor.hpCurrent} of ${actor.hpMax} hit points` : ''}
                      {tok.visibility === 'gm_only' ? ', hidden' : ''}
                    </span>
                    {actor && (
                      <span className="font-mono text-[9px] text-slate-400">
                        {actor.hpCurrent}/{actor.hpMax}
                      </span>
                    )}
                    {tok.visibility === 'gm_only' && (
                      <span className="text-[9px] font-bold text-purple-300">HIDDEN</span>
                    )}
                  </button>
                );
              })}
            </div>

            {selectedToken &&
              state &&
              activeScene &&
              centerView === 'map' &&
              (perspective === 'gm' ||
                controlsActor(
                  state,
                  {
                    userId,
                    role: 'player',
                    actorIds: isGm && primaryPcActor ? [primaryPcActor.id] : assignedIds,
                  },
                  selectedToken.actorId,
                )) && (
                <MoveToken
                  key={selectedToken.id}
                  token={selectedToken}
                  grid={activeScene.grid}
                  onMove={handleMoveToken}
                />
              )}
            {relicChannel && (
              <button
                type="button"
                onClick={() => {
                  setRightTab('chat');
                  setActiveChannelId(relicChannel.id);
                }}
                className="shrink-0 rounded-full border border-purple-500/60 bg-purple-950/50 px-2 py-0.5 text-[10px] font-medium text-purple-200 hover:bg-purple-900/60"
              >
                🔮 Pale Signet Whisper
              </button>
            )}
          </div>

          {/* Tactical Tool Strip (Battlemap mode only) */}
          {centerView === 'map' && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/90 px-3 py-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-1">
                {TOOL_ITEMS.filter((t) => !t.gmOnly || perspective === 'gm').map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTool(item.id)}
                    className={`rounded px-2 py-0.5 font-medium transition ${
                      tool === item.id
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Contextual Tool Options */}
              <div className="flex items-center gap-2">
                {tool === 'light' && (
                  <select
                    aria-label="PF1e light preset"
                    value={selectedLightPreset}
                    onChange={(e) => setSelectedLightPreset(e.target.value)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-amber-200"
                  >
                    {PF1E_LIGHT_PRESETS.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} ({p.innerRadiusFt}/{p.outerRadiusFt} ft)
                      </option>
                    ))}
                  </select>
                )}
                {tool === 'aoe' && (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="AoE shape"
                      value={aoeShape}
                      onChange={(e) => setAoeShape(e.target.value as AoeShape)}
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-sky-200"
                    >
                      <option value="burst">Burst</option>
                      <option value="cone">Cone</option>
                      <option value="line">Line</option>
                    </select>
                    <select
                      aria-label="AoE radius"
                      value={aoeRadiusFt}
                      onChange={(e) => setAoeRadiusFt(Number(e.target.value))}
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-sky-200"
                    >
                      <option value={15}>15 ft</option>
                      <option value={20}>20 ft</option>
                      <option value={30}>30 ft</option>
                      <option value={60}>60 ft</option>
                    </select>
                  </div>
                )}
                {isGm && perspective === 'gm' && state && Object.keys(state.scenes).length > 1 && (
                  <select
                    aria-label="Active scene"
                    className="bg-slate-900 text-xs max-w-40"
                    value={activeScene?.id}
                    onChange={(e) =>
                      void dispatchCmd('scene.activate', { sceneId: e.target.value })
                    }
                  >
                    {Object.values(state.scenes).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
                {activeScene && (
                  <span className="text-[10px] text-slate-500">
                    {activeScene.name} • Ambient: {activeScene.ambientLight}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Main Canvas Area */}
          <div className="relative min-h-0 flex-1">
            {centerView === 'map' && activeScene && state ? (
              <BattlemapCanvas
                scene={activeScene}
                tokens={sceneTokens}
                actors={state.actors}
                activeCombat={activeCombat}
                perspective={perspective}
                perspectiveActorId={primaryPcActor?.id ?? null}
                losPeek={losPeek}
                tool={tool}
                selectedTokenId={selectedTokenId}
                selectedLightPresetName={selectedLightPreset}
                aoeShape={aoeShape}
                aoeRadiusFt={aoeRadiusFt}
                focusTarget={focusTarget}
                onSelectToken={(tid) => {
                  setSelectedTokenId(tid);
                  if (tid && state.tokens[tid]) {
                    setSelectedActorId(state.tokens[tid]?.actorId ?? null);
                  }
                }}
                onMoveToken={handleMoveToken}
                onToggleDoor={handleToggleDoor}
                onAddWall={handleAddWall}
                onAddLight={handleAddLight}
                onAddPaintLine={handleAddPaintLine}
                onClickPin={handleClickPin}
              />
            ) : centerView === 'atlas' && state ? (
              <AtlasHexView
                hexes={hexesList}
                routes={state.atlasRoutes}
                quests={questsList}
                selectedHexId={selectedHexId}
                updatedEntityIds={updatedEntityIds}
                onSelectHex={(id) => {
                  setSelectedHexId(id);
                  acknowledgeEntity(id);
                }}
                onOpenScene={() => setCenterView('map')}
                onJumpToQuest={(qid) => {
                  setHighlightedQuestId(qid);
                  setLeftTab('quests');
                }}
                onToggleSurvey={(hex: AtlasHexSite) => {
                  void dispatchCmd(
                    'atlas.upsert_hex',
                    { hex: { ...hex, surveyed: !hex.surveyed } },
                    'atlas-survey',
                  );
                }}
                onTravelToHex={
                  perspective === 'gm' && campaignId
                    ? (hex, forage) => {
                        void vttApi
                          .travelToHex(campaignId, { targetHexId: hex.id, forage })
                          .then((res) => {
                            handleDomainEvent(res.event);
                            return refreshState(campaignId);
                          })
                          .catch((err) => {
                            setErrorBanner(
                              err instanceof Error ? err.message : 'Overland travel failed',
                            );
                          });
                      }
                    : undefined
                }
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                No active scene.
              </div>
            )}

            {/* Click-to-Jump "What Changed" Toast Overlay */}
            {toasts.length > 0 && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5">
                {toasts.map((toast) => (
                  <button
                    key={toast.id}
                    type="button"
                    onClick={() => handleJumpToast(toast)}
                    className={`pointer-events-auto flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-xl backdrop-blur transition hover:scale-[1.02] ${
                      toast.severity === 'urgent'
                        ? 'border-rose-400 bg-rose-950/90 text-rose-100'
                        : toast.severity === 'highlight'
                          ? 'border-amber-400/80 bg-slate-900/95 text-amber-200'
                          : 'border-sky-500/60 bg-slate-900/90 text-sky-100'
                    }`}
                  >
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-bold uppercase">
                      {toast.domains[0]}
                    </span>
                    <span>{toast.summary}</span>
                    <span className="text-[10px] text-slate-400">Jump →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT DOCKED PANEL: Chat & Voice + Combat Tracker + AI GM */}
        <aside
          aria-label="Table tools"
          className="table-tools flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/75 xl:w-96"
        >
          <nav className="grid grid-cols-3 border-b border-slate-800 bg-slate-950/70 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setRightTab('chat');
                clearDomainUnread('chronicle');
              }}
              className={`flex items-center justify-center border-b-2 py-2 font-medium transition ${
                rightTab === 'chat'
                  ? 'border-amber-400 bg-slate-900 text-amber-200'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Chat{renderBadge(unreadCounts.chronicle)}
            </button>
            <button
              type="button"
              onClick={() => {
                setRightTab('combat');
                clearDomainUnread('combat');
              }}
              className={`flex items-center justify-center border-b-2 py-2 font-medium transition ${
                rightTab === 'combat'
                  ? 'border-amber-400 bg-slate-900 text-amber-200'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Combat {activeCombat ? `(R${activeCombat.round})` : ''}
              {renderBadge(unreadCounts.combat)}
            </button>
            <button
              type="button"
              disabled={!isGm || perspective !== 'gm'}
              onClick={() => setRightTab('ai')}
              className={`flex items-center justify-center border-b-2 py-2 font-medium transition ${
                rightTab === 'ai'
                  ? 'border-purple-400 bg-slate-900 text-purple-200'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              AI GM
            </button>
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
            {rightTab === 'chat' && state && ttsRef.current && (
              <ChatVoicePanel
                channels={channelsList}
                activeChannelId={effectiveChannelId}
                messages={Object.values(state.messages).sort((a, b) =>
                  a.createdAt.localeCompare(b.createdAt),
                )}
                recentEvents={recentEvents}
                draftText={chatDraft}
                voiceSettings={voiceSettings}
                tts={ttsRef.current}
                onSelectChannel={setActiveChannelId}
                onDraftChange={setChatDraft}
                onSendMessage={handleSendMessage}
                onUpdateVoiceSettings={(next) => {
                  setVoiceSettings(next);
                  ttsRef.current?.updateSettings(next);
                }}
              />
            )}

            {rightTab === 'combat' && state && (
              <CombatTrackerPanel
                combat={activeCombat}
                sceneId={activeScene?.id ?? null}
                sceneTokens={sceneTokens}
                actors={state.actors}
                perspective={perspective}
                onStartCombat={handleStartCombat}
                onAdvanceTurn={(combatId) =>
                  void dispatchCmd('combat.advance_turn', { combatId }, 'turn')
                }
                onEndCombat={(combatId) => void dispatchCmd('combat.end', { combatId }, 'end')}
                onSelectToken={(tid) => {
                  setSelectedTokenId(tid);
                  const tok = tid ? state.tokens[tid] : null;
                  if (tok) {
                    setCenterView('map');
                    setFocusTarget({ x: tok.x, y: tok.y, seq: Date.now() });
                  }
                }}
                onModifyHp={(actorId, delta, reason) =>
                  void dispatchCmd('actor.modify_hp', { actorId, delta, reason }, 'hp')
                }
                onAddCondition={(actorId, name, remainingRounds) =>
                  void dispatchCmd(
                    'actor.add_condition',
                    {
                      actorId,
                      condition: {
                        id: `cond-${Date.now()}`,
                        name,
                        remainingRounds,
                        source: 'GM',
                      },
                    },
                    'cond-add',
                  )
                }
                onRemoveCondition={(actorId, conditionId) =>
                  void dispatchCmd('actor.remove_condition', { actorId, conditionId }, 'cond-rm')
                }
              />
            )}

            {rightTab === 'ai' && isGm && perspective === 'gm' && campaignId && state && (
              <AiGmPanel
                campaignId={campaignId}
                revision={state.campaign.revision}
                onRefreshState={async () => {
                  await refreshState(campaignId);
                }}
                onUndo={() => void handleUndo()}
              />
            )}
          </div>
        </aside>
      </div>

      {/* MODALS */}
      {studioOpen && isGm && state && perspective === 'gm' && (
        <ModuleStudio
          state={state}
          close={() => setStudioOpen(false)}
          commit={async (pkg) => {
            const result = await vttApi.dispatchCommand(
              state.campaign.id,
              'module.import',
              {
                package: pkg,
                approved: true,
              },
              'module',
            );
            await refreshState(state.campaign.id);
            if (result.event) handleDomainEvent(result.event);
          }}
          publish={async (asset) => {
            const cid = state.campaign.id;
            if (asset.geometry) {
              await vttApi.dispatchCommand(cid, 'scene.upsert', {
                activate: true,
                placeParty: true,
                scene: {
                  id: `forge-${crypto.randomUUID()}`,
                  campaignId: cid,
                  name: asset.title,
                  ...asset.geometry,
                  ambientLight: 'dim',
                  fogEnabled: true,
                },
              });
              await refreshState(cid);
              setCenterView('map');
            } else if (asset.map) {
              if (!activeScene) throw new Error('Select a scene first.');
              const { width, height, jpeg, grid } = asset.map;
              const uploaded = await vttApi.uploadMap(cid, {
                name: 'Battlemap',
                mimeType: 'image/jpeg',
                dataBase64: jpeg,
                widthPx: width,
                heightPx: height,
              });
              await vttApi.dispatchCommand(cid, 'scene.upsert', {
                scene: {
                  ...activeScene,
                  mapAssetId: uploaded.assetId,
                  widthPx: width,
                  heightPx: height,
                  grid,
                },
                activate: true,
              });
              await refreshState(cid);
            } else {
              await vttApi.dispatchCommand(cid, 'journal.upsert', {
                entry: {
                  id: `shared-${crypto.randomUUID()}`,
                  campaignId: cid,
                  kind: 'handout',
                  title: asset.title,
                  content: asset.text,
                  visibility: 'party',
                  revealed: true,
                  updatedAt: new Date().toISOString(),
                },
              });
              await refreshState(cid);
            }
          }}
        />
      )}
      <PorImportModal
        open={porModalOpen}
        onClose={() => setPorModalOpen(false)}
        onImport={handleImportPor}
      />
      <MapUploadModal
        open={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        onApplyMap={handleApplyMap}
      />
      <PhysicalRollModal
        key={pendingPhysicalRoll?.requestId}
        request={pendingPhysicalRoll}
        onClose={() => setPendingPhysicalRoll(null)}
        onSubmitFaces={async (request, faces) => {
          if (!campaignId) return;
          const res = await vttApi.submitPhysicalRoll(campaignId, {
            request,
            reportedFaces: faces,
          });
          if (activeId.current !== campaignId) return;
          const mod = request.modifierTotal;
          const bonus = mod ? ` ${mod > 0 ? '+' : '−'} ${Math.abs(mod)}` : '';
          const outcome =
            res.success === null
              ? ''
              : ` vs DC ${request.targetDc} · ${res.success ? 'Success' : 'Failure'}`;
          setRollReceipt(
            `Roll saved · ${request.label} · ${faces.join(' + ')}${bonus} = ${res.roll.total}${outcome}`,
          );
          handleDomainEvent(res.event);
          // A failed refresh must not invite a second submission of an accepted roll.
          await refreshState(campaignId).catch(() =>
            setErrorBanner('Roll saved. Unable to refresh the table.'),
          );
        }}
      />
    </div>
  );
}
