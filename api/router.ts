import { createRouter, publicQuery } from "./middleware";
import { leaderboardRouter } from "./routes/leaderboard";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  leaderboard: leaderboardRouter,
});

export type AppRouter = typeof appRouter;
