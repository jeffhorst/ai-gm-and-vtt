import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from '../apps/server/node_modules/better-sqlite3/lib/index.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const SOURCE_DB = resolve(REPO_ROOT, process.env.PF1E_DB_PATH ?? 'data/pf1e.sqlite');
const OUT_DB = resolve(REPO_ROOT, 'fixtures/pf1e-test.sqlite');

const SELECTED_SLUGS = [
  // Dexter spells & core lighting/necromancy spells
  'magic/all-spells/c/cause-fear',
  'magic/all-spells/m/magic-missile',
  'magic/all-spells/s/shield',
  'magic/all-spells/m/mage-armor',
  'magic/all-spells/d/detect-magic',
  'magic/all-spells/l/light',
  'magic/all-spells/r/read-magic',
  'magic/all-spells/d/daylight',
  'magic/all-spells/d/darkness',
  'magic/all-spells/a/animate-dead',
  // Dexter feats & traits
  'feats/general-feats/spell-focus',
  'feats/general-feats/undead-master',
  'feats/item-creation-feats/scribe-scroll-item-creation',
  'feats/general-feats/turn-undead',
  'traits/religion-traits/deathspeaker',
  'traits/magic-traits/inured-to-death',
  // Dexter & party gear magic items
  'magic-items/wondrous-items/wondrous-items/a-b/bag-of-holding',
  'magic-items/wondrous-items/wondrous-items/a-b/belt-heavyload',
  'magic-items/rings/ring-of-sustenance',
  // Bestiary representative creatures
  'bestiary/monster-listings/humanoids/goblin',
  'bestiary/npc-s/npcs-cr-0/bandit-human-warrior-2',
  'bestiary/monster-listings/undead/skeleton-medium',
  'bestiary/monster-listings/animals/horse/horse',
  // Gamemastering core rules
  'gamemastering/conditions',
  'gamemastering/other-rules/kingdom-building',
];

const SCHEMA_SQL = `
CREATE TABLE pf1e_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  structured_json TEXT NOT NULL DEFAULT '{}',
  source_path TEXT NOT NULL DEFAULT '',
  is_custom INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source_book TEXT NOT NULL DEFAULT '',
  publisher TEXT NOT NULL DEFAULT 'Paizo',
  tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX idx_pf1e_category ON pf1e_rules(category);
CREATE INDEX idx_pf1e_title ON pf1e_rules(title);
CREATE INDEX idx_pf1e_cat_pub ON pf1e_rules(category, publisher);
CREATE INDEX idx_pf1e_source_book ON pf1e_rules(source_book);

CREATE VIRTUAL TABLE pf1e_rules_fts USING fts5(
  title,
  category,
  summary,
  content=pf1e_rules,
  content_rowid=id
);

CREATE TRIGGER pf1e_rules_ai AFTER INSERT ON pf1e_rules BEGIN
  INSERT INTO pf1e_rules_fts(rowid, title, category, summary)
  VALUES (new.id, new.title, new.category, new.summary);
END;

CREATE TRIGGER pf1e_rules_ad AFTER DELETE ON pf1e_rules BEGIN
  INSERT INTO pf1e_rules_fts(pf1e_rules_fts, rowid, title, category, summary)
  VALUES ('delete', old.id, old.title, old.category, old.summary);
END;

CREATE TRIGGER pf1e_rules_au AFTER UPDATE ON pf1e_rules BEGIN
  INSERT INTO pf1e_rules_fts(pf1e_rules_fts, rowid, title, category, summary)
  VALUES ('delete', old.id, old.title, old.category, old.summary);
  INSERT INTO pf1e_rules_fts(rowid, title, category, summary)
  VALUES (new.id, new.title, new.category, new.summary);
END;

CREATE TABLE pf1e_codex_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_path TEXT NOT NULL,
  node_path TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  is_folder INTEGER NOT NULL DEFAULT 0,
  rule_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  child_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_codex_parent ON pf1e_codex_nodes(parent_path, sort_order, label);
`;

