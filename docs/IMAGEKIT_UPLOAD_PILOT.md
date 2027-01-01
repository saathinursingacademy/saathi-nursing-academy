# ImageKit test-image upload pilot

## Scope
This branch adds a server-side Supabase Edge Function at `supabase/functions/imagekit-upload/index.ts`.

The function is intentionally limited to **new public test-series images** in the ImageKit folder `/test-series-images`. It does not migrate existing Supabase files, alter question-bank private-image handling, upload PDFs, write database rows, or change the website/app.

## Security
- Requires a signed-in Supabase user and checks `user.app_metadata.role === "admin"`.
- Supabase Edge Function JWT verification must remain enabled.
- ImageKit Private API Key is read only from the server-side `IMAGEKIT_PRIVATE_KEY` environment secret.
- Private key is never returned to the browser or stored in this repository.
- Accepts JPG, PNG, WEBP, and GIF only; max 20 MiB per image.
- Uses a fixed ImageKit folder and unique filenames; it does not accept a caller-supplied folder.
- ImageKit files are public to preserve the current visibility model of `test-series-images`. This function must not be reused for private question-bank assets.

## Required server secrets
Set `IMAGEKIT_PRIVATE_KEY` in Supabase Dashboard > Edge Functions > Secrets. Do not put it in GitHub, browser code, APK assets, or chat.

The configured endpoint is `https://ik.imagekit.io/saathinursingacademy`. The endpoint is not required by this upload handler because ImageKit's Upload API returns the final delivery URL; it will be used by client delivery code in a later phase.

## Not yet deployed
This is source code on a feature branch only. It has **not** been deployed to Supabase and is not connected to the admin UI. No production storage, database, or live site changes have been made.

## Required verification before any rollout
1. Set the secret securely in the intended Supabase environment.
2. Deploy the function to an isolated/test Supabase environment first (not production).
3. Verify unauthenticated requests are rejected (401), non-admin requests are rejected (403), unsupported/oversized files are rejected, and admin uploads return a valid ImageKit file ID/path/URL.
4. Connect only the test-series inline-image upload path in a separate UI change, preserving Supabase reads and fallback.
5. Test upload, preview, edit, delete, student visibility, Android WebView, and quota/bandwidth behavior.
6. Do not switch question-bank private images or PDFs until their authorization/delivery design is separately implemented and tested.
