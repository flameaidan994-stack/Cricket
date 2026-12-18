import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { createServer as createViteServer } from "vite";
import {
  BOWLING_COACH_SYSTEM_INSTRUCTION,
  buildCoachingPromptText,
  extractBase64FromDataUrl,
  IMPROVEMENT_JSON_SCHEMA,
} from "./src/lib/coachingSchema.ts";
import type { ExtractedBowlingStats, KeyFrameCapture } from "./src/types/bowling.ts";

dotenv.config();

const PORT = 3000;

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: "18mb" }));

  app.post("/api/analyze-bowling", async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
      res.status(500).json({
        error:
          "GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      stats?: ExtractedBowlingStats;
      frames?: KeyFrameCapture[];
    };

    if (!body?.stats || !Array.isArray(body?.frames) || body.frames.length !== 3) {
      res.status(400).json({
        error: "Request must include extracted MediaPipe stats and exactly 3 key video frames.",
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { "User-Agent": "aistudio-build" } },
      });

      const imageBlocks = body.frames.map((frame) => {
        const { mimeType, data } = extractBase64FromDataUrl(frame.imageDataUrl);
        return {
          type: "image" as const,
          mime_type: mimeType,
          data,
        };
      });

      const promptText = buildCoachingPromptText(body.stats, body.frames);

      const interaction = await ai.interactions.create({
        model: "gemini-2.5-flash",
        system_instruction: BOWLING_COACH_SYSTEM_INSTRUCTION,
        input: [
          ...imageBlocks,
          {
            type: "text",
            text: promptText,
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: IMPROVEMENT_JSON_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "Gemini returned an empty response." });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        ...parsed,
        modelUsed: "gemini-2.5-flash",
        endpointUsed: "local-api",
        generatedAtIso: new Date().toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to generate coaching plan.";
      console.error("[/api/analyze-bowling] error:", error);

      if (message.includes("API_KEY_INVALID") || message.includes("PERMISSION_DENIED")) {
        res.status(401).json({
          error:
            "Gemini API key validation failed. Please verify your key in Settings > Secrets.",
        });
        return;
      }
      if (message.includes("RESOURCE_EXHAUSTED")) {
        res.status(429).json({
          error: "Gemini API quota exceeded. Please try again shortly or check your quota.",
        });
        return;
      }

      res.status(500).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true" ? { server: httpServer } : false,
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("/{*path}", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`LaneMetrics server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
