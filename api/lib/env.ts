import "dotenv/config";

/**
 * All of these are OPTIONAL. The game runs without any of them:
 *  - DATABASE_URL: if set, Top Pilots uses MySQL; if not, scores are saved to a local file (see routes/leaderboard.ts).
 *  - APP_ID / APP_SECRET: not used by the game itself.
 */
export const env = {
  appId: process.env.APP_ID ?? "",
  appSecret: process.env.APP_SECRET ?? "",
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: process.env.DATABASE_URL ?? "",
};