if (!existsSync(SOURCE_DB)) {
  console.error(`Source pf1e.sqlite not found at ${SOURCE_DB}`);
  process.exit(1);
}

mkdirSync(dirname(OUT_DB), { recursive: true });
if (existsSync(OUT_DB)) {
  rmSync(OUT_DB);
}

const src = new Database(SOURCE_DB, { readonly: true, fileMustExist: true });
const out = new Database(OUT_DB);

try {
  out.exec(SCHEMA_SQL);

  const selectRule = src.prepare('SELECT * FROM pf1e_rules WHERE slug = ?');
  const insertRule = out.prepare(`
    INSERT INTO pf1e_rules (
      id, slug, title, category, subcategory, summary, content_html,
      structured_json, source_path, is_custom, created_at, updated_at,
      source_book, publisher, tags_json
    ) VALUES (
      @id, @slug, @title, @category, @subcategory, @summary, @content_html,
      @structured_json, @source_path, @is_custom, @created_at, @updated_at,
      @source_book, @publisher, @tags_json
    )
  `);

  const ruleIds = [];
  for (const slug of SELECTED_SLUGS) {
    const row = selectRule.get(slug);
    if (!row) {
      throw new Error(`Missing required slug in source pf1e.sqlite: ${slug}`);
    }
    insertRule.run(row);
    ruleIds.push(row.id);
  }

  // Collect codex nodes for all selected rules + their ancestor folders + root folders
  const nodeMap = new Map();
  const selectNodeByRule = src.prepare('SELECT * FROM pf1e_codex_nodes WHERE rule_id = ?');
  const selectNodeByPath = src.prepare('SELECT * FROM pf1e_codex_nodes WHERE node_path = ?');
  const selectRoots = src.prepare("SELECT * FROM pf1e_codex_nodes WHERE parent_path = ''");

  const addWithAncestors = (node) => {
    if (!node || nodeMap.has(node.node_path)) return;
    nodeMap.set(node.node_path, node);
    let currentParent = node.parent_path;
    while (currentParent && currentParent.length > 0) {
      if (nodeMap.has(currentParent)) break;
      const parentRow = selectNodeByPath.get(currentParent);
      if (!parentRow) break;
      nodeMap.set(parentRow.node_path, parentRow);
      currentParent = parentRow.parent_path;
    }
  };

  for (const root of selectRoots.all()) {
    nodeMap.set(root.node_path, {
      ...root,
      rule_id: ruleIds.includes(root.rule_id) ? root.rule_id : null,
    });
  }

  for (const ruleId of ruleIds) {
    for (const node of selectNodeByRule.all(ruleId)) {
      addWithAncestors(node);
    }
  }

  const insertNode = out.prepare(`
    INSERT INTO pf1e_codex_nodes (
      id, parent_path, node_path, label, is_folder, rule_id, sort_order, child_count
    ) VALUES (
      @id, @parent_path, @node_path, @label, @is_folder, @rule_id, @sort_order, @child_count
    )
  `);

  for (const node of nodeMap.values()) {
    insertNode.run({
      ...node,
      rule_id: node.rule_id && ruleIds.includes(node.rule_id) ? node.rule_id : null,
    });
  }

  // Recompute accurate child_count for the fixture slice
  out.exec(`
    UPDATE pf1e_codex_nodes
    SET child_count = (
      SELECT COUNT(*) FROM pf1e_codex_nodes c WHERE c.parent_path = pf1e_codex_nodes.node_path
    );
  `);

  out.exec('VACUUM;');
  const sizeKb = (statSync(OUT_DB).size / 1024).toFixed(1);
  console.log(
    `Built ${OUT_DB}: ${ruleIds.length} rules, ${nodeMap.size} codex nodes, ${sizeKb} KB`,
  );
} finally {
  src.close();
  out.close();
}
