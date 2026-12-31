import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function base64Url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getGoogleAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
  token_uri?: string;
}) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: serviceAccount.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + "." + claims;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)),
  );
  const assertion = unsigned + "." + base64Url(signature);
  const response = await fetch(serviceAccount.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error("Google OAuth token request failed: " + JSON.stringify(result));
  }
  return result.access_token as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const authorization = req.headers.get("Authorization");
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !authorization) {
      return json({ error: "Server configuration or authorization missing" }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Unauthorized" }, 401);
    if (authData.user.app_metadata?.role !== "admin") {
      return json({ error: "Admin access required" }, 403);
    }

    const body = await req.json();
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const messageBody = typeof body.body === "string" ? body.body.trim() : "";
    const userId = typeof body.userId === "string" ? body.userId : null;
    if (!title || !messageBody || title.length > 120 || messageBody.length > 1000) {
      return json({ error: "Provide title (max 120 chars) and body (max 1000 chars)" }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: saveError } = await adminClient.from("sna_notifications").insert({
      title, body: messageBody, target_user_id: userId, created_by: authData.user.id,
    });
    if (saveError) throw saveError;

    const serviceAccountText = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
    if (!serviceAccountText) {
      return json({ saved: true, pushConfigured: false, sent: 0, failed: 0, message: "Notification saved to student inbox. Firebase service account is not configured for Android push." });
    }
    const serviceAccount = JSON.parse(serviceAccountText);
    if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.project_id) {
      return json({ saved: true, pushConfigured: false, sent: 0, failed: 0, message: "Notification saved to student inbox. Firebase service account secret is incomplete." });
    }

    let tokenQuery = adminClient.from("sna_push_tokens").select("token");
    if (userId) tokenQuery = tokenQuery.eq("user_id", userId);
    const { data: tokenRows, error: tokenError } = await tokenQuery;
    if (tokenError) throw tokenError;
    if (!tokenRows?.length) return json({ saved: true, pushConfigured: true, sent: 0, failed: 0, message: "No registered Android devices found yet." });

    const googleToken = await getGoogleAccessToken(serviceAccount);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;
    const results = await Promise.all(tokenRows.map(async ({ token }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${googleToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body: messageBody },
            android: { priority: "HIGH", notification: { channel_id: "sna_general", sound: "default", default_vibrate_timings: true } },
          },
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errorCode = String(result?.error?.details || result?.error?.status || result?.error?.message || "");
        const invalid = response.status === 404 || errorCode.includes("UNREGISTERED") || errorCode.includes("registration-token-not-registered");
        if (invalid) {
          await adminClient.from("sna_push_tokens").delete().eq("token", token);
        }
        return { ok: false, status: response.status, invalidToken: invalid, result };
      }
      return { ok: true };
    }));

    return json({
      sent: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      invalidTokensRemoved: results.filter((r) => !r.ok && r.invalidToken).length,
      results: results.filter((r) => !r.ok).slice(0, 10),
    });
  } catch (error) {
    console.error("send-push-notification failed", error);
    return json({ error: "Notification sending failed", detail: String(error) }, 500);
  }
});
