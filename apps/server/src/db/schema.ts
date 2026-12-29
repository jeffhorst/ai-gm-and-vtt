import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const schemaMeta = sqliteTable('_schema_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const campaigns = sqliteTable('campaigns', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ruleset: text('ruleset').notNull().default('pf1e'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  revision: integer('revision').notNull().default(0),
});
