import { blob, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const schemaMeta = sqliteTable('_schema_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  token: text('token').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const campaigns = sqliteTable('campaigns', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ruleset: text('ruleset').notNull().default('pf1e'),
  activeSceneId: text('active_scene_id'),
  activeCombatId: text('active_combat_id'),
  revision: integer('revision').notNull().default(0),
  cursorIndex: integer('cursor_index').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const campaignMembers = sqliteTable(
  'campaign_members',
  {
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('player'),
    actorIdsJson: text('actor_ids_json').notNull().default('[]'),
    joinedAt: text('joined_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.userId] })],
);

export const maps = sqliteTable('maps', {
  id: text('id').primaryKey(),
  campaignId: text('campaign_id')
    .notNull()
    .references(() => campaigns.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  mimeType: text('mime_type').notNull(),
  widthPx: integer('width_px'),
  heightPx: integer('height_px'),
  sizeBytes: integer('size_bytes').notNull(),
  dataBlob: blob('data_blob', { mode: 'buffer' }).notNull(),
  createdAt: text('created_at').notNull(),
});

export const scenes = sqliteTable(
  'scenes',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const encounterBlueprints = sqliteTable(
  'encounter_blueprints',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    visibility: text('visibility').notNull().default('gm_only'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const atlasHexes = sqliteTable(
  'atlas_hexes',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    q: integer('q').notNull(),
    r: integer('r').notNull(),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const atlasRoutes = sqliteTable(
  'atlas_routes',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    siteId: text('site_id').notNull(),
    position: text('position').notNull().default(''),
    arrivedAt: text('arrived_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const actors = sqliteTable(
  'actors',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    ownerActorId: text('owner_actor_id'),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const tokens = sqliteTable(
  'tokens',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id').notNull(),
    actorId: text('actor_id').notNull(),
    x: real('x').notNull(),
    y: real('y').notNull(),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const containers = sqliteTable(
  'containers',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    ownerActorId: text('owner_actor_id'),
    name: text('name').notNull(),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const items = sqliteTable(
  'items',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    ownerActorId: text('owner_actor_id'),
    containerId: text('container_id'),
    name: text('name').notNull(),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const partyTreasury = sqliteTable('party_treasury', {
  campaignId: text('campaign_id')
    .primaryKey()
    .references(() => campaigns.id, { onDelete: 'cascade' }),
  pp: integer('pp').notNull().default(0),
  gp: integer('gp').notNull().default(0),
  sp: integer('sp').notNull().default(0),
  cp: integer('cp').notNull().default(0),
});

export const lootDrops = sqliteTable(
  'loot_drops',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const npcs = sqliteTable(
  'npcs',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    attitude: text('attitude').notNull().default('indifferent'),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const quests = sqliteTable(
  'quests',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    status: text('status').notNull().default('known'),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const factions = sqliteTable(
  'factions',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    factionName: text('faction_name').notNull(),
    title: text('title').notNull(),
    visibility: text('visibility').notNull().default('gm_only'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const combats = sqliteTable(
  'combats',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const journals = sqliteTable(
  'journals',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const chapters = sqliteTable(
  'chapters',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    fromSeq: integer('from_seq').notNull(),
    toSeq: integer('to_seq').notNull(),
    visibility: text('visibility').notNull().default('party'),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const channels = sqliteTable(
  'channels',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('public'),
    visibility: text('visibility').notNull().default('party'),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').notNull(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    channelId: text('channel_id').notNull(),
    visibility: text('visibility').notNull().default('party'),
    createdAt: text('created_at').notNull(),
    dataJson: text('data_json').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.id] })],
);

export const domainEvents = sqliteTable('domain_events', {
  eventId: text('event_id').primaryKey(),
  campaignId: text('campaign_id')
    .notNull()
    .references(() => campaigns.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  opId: text('op_id').notNull(),
  type: text('type').notNull(),
  visibility: text('visibility').notNull().default('party'),
  payloadJson: text('payload_json').notNull(),
  uiAttentionJson: text('ui_attention_json'),
  occurredAt: text('occurred_at').notNull(),
});

export const snapshots = sqliteTable(
  'snapshots',
  {
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    historyIndex: integer('history_index').notNull(),
    seq: integer('seq').notNull(),
    stateJson: text('state_json').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.historyIndex] })],
);

export const auditLog = sqliteTable('audit_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  campaignId: text('campaign_id'),
  userId: text('user_id'),
  action: text('action').notNull(),
  detailsJson: text('details_json').notNull().default('{}'),
  createdAt: text('created_at').notNull(),
});

export const customCompendiumEntries = sqliteTable('custom_compendium_entries', {
  slug: text('slug').primaryKey(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  subcategory: text('subcategory').notNull().default(''),
  summary: text('summary').notNull().default(''),
  contentHtml: text('content_html').notNull().default(''),
  structuredJson: text('structured_json').notNull().default('{}'),
  sourceBook: text('source_book').notNull().default('Homebrew'),
  publisher: text('publisher').notNull().default('Custom'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const compendiumParsedCache = sqliteTable('compendium_parsed_cache', {
  slug: text('slug').primaryKey(),
  parserVersion: text('parser_version').notNull(),
  sourceUpdatedAt: text('source_updated_at').notNull(),
  cleanHtml: text('clean_html').notNull(),
  cleanText: text('clean_text').notNull(),
  parsedJson: text('parsed_json').notNull(),
  cachedAt: text('cached_at').notNull(),
});
