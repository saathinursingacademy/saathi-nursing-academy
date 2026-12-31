# Saathi Nursing Academy — Cloudflare R2 Migration Preparation

Status: preparation only. No Cloudflare resources have been created and no Supabase objects have been changed or deleted.
Target approach: gradual migration. Supabase remains authoritative during preparation and initial rollout.

## Safety invariants
- Never delete, rename, overwrite, or change access on Supabase Storage objects as part of preparation or copy.
- Never commit Cloudflare account IDs, API tokens, R2 access keys, secret keys, Supabase service-role keys, or private signing material.
- Keep R2 credentials only in Cloudflare Worker secrets / protected deployment secrets. Browser and Android clients must never receive R2 secret keys.
- No production read/write cutover until inventory, checksums, authorization, rollback, and web/Android tests pass.
- Supabase copies remain available for rollback; removal requires a separate explicit approval.

## Latest verified Supabase inventory
Project: `fejbejbzbbspxchvbfgg` (eu-west-1; ACTIVE_HEALTHY).
Inventory was queried from `storage.buckets` joined to `storage.objects` on 2026-12-31.

| Bucket | Public | Objects | Bytes | Configured max object |
|---|---:|---:|---:|---:|
| course-banners | yes | 22 | 42,285,844 | 5 MiB |
| course-content | no | 30 | 226,671,721 | 200 MiB |
| question-bank-images | no | 0 | 0 | 10 MiB |
| test-series-images | yes | 430 | 81,968,648 | 10 MiB |
| **Total** | mixed | **482** | **350,926,213** | — |

Approximate total: 334.6 MiB. This is an object inventory snapshot, not a backup or checksum verification. Re-run immediately before copying because files may change.

## Existing access model observed
Storage object policies currently include:
- course-banners: authenticated admin insert/update/delete; bucket is public, so public object reads are currently possible.
- course-content: authenticated admin insert/update/delete/select; student SELECT policy checks published course/chapter and either preview status or active unexpired enrollment.
- question-bank-images: authenticated admin insert/select/delete; bucket is private.
- test-series-images: authenticated admin insert/update/delete; bucket is public, so public object reads are currently possible.

Do not flatten these distinctions. In particular, paid course content must not become publicly readable. A Worker must validate the Supabase JWT and enforce the existing student entitlement rules server-side before issuing short-lived access or streaming protected files. Admin write operations must verify the trusted admin role from server-verified claims, not user-editable metadata.

## Proposed R2 layout
Create one private R2 bucket after the owner creates/authorizes the Cloudflare account:
`saathi-academy-files`

Preserve original bucket IDs as key prefixes:
- `course-banners/<original-object-name>`
- `course-content/<original-object-name>`
- `question-bank-images/<original-object-name>`
- `test-series-images/<original-object-name>`

Keep an explicit mapping/manifest containing source bucket, source object key, destination key, byte size, MIME type, cache metadata, checksum, copy status, and verification timestamp. Preserve original object keys exactly; do not rewrite database paths during the copy phase.

## Gradual rollout architecture
1. Supabase remains the identity, database, enrollment, payment, result, and initial file source of truth.
2. A Cloudflare Worker is the only trusted R2 gateway. It validates Supabase access tokens and authorization for each operation.
3. R2 bucket stays private. Do not expose S3 credentials to website JavaScript, Capacitor/Android assets, or GitHub.
4. For uploads, Worker issues short-lived, narrowly scoped upload authorization or handles multipart uploads; validate bucket-prefix allowlists, MIME type, size, and admin permissions.
5. For protected downloads, Worker checks course publication, preview flag, active enrollment, and course-specific validity before issuing a short-lived GET URL or streaming.
6. Public banner/test-image behavior must match current public access only for those intended objects. Use controlled delivery and suitable cache headers; do not make the entire R2 bucket public.
7. During transition, reads use R2 when a specific object has a verified migration status; otherwise fall back to the original Supabase URL. Never delete the source after a successful copy.
8. Route new writes to R2 only after the Worker and compatibility tests are ready. Avoid uncontrolled dual writes; use an idempotent write + verification strategy and a migration manifest.

## Migration phases and gates
### Phase A — account and infrastructure (not yet started)
- Owner creates Cloudflare account and enables R2 billing/payment setup if required by Cloudflare.
- Create private R2 bucket and Worker project only after the account is ready.
- Create scoped R2 credentials for the Worker/migration job; store as secrets, never in repository.
- Configure Worker environment variables for non-secret identifiers only; set secrets separately.
- Configure CORS for exact production website origins and required methods/headers only.

### Phase B — migration inventory and backup
- Re-query all buckets, object keys, metadata, MIME types, and sizes.
- Export a manifest and retain a protected copy.
- Check for duplicate keys, unusual metadata, zero-byte files, unsupported MIME types, and objects changed during migration.
- Ensure a recoverable Supabase backup/export exists. Do not treat R2 copy as the only backup.

### Phase C — copy-only dry run
- Copy objects from Supabase to R2 without altering source objects.
- Use multipart upload for large objects and retries with bounded backoff.
- Verify destination size and cryptographic checksum where source and destination APIs permit; record verification per object.
- Re-run copy idempotently for failed/mismatched objects.
- Keep all Supabase URLs and objects intact.

### Phase D — shadow reads and staged rollout
- Enable Worker read path for a small allowlisted set of objects/test users.
- Compare R2 and Supabase responses, MIME types, content lengths, caching, and access decisions.
- Test unauthenticated, authenticated non-enrolled, enrolled, expired enrollment, preview, and admin cases.
- Roll out by object prefix and then by user cohort. Keep immediate fallback to Supabase.

### Phase E — write cutover (separate approval required)
- Update admin uploads/replacements/deletions to Worker-mediated R2 operations only after staged tests pass.
- Update website and Android app consumers to resolve files through the compatibility layer.
- Verify 200 MiB course-content uploads, image uploads, banners, tests, and downloads on real devices.
- Monitor Worker errors, R2 operations, storage, egress, and failed authorization.
- Supabase remains read fallback and rollback source.

### Phase F — retirement (not authorized)
- No Supabase object deletion is included in this preparation or migration plan.
- Any future deletion proposal must include a complete verified manifest, backup confirmation, retention window, rollback assessment, and explicit owner approval.

## Acceptance checklist
- [ ] Cloudflare account created and owner confirms access.
- [ ] Private R2 bucket and Worker provisioned.
- [ ] Secrets stored only in Cloudflare secret store / protected CI secrets.
- [ ] 482-object baseline reconciled against fresh inventory.
- [ ] Every copied object has matching size and verified checksum.
- [ ] Existing public/private behavior preserved.
- [ ] Course preview, enrollment, expiry, and admin authorization tests pass.
- [ ] Website and Android app tests pass, including large uploads.
- [ ] Rollback to Supabase tested.
- [ ] Owner explicitly approves any production cutover.
- [ ] Supabase files retained unless separately approved for deletion.

## Current blockers / owner action
The Cloudflare account is new and has not yet been provisioned in this environment. The owner must create/sign in to Cloudflare and open the R2 dashboard. Do not paste API tokens, access keys, secret keys, or passwords into chat. When the account is ready, share only non-secret setup status (for example, “Cloudflare account ready; R2 dashboard opens”). Account ID can be entered directly into Cloudflare configuration when guided, but it is not necessary to post it here.
