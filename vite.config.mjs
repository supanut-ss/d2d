import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/matchdesk/api/drink-ledgers": {
        target: "http://127.0.0.1:5087",
        rewrite: (path) => path.replace(/^\/matchdesk/, ""),
      },
      // API shares the page's path: only writes and GET-by-id go to the API, the page itself stays with vite
      "/party-expenses/": {
        target: "http://127.0.0.1:5088",
        rewrite: (path) => path.replace(/^\/party-expenses/, ""),
        bypass: (req) => {
          const api = req.method !== "GET" || /^\/party-expenses\/([0-9a-f-]{32,36}|list)(\?|$)/i.test(req.url);
          if (!api) return req.url;
        },
      },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(projectRoot, "index.html"),
        hwmonitor: resolve(projectRoot, "hwmonitor.html"),
        disccleanup: resolve(projectRoot, "disccleanup.html"),
        concept: resolve(projectRoot, "pimsaduak.html"),
        meestock: resolve(projectRoot, "meestock.html"),
        partygame: resolve(projectRoot, "partygame.html"),
        booksabuy: resolve(projectRoot, "booksabuy.html"),
        qrOrdering: resolve(projectRoot, "qr-ordering.html"),
        sabaizy: resolve(projectRoot, "sabaizy.html"),
        payyet: resolve(projectRoot, "payyet.html"),
        joddaily: resolve(projectRoot, "joddaily.html"),
        drinkLedger: resolve(projectRoot, "drink-ledger.html"),
        whopay: resolve(projectRoot, "whopay/index.html"),
        partyExpenses: resolve(projectRoot, "party-expenses/index.html"),
      },
    },
  },
});
