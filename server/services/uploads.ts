/**
 * Chat attachment / voice note uploads.
 *
 * Uploads are stored on Cloudinary when credentials are configured (production).
 * Falls back to local disk (./uploads/chat/) in dev environments without Cloudinary.
 *
 * Allowed types and size limits are enforced here.
 */
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { uploadChatFile, isCloudinaryConfigured } from "./cloudinary";

const LOCAL_ROOT = path.resolve(process.cwd(), "uploads", "chat");
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "audio/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "application/pdf": ".pdf",
};

export interface SavedFile {
  url: string;
  filename: string;
  mimetype: string;
  size: number;
}

export async function saveChatUpload(
  buffer: Buffer,
  originalName: string,
  mimetype: string,
): Promise<SavedFile> {
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error(`File too large (max ${MAX_BYTES / 1024 / 1024} MB)`);
  }
  const normalizedMime = String(mimetype || "").split(";")[0].trim().toLowerCase();
  const safeExt = MIME_TO_EXT[normalizedMime];
  if (!safeExt) {
    throw new Error(`File type not allowed: ${mimetype}`);
  }
  const safeDisplayName = path.basename(String(originalName || "upload")).replace(/[\r\n\0]/g, "").slice(0, 180) || `upload${safeExt}`;

  if (isCloudinaryConfigured()) {
    const result = await uploadChatFile(buffer, safeDisplayName, normalizedMime);
    return {
      url: result.url,
      filename: safeDisplayName,
      mimetype: normalizedMime,
      size: result.bytes,
    };
  }

  // Fallback: local disk (dev / non-Cloudinary deployments)
  await fs.mkdir(LOCAL_ROOT, { recursive: true });
  const safeBase = crypto.randomBytes(12).toString("hex");
  const filename = `${Date.now()}-${safeBase}${safeExt}`;
  const full = path.resolve(LOCAL_ROOT, filename);
  if (!full.startsWith(LOCAL_ROOT + path.sep)) {
    throw new Error("Invalid upload destination");
  }
  await fs.writeFile(full, buffer);
  return {
    url: `/uploads/chat/${filename}`,
    filename: safeDisplayName,
    mimetype: normalizedMime,
    size: buffer.byteLength,
  };
}
