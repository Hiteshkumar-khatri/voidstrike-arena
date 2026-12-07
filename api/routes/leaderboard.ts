/**
 * leaderboard.ts — tRPC router for career stats: top pilots + post-match upsert.
 *
 * Storage:
 *  - DATABASE_URL set  -> MySQL (drizzle)
 *  - no DATABASE_URL   -> local file  data/leaderboard.json  (works out of the box, no setup;
 *                         set DATA_DIR to put it on a persistent disk)
 */

import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { desc, sql } from "drizzle-orm";
import { createRouter, publicQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { env } from "../lib/env";
import { pilots } from "@db/schema";

interface PilotRow {
  name: string;
  kills: number;
  deaths: number;
  wins: number;
  matches: number;
}

const useDb = !!env.databaseUrl;
// set DATA_DIR to a persistent disk (e.g. /var/data on Render) to keep scores across restarts
const FILE = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), "data"), "leaderboard.json");

function readFile(): PilotRow[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf-8"));
    return Array.isArray(parsed) ? (parsed as PilotRow[]) : [];
  } catch {
    return [];
  }
}

function writeFile(rows: PilotRow[]): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(rows, null, 2), "utf-8");
}

const byScore = (a: PilotRow, b: PilotRow) => b.kills - b.deaths - (a.kills - a.deaths) || b.kills - a.kills;

export const leaderboardRouter = createRouter({
  top: publicQuery.query(async (): Promise<PilotRow[]> => {
    if (!useDb) return readFile().sort(byScore).slice(0, 10);
    const db = getDb();
    const rows = await db
      .select()
      .from(pilots)
      .orderBy(desc(sql`kills - deaths`))
      .limit(10);
    return rows.map((r) => ({
      name: r.name,
      kills: r.kills,
      deaths: r.deaths,
      wins: r.wins,
      matches: r.matches,
    }));
  }),

  record: publicQuery
    .input(
      z.object({
        name: z.string().trim().min(1).max(32),
        kills: z.number().int().min(0).max(200),
        deaths: z.number().int().min(0).max(200),
        won: z.boolean(),
      }),
    )
    .mutation(async ({ input }) => {
      if (!useDb) {
        const rows = readFile();
        const row = rows.find((r) => r.name.toLowerCase() === input.name.toLowerCase());
        if (row) {
          row.kills += input.kills;
          row.deaths += input.deaths;
          row.wins += input.won ? 1 : 0;
          row.matches += 1;
        } else {
          rows.push({ name: input.name, kills: input.kills, deaths: input.deaths, wins: input.won ? 1 : 0, matches: 1 });
        }
        writeFile(rows);
        return { ok: true };
      }
      const db = getDb();
      // upsert by unique name
      await db
        .insert(pilots)
        .values({
          name: input.name,
          kills: input.kills,
          deaths: input.deaths,
          wins: input.won ? 1 : 0,
          matches: 1,
        })
        .onDuplicateKeyUpdate({
          set: {
            kills: sql`kills + ${input.kills}`,
            deaths: sql`deaths + ${input.deaths}`,
            wins: sql`wins + ${input.won ? 1 : 0}`,
            matches: sql`matches + 1`,
            updatedAt: sql`NOW()`,
          },
        });
      return { ok: true };
    }),
});
