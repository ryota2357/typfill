import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "typfill",
    compatibilityDate: "2026-04-26",
    assets: {
      notFoundHandling: "404-page",
    },
  },
});
