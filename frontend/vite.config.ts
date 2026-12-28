import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: the CORN API runs on :8010 (uvicorn), Vite on :5174 proxies /api to it.
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, proxy: { "/api": "http://127.0.0.1:8010" } },
  build: { outDir: "../web", emptyOutDir: true, chunkSizeWarningLimit: 1500 },   // FastAPI serves web/ behind the login
});
