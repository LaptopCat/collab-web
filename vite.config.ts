import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// local dev reads the shared webs from the deployed site; writes stay here and go nowhere
const liveApi = process.env.API_TARGET ?? "https://web.noisedex.com";

export default defineConfig({
  plugins: [
    tailwindcss(),
    {
      name: "read-only-live-api",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const writes = request.method !== "GET" && request.method !== "HEAD";
          if (!writes || !request.url?.startsWith("/api/")) return next();

          response.statusCode = 204;
          response.end();
        });
      },
    },
  ],
  server: {
    proxy: {
      "/api": { target: liveApi, changeOrigin: true },
    },
  },
  build: {
    rollupOptions: {
      input: { artists: "index.html", genres: "genres.html" },
    },
  },
});
