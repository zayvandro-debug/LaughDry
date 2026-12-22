import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Global process error handlers to prevent unhandled crashes
process.on("uncaughtException", (err) => {
  console.error("[LaughDry Server] Uncaught exception:", err);
});
process.on("unhandledRejection", (reason, promise) => {
  console.error("[LaughDry Server] Unhandled rejection at:", promise, "reason:", reason);
});

async function startServer() {
  const app = express();
  const PORT = parseInt(process.env.PORT || "3000", 10) || 3000;

  app.use(express.json());

  // Container health checks
  app.get("/health", (_req, res) => {
    res.status(200).send("OK");
  });
  app.head("/health", (_req, res) => {
    res.status(200).end();
  });
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app.head("/", (_req, res) => {
    res.status(200).end();
  });

  // Environment check endpoint used by App.tsx to identify public tracking mode
  app.get("/api/env-check", (req, res) => {
    const hostname = req.hostname || "";
    const isVercel = hostname.includes("vercel.app");
    const isCustomerOnly =
      isVercel ||
      req.query.mode === "customer" ||
      req.query.t !== undefined ||
      req.query.phone !== undefined ||
      req.query.invoice !== undefined ||
      req.query.nota !== undefined;
    res.json({
      isCustomerOnly,
      hostname,
      isProduction: process.env.NODE_ENV === "production",
    });
  });

  // All payment-gateway endpoints (including /api/midtrans/*) have been permanently removed.
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "Endpoint not found" });
  });

  // Vite dev middleware & production static serving
  const distPath = path.resolve(__dirname, "dist");
  const distIndexPath = path.join(distPath, "index.html");
  const isDevMode = process.env.NODE_ENV === "development";
  const isProduction = process.env.NODE_ENV === "production" || (!isDevMode && fs.existsSync(distIndexPath));

  if (isProduction) {
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "Endpoint not found" });
      }
      if (fs.existsSync(distIndexPath)) {
        return res.sendFile(distIndexPath);
      }
      res.status(404).send("Application build not found");
    });
  } else {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.warn("[LaughDry Server] Vite middleware unavailable, falling back to static files:", viteErr);
      app.use(express.static(distPath));
    }
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[LaughDry Server] running on http://0.0.0.0:${PORT}`);
  });

  server.on("error", (err) => {
    console.error("[LaughDry Server] HTTP Server error:", err);
  });

  process.on("SIGTERM", () => {
    console.log("[LaughDry Server] Received SIGTERM, shutting down gracefully...");
    server.close(() => {
      console.log("[LaughDry Server] HTTP server closed.");
      process.exit(0);
    });
  });
}

startServer().catch((err) => {
  console.error("[LaughDry Server] Fatal startup error:", err);
  process.exit(1);
});
