import type { IncomingMessage } from "node:http";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Runs api/converse.ts inside the dev server, so `npm run dev` behaves like Vercel:
 * the browser calls /api/converse and the Claude key stays on the server side.
 */
function apiRoutes(): Plugin {
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve, reject) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  return {
    name: "voiceflow-api",
    configureServer(server) {
      server.middlewares.use("/api/converse", async (req, res) => {
        const mod = await server.ssrLoadModule("/api/converse.ts");
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
        if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress ?? "local");
        const response: Response =
          req.method === "POST"
            ? await mod.POST(new Request("http://localhost/api/converse", { method: "POST", headers, body: await readBody(req) }))
            : mod.GET();
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make the server settings in .env.local (API keys, AI_PROVIDER, limits) visible to the API route
  // in dev. They never reach the browser: only VITE_-prefixed variables go into client code.
  const env = loadEnv(mode, process.cwd(), "");
  for (const [k, v] of Object.entries(env)) if (!k.startsWith("VITE_") && v) process.env[k] ??= v;

  return {
    plugins: [
      react(),
      tailwindcss(),
      apiRoutes(),
      VitePWA({
        registerType: "autoUpdate",
        includeAssets: ["icons/apple-touch-icon.png", "icons/favicon-64.png"],
        manifest: {
          id: "/",
          name: "VoiceFlow",
          short_name: "VoiceFlow",
          description: "Hands-free list assistant. Talk or type, and Claude keeps your list.",
          start_url: "/",
          scope: "/",
          display: "standalone",
          orientation: "portrait",
          background_color: "#f6f7fb",
          theme_color: "#ffffff",
          icons: [
            { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
        },
        workbox: {
          // The app shell works offline; API calls always go to the network.
          navigateFallbackDenylist: [/^\/api\//],
        },
      }),
    ],
    server: { allowedHosts: true },
  };
});
