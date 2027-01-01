# ImageKit Storage Integration Preparation

Status: preparation only. This document does not change production uploads, database rows, Supabase Storage, the website, or the Android app.

## Account endpoint
- ImageKit URL endpoint: https://ik.imagekit.io/saathinursingacademy/
- Intended region selected by account owner: Mumbai, India.
- Never commit ImageKit Private API Key, public key, or authentication secrets to Git.
- Configure the ImageKit Private API Key only as a server-side secret (preferably a Supabase Edge Function secret). Never expose it in browser JavaScript, HTML, APK assets, or public environment variables.

## Existing upload paths discovered
- Test-series inline question/option images: Supabase bucket `test-series-images` (currently public URLs).
- Question Bank image library: Supabase bucket `question-bank-images` (private; signed URLs).
- Test source PDFs/HTML: Supabase bucket `course-content` and `tests.source_file_path`.
- Course learning files: Supabase bucket `course-content`.
- Course banners: Supabase bucket `course-banners`.

## Proposed safe rollout
1. Keep all existing Supabase buckets, policies, objects, and URLs unchanged.
2. Add a server-side ImageKit upload endpoint using a Supabase Edge Function. Authenticate the admin using the existing Supabase JWT and verify the admin role server-side.
3. Upload only new test/question-bank image files to ImageKit during the first pilot. Do not move test source PDFs or course-content files in the first pilot.
4. Store ImageKit file identifiers/paths in the relevant database records with an explicit provider marker. Do not store secrets.
5. For private Question Bank images, issue short-lived signed delivery URLs only after the existing admin/student authorization checks. Never make paid/private question papers publicly accessible.
6. Keep Supabase as fallback and preserve old records/URLs. Add rollback by disabling ImageKit writes; old Supabase reads must continue.
7. Test admin upload, image preview, edit/delete, student visibility, unauthorized access, Android WebView rendering, and bandwidth/storage behavior before any production rollout.
8. Only after successful tests and explicit approval, consider moving PDF question papers. Verify ImageKit file-size limits, plan limits, PDF delivery behavior, and access controls first.

## Free-plan safeguards
- Treat the dashboard's current free-plan quotas and file-size limits as authoritative; re-check them before implementation and before go-live.
- Monitor storage and monthly bandwidth. Do not promise unlimited free usage.
- Do not migrate existing files or change the live app merely because the endpoint exists.

## Current state
- Branch created for preparation: `feature/imagekit-storage-preparation`.
- No ImageKit API key has been configured.
- No ImageKit upload has been performed by the application.
- No production or Supabase changes have been made.
