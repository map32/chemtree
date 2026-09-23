import { createClient } from '@/lib/supabase/client'
import { createImageUploadUrl, processImage, type UploadResult } from '@/app/actions'

export const MAX_BYTES = 20 * 1024 * 1024;
export const ACCEPT = "image/*,.heic,.heif";
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|tiff?|heic|heif|svg)$/i;

export function validateImageFile(file: File): string | null {
  // file.type is often "" for HEIC (e.g. Chrome on Windows), so fall back to the extension
  if (!file.type.startsWith("image/") && !IMAGE_EXT.test(file.name)) {
    return "Please choose an image file.";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_BYTES) return "Image is too large (max 20 MB).";
  return null;
}

// Uploads the original straight to Supabase Storage (so it never passes through a
// Vercel function and its 4.5 MB body limit), then has the server convert it to WebP.
export async function uploadImageFile(file: File, kind: "uploads" | "avatars"): Promise<UploadResult> {
  const problem = validateImageFile(file);
  if (problem) return { ok: false, error: problem };

  const signed = await createImageUploadUrl();
  if (!signed.ok) return signed;

  const { error } = await createClient()
    .storage.from("blog-assets")
    .uploadToSignedUrl(signed.path, signed.token, file, {
      contentType: file.type || "application/octet-stream",
    });
  if (error) {
    console.error("Direct upload failed:", error);
    return { ok: false, error: "Upload failed. Check your connection and try again." };
  }

  return processImage(signed.path, kind);
}
