import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // The prerender reads the manifest to preload each lazily loaded page's
    // chunk in that page's HTML, then deletes it (it is not for publishing).
    manifest: true,
  },
});
