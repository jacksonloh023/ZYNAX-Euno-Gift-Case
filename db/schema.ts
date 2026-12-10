import { integer, pgTable, text } from 'drizzle-orm/pg-core';

export const gameStore = pgTable('game_store', {
  key: text('key').primaryKey(),
  revision: integer('revision').notNull(),
  state: text('state').notNull(),
  auth: text('auth').notNull(),
  history: text('history').notNull(),
});
