import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  const assetsPrefix = `${path.sep}assets${path.sep}`;

  app.use(
    express.static(distPath, {
      setHeaders: (res, filePath) => {
        const fileName = path.basename(filePath);
        if (fileName === "index.html") {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
          return;
        }
        if (fileName === "sw.js" || fileName === "manifest.json" || fileName === "manifest.webmanifest") {
          res.setHeader("Cache-Control", "no-cache, must-revalidate");
          return;
        }
        if (filePath.includes(assetsPrefix)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    }),
  );

  // Never serve index.html for missing JS/CSS/font/asset chunks — returning a
  // real 404 lets the client detect stale deployment bundles cleanly and stops
  // proxies/CDNs from caching HTML under a .js URL.
  app.get("/assets/*", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).type("text/plain").send("Asset not found");
  });

  app.get("*", (req, res) => {
    if (/\.(?:js|mjs|css|map|woff2?|ttf|eot|png|jpe?g|gif|svg|webp|ico|webmanifest)$/i.test(req.path)) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(404).type("text/plain").send("Not found");
    }
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
