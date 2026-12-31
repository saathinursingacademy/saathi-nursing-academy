import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sign in required" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authClient = createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: authHeader } } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Invalid session" }, 401);
  let body: { device_id?: string; device_label?: string; platform?: string; mode?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const rawDeviceId = String(body.device_id || "");
  if (rawDeviceId.length < 8 || rawDeviceId.length > 256) return json({ error: "Invalid device identifier" }, 400);
  const deviceLabel = String(body.device_label || "Android device").slice(0, 100);
  const platform = String(body.platform || "Android").slice(0, 40);
  const mode = body.mode === "verify" ? "verify" : "claim";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawDeviceId));
  const deviceHash = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const userId = authData.user.id;
  const now = new Date().toISOString();
  const { data: binding, error } = await admin.from("student_device_bindings").select("approved_device_hash,approved_last_seen_at").eq("user_id", userId).maybeSingle();
  if (error) return json({ error: "Device verification service unavailable" }, 500);
  if (!binding) {
    if (mode === "verify") return json({ allowed: false, reason: "device_not_registered" });
    const first = await admin.from("student_device_bindings").insert({
      user_id: userId, approved_device_hash: deviceHash, approved_device_label: deviceLabel,
      approved_platform: platform, approved_first_seen_at: now, approved_last_seen_at: now, updated_at: now,
    }).select("user_id").maybeSingle();
    if (!first.error && first.data) {
      await admin.from("student_device_events").insert({ user_id: userId, device_hash: deviceHash, device_label: deviceLabel, platform, event_type: "first_approved" });
      return json({ allowed: true, first_device: true });
    }
    const retry = await admin.from("student_device_bindings").select("approved_device_hash,approved_last_seen_at").eq("user_id", userId).maybeSingle();
    if (retry.error || !retry.data) return json({ error: "Could not register this device" }, 500);
    if (retry.data.approved_device_hash === deviceHash) return json({ allowed: true });
    if (mode === "verify") return json({ allowed: false, reason: "another_device_active" });
  }
  if (binding?.approved_device_hash === deviceHash) {
    const update = await admin.from("student_device_bindings").update({
      approved_device_label: deviceLabel, approved_platform: platform, approved_last_seen_at: now, updated_at: now,
    }).eq("user_id", userId);
    if (update.error) return json({ error: "Could not update device activity" }, 500);
    if (mode === "claim") await admin.from("student_device_events").insert({
      user_id: userId, device_hash: deviceHash, device_label: deviceLabel, platform, event_type: "login_allowed",
    });
    return json({ allowed: true });
  }
  if (mode === "verify") return json({
    allowed: false, reason: "another_device_active",
    message: "Your account was opened on another phone. This phone has been signed out for account security.",
  });
  const lastSeen = binding?.approved_last_seen_at ? new Date(binding.approved_last_seen_at).getTime() : 0;
  const concurrent = Number.isFinite(lastSeen) && lastSeen > 0 && (Date.now() - lastSeen) <= 120000;
  const switched = await admin.from("student_device_bindings").update({
    approved_device_hash: deviceHash, approved_device_label: deviceLabel, approved_platform: platform,
    approved_first_seen_at: now, approved_last_seen_at: now,
    pending_device_hash: null, pending_device_label: null, pending_platform: null, pending_requested_at: null, updated_at: now,
  }).eq("user_id", userId).select("user_id").maybeSingle();
  if (switched.error || !switched.data) return json({ error: "Could not switch the active phone. Please try again." }, 500);
  await admin.from("student_device_events").insert({
    user_id: userId, device_hash: deviceHash, device_label: deviceLabel, platform,
    event_type: concurrent ? "concurrent_device_detected" : "device_switched",
  });
  return json({
    allowed: true, device_switched: true, concurrent_device_detected: concurrent,
    message: concurrent
      ? "Multiple-device activity detected. This phone is now active and the previous phone will be signed out."
      : "Phone switched successfully. The previous phone will be signed out.",
  });
});