import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "text/html", "application/pdf", "text/plain"]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "").trim();

    if (!supabaseUrl || !anonKey) {
      console.error("ImageKit upload: Supabase auth environment is incomplete");
      return json({ error: "Upload service is not configured." }, 503);
    }
    if (!token) return json({ error: "Please sign in first." }, 401);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Session expired. Please sign in again." }, 401);
    if (authData.user.app_metadata?.role !== "admin") {
      return json({ error: "Admin access required." }, 403);
    }

    const privateKey = Deno.env.get("IMAGEKIT_PRIVATE_KEY");
    if (!privateKey) {
      console.error("ImageKit upload: IMAGEKIT_PRIVATE_KEY secret is missing");
      return json({ error: "Image storage is not configured yet." }, 503);
    }

    const contentLength = Number(req.headers.get("content-length") || 0);
    if (contentLength > MAX_FILE_BYTES + 256 * 1024) {
      return json({ error: "Image is too large. Maximum allowed size is 20 MB." }, 413);
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "Choose an image file to upload." }, 400);
    if (file.size < 1 || file.size > MAX_FILE_BYTES) {
      return json({ error: "Image is too large. Maximum allowed size is 20 MB." }, 413);
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      return json({ error: "Allowed files: JPG, PNG, WEBP, GIF, HTML, PDF, and TXT." }, 415);
    }

    const uploadKey = String(form.get("uploadKey") || "");
    if (!/^[a-f0-9]{64}$/.test(uploadKey)) return json({ error: "Invalid upload fingerprint. Please retry the upload." }, 400);

    const safeBaseName = file.name
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 75) || "test-image";
    const stableFileName = safeBaseName + "-" + uploadKey.slice(0, 20);

    const uploadForm = new FormData();
    uploadForm.append("file", file, stableFileName);
    uploadForm.append("fileName", stableFileName);
    uploadForm.append("folder", "/test-series-images");
    uploadForm.append("useUniqueFileName", "false");
    uploadForm.append("overwriteFile", "true");
    uploadForm.append("isPrivateFile", String(!file.type.startsWith("image/")));

    const imageKitResponse = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${privateKey}:`)}`,
      },
      body: uploadForm,
    });
    const result = await imageKitResponse.json().catch(() => ({}));

    if (!imageKitResponse.ok || !result.fileId || !result.url || !result.filePath) {
      console.error("ImageKit upload failed", {
        status: imageKitResponse.status,
        message: result?.message || result?.help || "Unknown ImageKit error",
      });
      return json({ error: "Image upload failed. Please try again." }, 502);
    }

    return json({
      success: true,
      provider: "imagekit",
      fileId: result.fileId,
      name: result.name,
      filePath: result.filePath,
      url: result.url,
      thumbnailUrl: result.thumbnailUrl || null,
      size: result.size,
      fileType: result.fileType,
      mime: file.type,
    });
  } catch (error) {
    console.error("imagekit-upload error", error);
    return json({ error: "Upload failed due to a server error." }, 500);
  }
});
