import devServer from "@hono/vite-dev-server"
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import gameBuildOutput from "./scripts/build-output"

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    {
      name: "kimi-preview-host",
      config(config) {
        const hosts = config.server?.allowedHosts;
        if (hosts === true || hosts?.includes("3000.proxy.internal")) return;
        return { server: { allowedHosts: ["3000.proxy.internal"] } };
      },
    },
    {
      // Game WebSocket on the SAME port as the page (ws://localhost:3000/ws), started as soon as
      // Vite is listening - not lazily on the first /api request, and no separate :3001 port.
      name: "voidstrike-game-ws",
      apply: "serve",
      configureServer(server) {
        const http = server.httpServer;
        if (!http) return;
        const start = async () => {
          try {
            const mod = await server.ssrLoadModule("/api/game/ws.ts");
            mod.attachGameServer(http);
            console.log("[game] WebSocket ready on /ws");
          } catch (err) {
            console.error("[game] failed to start the game server:", err);
          }
        };
        if (http.listening) void start();
        else http.once("listening", () => void start());
      },
    },
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
    react(), gameBuildOutput()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      "db": path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});
