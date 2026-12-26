import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Application client : en développement, /api est relayé vers l'API client (port 8001).
// En production, l'adresse de l'API est fournie par VITE_API_URL.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    proxy: { "/api": "http://localhost:8001" },
  },
});
