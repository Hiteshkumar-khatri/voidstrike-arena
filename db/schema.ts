import {
  mysqlTable,
  serial,
  varchar,
  int,
  timestamp,
} from "drizzle-orm/mysql-core";

/** Career leaderboard: one row per pilot name, upserted after each match. */
export const pilots = mysqlTable("pilots", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 32 }).notNull().unique(),
  kills: int("kills").notNull().default(0),
  deaths: int("deaths").notNull().default(0),
  wins: int("wins").notNull().default(0),
  matches: int("matches").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
