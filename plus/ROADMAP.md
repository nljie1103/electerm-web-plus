# Electerm Web Plus — development contract

Independent derivative of MIT-licensed electerm/electerm-web. Preserve original
license and history. Upstream baseline: 81eabce8ec2cc95ea85aa089fd125169db4bca5f (6.0.6).
Main is development, not a production release. No new upstream PRs.

## Non-negotiable
- Default single-user mode, optional multi-user mode; preserve upstream features and UI.
- All normal security settings accessible in native UI, persisted on mounted volume.
- Environment variables for bootstrap and documented emergency recovery only.
- Enable multi-user only after every access path is audited; unknown interfaces denied
  to restricted users. No cosmetic-only security controls. No public registration initially.
- Never deliver shared SSH credentials to unauthorized browser clients. Resolve
  authorized bookmark ID server-side, do not trust client-supplied host/credentials.
- Preserve original license and use upstream libraries; maintain small adapter surface.
- No secrets committed, no production changes, no untested stable image/tag.

## Implementation order
1. [x] Independent repository, upstream history, inherited CAPTCHA/MFA baseline.
2. [ ] CI full build, unit/browser tests, Docker amd64/arm64 and upgrade tests; upstream
   version comparison and candidate branch review, no automatic stable release.
3. [ ] Separate durable security store, atomic updates, server-only encryption key,
   authenticated settings API with session authorization and safe rollback; native UI.
4. [ ] Multi-user identity (Argon2id), session ownership, resource ACL via Casbin,
   isolated personal data, server-side credentials, revocation of live connections,
   audit events. Default OFF and inaccessible until HTTP/WS/RPC/SFTP/MCP boundaries
   are fully protected. Consider isolated upstream worker processes for restricted users
   if global state cannot be securely scoped. Do not grant local shell, arbitrary
   fetch, filesystem or plugin execution to restricted users.
5. [ ] CAPTCHA adapters: keep raster text; official Tianai Java service as optional
   internal Compose service (slider, rotate, concat, word click, randomized selection);
   Tencent Cloud official SDK and GeeTest v4 official integration, verify tickets
   server-side and bind to single-use login attempt. No third-party scripts in
   authenticated terminal UI. Provider outages fail closed, recovery via host CLI.
6. [ ] SMTP setup/test, per-user email enrollment, OTPAuth QR enrollment + recovery
   codes, session management, mandatory MFA policy. Never expose secrets in settings GET.
7. [ ] Multi-user roles: admin, operator, connect-only, viewer, custom roles and
   per-bookmark/group permissions; deny secrets/export unless explicitly authorized.
   SSH command rights depend on target OS account; UI SFTP restrictions are not
   OS security. Distinguish read-only session vs read-only bookmark.
8. [ ] Independent Docker compose, persistent volumes, upgrade/rollback documentation,
   full security and compatibility review; release only if all gates pass.

## Current verified baseline
Inherited commit a3f902f: local character CAPTCHA (captcha-canvas), slider renderer
(node-puzzle), OTPAuth, Nodemailer; 23 focused tests passed previously. This is
environment-configured single-user MFA; the planned native settings, multi-user,
Tianai and cloud providers are NOT implemented. Existing high advisories reported
for nanoid/tar/ws; review fixes separately. Full build, SMTP real delivery, cross-arch
Docker, browser E2E not yet verified. Disk space on development machine is limited.
Record actual changes/tests/blockers in subsequent commits or this file.

CI workflow templates are in plus/ci; GitHub credential lacks workflow scope.
Move them into .github/workflows with authorized credentials before claiming CI runs.

- Casbin 5.51.1 exact-resource role/user policy adapter implemented and tested;
  no runtime integration or multi-user switch yet.

- Added separate SQLite settings store with AES-256-GCM, private key/database
  paths, transactional revision checks and redacted public settings. This is a
  storage foundation only: no HTTP route, startup overlay or UI wired yet.
  Keep the key and database together in protected backups; encryption does not
  protect against compromise of the service account that can read both.

- Added Tencent official Node.js CAPTCHA SDK 4.1.347 adapter and GeeTest v4
  HTTPS server validation adapter. Unit tests cover correct request shape,
  strict success codes, outage rejection, fallback tickets and public config
  without secrets. SDK initialization is tested locally; no real provider
  keys or external verification requests used. Not wired to login, no browser
  SDK integration yet; caller must enforce single-use challenges and rate
  limits, and use trusted server-derived IP for Tencent.
  Official docs: https://cloud.tencent.com/document/product/1110/36926
  and https://docs.geetest.com/gt4/deploy/server/

- Cloud CAPTCHA adapters now participate in the login endpoint with origin/IP-bound
  expiring challenges, bounded verification concurrency and one-use proof cache.
  Official browser SDKs load inside an opaque-origin sandboxed iframe (no access
  to the parent terminal or password form); commercial credentials remain server-side.
  Experimental env-only mode, not yet UI-configurable. Real keys and provider
  domain/iframe compatibility must be tested before enabling in production.
- 96jiuliu/agent: installed the complete dependency tree with Node 24 for snapshot
  764b71f, Vite production build completed. Full test run: 167 passed, 1 MCP SSE
  test timed out; isolated retest also timed out. Investigate independently.
  leonjay1103/1: upstream Tianai source 8b3dcaf checked out; Java 21 and Docker
  available. Test machines receive source-only patches, no GitHub credentials.

- Startup now loads opt-in PLUS_SECURITY_DIR settings before browser authentication
  initialization, validates effective MFA configuration before applying it, and
  rejects corrupt stores. Host-only PLUS_SECURITY_RECOVERY=1 bypasses the overlay
  for emergency recovery using the environment configuration. No settings API
  or UI yet. Restart is required; back up the database and key together.

- Added opt-in read-only GET /api/plus/security-settings with mandatory
  authenticated single-user session, no-store, redacted persisted settings,
  running/saved revision and restart indicator. Disabled in recovery mode.
  No write endpoint until step-up authentication and safe configuration
  validation are implemented. Fixed settings newline validation and redacted
  Tencent SecretId. Focused regression: 41 passed, zero failed; lint passed.
  Full build and full suite not rerun this round.

- Corrected the double-escaped newline regex (previous fix was incomplete).
  Store now supports synchronous effective-configuration validation inside
  the revision-checked transaction, before encryption and commit. Tests
  demonstrate actual CR/LF/NUL rejection, ordinary letters/backslashes,
  merged settings validation and rollback without revision changes.
  Focused regression 43/43 passed, Standard lint passed. This hook is not
  yet connected to a write API; management remains read-only pending step-up.

- Added one-use fresh-management middleware: successful full login grants a
  two-minute sensitive-operation window, bound to session and origin; ordinary
  activity cannot renew it. Anonymous mode is denied. Re-login rotates the
  session. No production write route yet; UI must explicitly request re-login
  and handle consumed authorization. Focused regression 45/45, lint passed.

- Replaced ambiguous escaped regex and test literals with explicit character
  codes (NUL=0, LF=10, CR=13, backslash=92). Actual control characters now
  tested; 45/45 focused regression passed, Standard passed. No write API yet.

- Added PUT /api/plus/security-settings, JSON-only, authenticated and protected
  by one-use fresh full login and origin checks. Validates merged settings
  against the original bootstrap environment inside the revision transaction;
  invalid updates return 400, stale revisions 409, storage errors 503. Response
  contains revision metadata only. Existing running policy remains unchanged
  until restart. Focused tests 45/45 passed; changed-file Standard lint passed.
  Provider delivery/enrollment verification, explicit rollback UI, browser UI,
  full build and full suite remain pending. Failed write attempts consume the
  fresh authorization; re-login before retrying. Recovery remains host-only.

- Added encrypted single-generation settings history and explicit restore API
  POST /api/plus/security-settings/restore with JSON revision, fresh login,
  origin checks, monotonic revision and effective validation in the same
  transaction. Restore swaps the current and previous values; no automatic
  rollback or live policy changes. Existing installations gain history on
  their next save. Focused regression 47/47 and changed-file lint passed.
  External provider verification and UI remain pending.

- Added isolated account-store foundation using pinned @node-rs/argon2 2.2.2
  (Argon2id, 19 MiB, two passes), private SQLite, unique normalized names,
  password reset, disabling and monotonic account versions. Verification
  rechecks account status/version after asynchronous hashing; hash concurrency
  is bounded per store instance. Account mutations and minimal audit entries
  commit atomically. No account HTTP API or login integration, no live session
  revocation yet; multi-user remains inaccessible. Focused tests 50/50 passed.
  Tested on Node 22 with existing native dependency; clean Node 24 install
  and cross-architecture build remain required.

- Added internal SSH credential vault (private SQLite and AES-256-GCM key,
  authenticated resource/owner/revision binding, host-only provisioning,
  revision-checked update/delete, retired IDs cannot be reused).
  Resolving credentials requires a current account version and explicit Casbin
  resource:connect permission; checks account again after async authorization.
  Audit events contain IDs and operation names only. No browser routes or
  SSH dispatcher integration yet; never serialize resolved secrets to clients.
  Focused regression 53/53 passed. Policy refresh/revocation must be integrated
  before live multi-user operation. Key and DB require protected backups.

- Added private SQLite policy snapshots with atomic revision and audit updates.
  Casbin is rebuilt before a commit; checks refresh across store handles and
  deny on stale policy revision or inactive/stale account version. Integration
  test uses actual account, policy and vault stores: grants resolve credentials,
  revoked grants and disabled accounts deny. No role-management browser API or
  upstream dispatcher wiring yet. Focused regression 54/54 passed.

- Added initial native React/Ant Design security settings dialog, visible only
  for authenticated opt-in installations outside recovery mode. Read saved
  overrides, select explicit changes, replace/clear secret fields without
  revealing saved values, show saved/running revision, save/restore and sign
  out for fresh login. Drafts stay in memory and are cleared on write attempts
  or close. GET now reports whether a previous revision exists. Warning:
  external services and TOTP enrollment remain unverified; keep host recovery
  access. Focused API/security tests 54/54 and JSX transform/changed-file lint
  passed. Full Vite build and interactive browser validation pending.

- Added OTPAuth QR enrollment in the settings dialog (locally generated
  160-bit secret, QR rendered locally by Ant Design). Enabling TOTP or
  replacing an enabled secret via PUT now requires a valid current code for
  the prospective secret, checked inside the settings transaction. No proof
  or secret appears in GET. Historical restore and host bootstrap retain
  their explicit recovery semantics. API tests exercise missing proof and
  successful enrollment; focused 54/54, JSX transform and lint passed.
  Browser scan/interaction and recovery codes still need validation/development.

- Added single-user TOTP recovery codes: fresh full sign-in required to
  generate ten 128-bit codes for the running configuration, no pending
  restart permitted. Only domain-separated hashes are stored, one-time
  use is an atomic delete, and changing/restoring TOTP settings invalidates
  the set. Codes replace TOTP only, not password, CAPTCHA or email. UI shows
  codes once and accepts them at login; GET exposes unused count only.
  HTTP/SQLite integration test verifies replay rejection, email factor,
  one-time display, revocation and restore behavior. Focused 55/55 passed;
  changed-file lint passed. Browser and production build not yet validated.

- Added authenticated saved-revision SMTP test endpoint and native dialog
  action. Reuses the production Nodemailer transport settings (TLS required,
  fixed configured recipient, file/URL access disabled, timeout limits).
  Fresh full login, revision check and one test/minute with one in-flight
  send. Transport acceptance is not delivery confirmation; verify receipt
  before restart. Unit/HTTP tests use a mock transport and no live credentials.
  Focused 57/57 passed, changed-file lint passed. Per-user email enrollment
  remains blocked on end-to-end multi-user identity integration.

- Integrated bounded single-user security audit (10,000 recent entries):
  transactionally records configuration save/restore and recovery-code
  generation/consumption, records successful login/logout, throttled failed
  login samples, and SMTP test start/outcome. Authenticated paged read API
  and recent-event UI; no credentials, codes, request bodies or session IDs
  in audit rows. Login with configured audit fails closed on storage failure;
  logout still revokes. Not tamper-proof against the service/host account.
  Added explicit startup gate refusing PLUS_MULTI_USER enablement while
  upstream process-global dispatchers are not isolated.

- Added Tianai official Java 1.5.6 sidecar (Maven/Java 21) and locally
  bundled official web SDK built from 8b3dcafda7e8333b5692ec720799c534d40226eb.
  The Java bridge uses a private bearer-protected service, bounded requests,
  one-use challenges, and official ImageCaptchaApplication matching.
  Electerm binds the upstream ID to its own origin/peer-bound login challenge,
  never trusts the SDK's callback, and rejects provider outages. Five types
  generate successfully in the actual Java service. Production Chromium
  rendered slider, rotation, concat and word click with the official SDK and
  rejected invalid/replayed proofs. POW requires WebAssembly in its local
  isolated frame; live proof test must be verified before full acceptance.
  Host-only service URL/token; type selectable in security settings.
  Focused tests 63/63, Java 21 Maven and Node 24 Vite builds passed.

- v6.0.6-plus.24: Tencent and GeeTest synchronous credential validation,
  exact proof fields, control-character rejection, bounded SDK initialization
  and stale callback protection. Added staged CAPTCHA end-to-end test UI/API
  for all three official providers, with fresh login, saved revision,
  session binding and one-use verification; no login-policy mutation.
  Actual official Tencent/GeeTest scripts returned HTTP 200; live provider
  verification remains contingent on real application credentials/domain.
  Tianai POW WebAssembly compatibility verified in Chromium: official proof
  accepted by the actual Java service and production Electerm login succeeded.
  Focused regression 67/67 passed. Cloud provider tests use fixture adapters,
  not live production credentials.

- v6.0.6-plus.25: multi-select CAPTCHA_TYPE (comma-separated), exact
  provider proof set, all-required verification with atomic challenge
  consumption, legacy single-provider compatibility, shared login/settings
  challenge rendering and saved-config testing. Added Cloudflare Turnstile
  official widget/Siteverify, hostname/action/cdata binding, encrypted
  secret storage and rejection of official dummy keys in live configuration.
  Chromium confirmed opaque-origin Turnstile fails with SecurityError;
  the opt-in Turnstile frame must be same-origin and trusted, not a security
  boundary. Official dummy widget and Siteverify passed separately in a
  browser harness, but real hostname/action/cdata acceptance requires actual
  Cloudflare credentials. Focused regression 70/70 passed.

- v6.0.6-plus.26: nested Tianai type selection, server-side random or
  all-required subtype batches with independent proof keys; legacy single
  type kept. Second factors independently enabled and all (default) or
  any when both enabled; any mode sends email only on request against a
  pending login, leaving TOTP usable without SMTP delivery. Native settings
  shows nested controls and effective saved/host policy. JSON limit enlarged
  to 384 KiB only on CAPTCHA submission routes. Four new targeted policy
  tests and existing regression 74/74 pass; changed JSX transforms passed.
  Real browser/Java multi-subtype and live SMTP validation remain pending.

- v6.0.6-plus.27: removed captcha-canvas, node-puzzle, @napi-rs/canvas
  and their unused transitive native rendering dependencies. No old image/
  slider compatibility: invalid configuration fails closed. Added official
  ALTCHA widget 3.8.0 and altcha-lib 2.10.0, signed per-batch server-held
  challenges, bounded PBKDF2 work, strict solution verification, expiry and
  one-use login binding. Added hCaptcha official widget/Siteverify with
  expected sitekey, server-only encrypted secret and test-key rejection.
  Preserved provider combinations, Tianai subtypes and MFA policies.
  hCaptcha same-origin frame is not a security boundary. Targeted tests
  72/72 on Node 22 and Node 24; actual ALTCHA solver/login and malformed,
  cross-challenge and replay rejection passed; Node 24 production build
  passed on existing dependency tree. Browser smoke attempt could not
  complete due to verification machine tool errors; hCaptcha real credentials
  and domain acceptance are pending. npm audit reports seven existing
  production dependency findings, none attributed to the new ALTCHA packages.

- v6.0.6-plus.28: final planned CAPTCHA provider, Google reCAPTCHA
  Enterprise checkbox and official v1 CreateAssessment REST integration.
  API key in private request header and encrypted settings, exact hostname
  and LOGIN action, configurable risk threshold (0.5 default), one-use
  batch/token handling and fail-closed quota/network errors. No legacy
  SiteVerify or new third-party dependency. Google script HTTP 200.
  Targeted tests 76/76 on Node 22 and Node 24, production Vite build passed.
  Actual Google credentials and deployment domain/browser acceptance remain
  pending; same-origin widget frame is a trust decision, not isolation.
  No additional CAPTCHA providers planned.

- v6.0.6-plus.29: restore one optional lightweight local character CAPTCHA
  per user request, with exact captcha-canvas 3.4.0 and skia-canvas 4.0.2
  override (no legacy 3.x engine or old slider dependencies). Server
  generates five random unambiguous characters, returns bounded 200x64
  PNG, verifies case-insensitively and consumes the existing origin/peer
  bound two-minute challenge. Enabled only when selected, combines with
  all seven existing providers; no external image/font/URL input.
  Node 22 and Node 24 targeted tests 80/80, production build passed.
  npm audit still reports the seven pre-existing findings and none for
  the new rendering packages. Linux x64 glibc tested; browser interaction,
  ARM64/musl deployment and long-running stress acceptance remain pending.

## v6.0.6-plus.35

- Remove the separate two-minute, one-operation management authorization and in-page reauthentication flow. All settings, tests, credential viewing and recovery-code operations use the valid administrator session and origin checks. New email/TOTP enrollment proofs, rate limits, audit and immediate policy activation are retained. Earlier entries describe historical behavior.

## v6.0.6-plus.54 — Multi-user preparation resumes

- Existing authenticated administrator can provision up to 1024 accounts in
  Login security → Multi-user account management; native UI and protected
  JSON APIs support listing, creating, disabling/enabling and password reset.
  Account versions and audit updates remain transactional. No public
  registration, no password hash returned, no automatic resource grants.
  New accounts cannot authenticate to the existing single-user workspace.
- Internal account session registry binds sessions to account versions and
  origins, checks exact resource permissions and session-owned handle IDs,
  denies unknown operations, and exposes account/global revocation and
  handle-close callbacks. It is not yet wired to the upstream HTTP/WS/RPC
  dispatchers. Expiry and permission checks are performed on registry
  access; runtime scheduled cleanup and live connection integration remain
  required before multi-user activation.
- Next gate: server-owned bookmark inventory, role and per-resource grant
  editor, isolated restricted SSH/SFTP dispatcher with session-scoped
  handles, server-side vault resolution, host-key validation, login/MFA
  integration, exhaustive denial tests for HTTP/WS/RPC/MCP/local execution.
  Keep PLUS_MULTI_USER startup gate closed until all are audited.
- Focused regression 118/118 and production Vite build passed. Isolated
  Chromium reached native administrator account creation and persisted
  listing; complete UI interaction test was not finished. HTTP integration
  tests verified creation, reset, disable/enable, unauthorized and
  cross-origin rejection, and restricted account login denial.

## v6.0.6-plus.55 — Shared SSH inventory and per-resource roles

- Existing administrator can create, replace and retire separate shared SSH
  resources from the native account-management panel. The new resource
  inventory is intentionally separate from upstream personal bookmarks.
  Stored credentials remain encrypted in the existing vault, catalog reads
  expose only explicit metadata, and managed resources require a trusted
  SHA256 host key fingerprint. Password or private-key authentication can
  be provisioned; edits require re-entering credentials. To avoid carrying
  authorizations over to a replacement host, revoke all grants before
  updating or retiring a resource.
- Per-server assignments compile viewer, connect, operator and custom presets
  to exact Casbin user/resource/action grants. No default grants. Operator
  currently means terminal and SFTP access, not bookmark management or admin.
  Custom grants enforce view/connect/list dependencies; local shell, arbitrary
  network fetch, export, credential reading, user and security administration
  cannot be granted through this interface. Host-provisioned inherited roles
  remain untouched. Policy and resource revision conflicts fail closed.
- HTTP/SQLite/Casbin tests confirm authorization, revocation, stale revision
  rejection, encrypted persistence and metadata-only responses. Native
  Chromium created a shared SSH resource and assigned connect-only access;
  a separate database check confirmed the persisted grant and denied upload.
  Focused regression 120/120 and production Vite build passed.
- Still gated: independent login/MFA, restricted SSH/SFTP runtime including
  actual host-key checking, active connection revocation, personal workspace
  and per-group/global role administration, resource editor delegation and
  cross-boundary acceptance. No new account can enter the existing upstream
  workspace. SSH/SFTP ACLs are not a replacement for remote OS permissions.

## v6.0.6-plus.56 — Independent user management navigation

- Add a native TeamOutlined sidebar entry and a matching settings tab,
  guarded by the existing authenticated settings availability. Both open
  the same independent user management panel; keyboard activation, active
  state and mobile content navigation use the existing native adapter.
- Move the existing account and shared-resource management components out
  of Login security. Preserve all endpoints and stored data. The multi-user
  runtime switch is explicitly disabled until isolation is implemented.
- Apply the navigation patch on fresh upstream UI copies using exact
  anchors. Focused regression 120/120 and production Vite build passed.
  Interactive browser acceptance remains pending.

## v6.0.6-plus.57 — Authorize original SSH bookmarks

- Read the upstream bookmarks and bookmarkGroups tables through the existing
  dbAction adapter. Do not copy passwords, private keys or connection settings
  to a second resource inventory. Only an authenticated administrator can
  retrieve the explicit SSH metadata projection and prepare grants.
- Select a user and existing bookmarks, including nested group selections,
  then batch-apply exact Casbin grants (up to 256 per save). A group selection
  is a snapshot of its current membership, not an automatic future grant.
  Non-SSH and local bookmarks are excluded. No original data is mutated.
- Grant IDs include a private-keyed content fingerprint of the complete stored
  bookmark document and its original ID. Changed content cannot inherit the
  grant for the previous version; stale grants can be cleared explicitly.
  This is preparation, not a runtime identity boundary: deletion/recreation
  or restoring identical content must also be handled by mutation/generation
  hooks before multi-user login can be enabled.
- Keep the old vault-backed inventory and grants intact. Display legacy
  resources only when present; no new legacy resource creation from the UI.
- Independent username/password sign-in and server-side runtime filtering,
  host-key checking, connection revocation, resource editing permissions and
  per-user MFA still require implementation. The existing single-user login
  remains unchanged, and the multi-user startup guard remains active.
- 122/122 focused tests pass, including real upstream SQLite fixture
  reads/writes, HTTP authentication, Casbin batch assignment, secret redaction,
  stale revisions, and isolation between users. Existing CAPTCHA timing test
  now uses a fixed clock (no production TTL changes). Vite build passed.

## v6.0.6-plus.58 — Restricted multi-user workspace

- Real default-off, durable multi-user toggle in the native administrator
  settings. Existing administrator login and original upstream workspace
  remain unchanged. The separate /member application uses username/password,
  configured CAPTCHA (no IP-whitelist bypass), independent HttpOnly
  SameSite=Strict cookies and optional personal TOTP. If administrator
  email/TOTP verification is enabled, each member must have an independently
  enrolled TOTP; the administrator's second factor is never shared.
- Ordinary accounts cannot use the original administrator HTTP/WS/RPC
  dispatchers, and cannot enter the member application in a browser with a
  valid administrator session. Mode/security policy changes revoke member
  sessions. Password/status revisions invalidate account sessions.
- Existing SSH bookmarks/groups are projected through exact Casbin grants.
  Restricted direct SSH connections use stored credentials on the server
  and require a known host key already trusted by the administrator.
  Terminal and SFTP-only capabilities are independent; file browsing,
  downloading, uploading and deletion each require explicit permission.
  File transfers are limited to 1 MiB and uploads do not overwrite.
- Native bookmark creation is separately delegated and places new bookmarks
  into a per-user group in the original database. Bookmark editor and custom
  update/delete actions use an atomic SQLite compare-and-swap guard. Existing
  credentials never migrate to a changed endpoint. Editing replaces the
  bookmark revision and revokes other users' old grants. Custom DB adapters
  without atomic write support remain read/connect-only. Native bookmark
  writes generate server-owned revisions so old grants cannot resurrect via
  delete/reinsert through native application APIs.
- A PLUS_KNOWN_HOSTS_PATH absolute path may be used to persist shared
  administrator-approved host keys across container replacements. The normal
  default stays ~/.ssh/known_hosts.
- 176/176 focused tests passed (real HTTP, SQLite, Casbin, TOTP, mutation
  checks and simulated SSH transport), production Vite build passed.
  Actual Chromium member login and rendering of authorized book inventory
  passed in the isolated fixture container. Real remote SSH/SFTP integration
  has not been independently validated; the transport tests use a double.
  Supported connections are direct password/private-key SSH only; proxy
  commands, key files, profiles, certificates, hops, agent forwarding,
  non-SSH protocols and unrestricted native administrator features remain
  unavailable to members. The original PLUS_MULTI_USER startup guard still
  protects the upstream process-global runtime.

## v6.0.6-plus.59 — Member login diagnostics and autofill

- Read username and password from the submitted native form, not cached
  React input state. Trim username whitespace only; passwords stay exact.
- Return bounded failure categories for invalid CAPTCHA receipts, invalid
  credentials (including inactive/nonexistent accounts), invalid TOTP, and
  expired second-factor challenges. Log only the fixed failure category.
  Existing rate limits, CAPTCHA consumption, and MFA checks stay in place.
- Combined hCaptcha/reCAPTCHA fixture tests verify success, wrong password
  and receipt replay rejection. 177 focused regression tests and Vite build
  passed. Isolated Chromium verified native DOM-only autofill success and
  the wrong-password diagnostic; live account passwords were not inspected
  or reset. Actual production failure category remains to be confirmed on
  the next user sign-in.

## v6.0.6-plus.60 — Native Electerm member workspace preview

- Add an optional /member/native entry from the existing member workspace.
  It renders the same upstream index and native Electerm renderer as the
  administrator; no new theme, settings, or terminal renderer is built.
- The common-channel adapter handles explicitly supported operations through
  authenticated member HTTP endpoints, never the global administrator RPC.
  Personal SQLite profiles persist upstream-format themes, configuration,
  quick commands, triggers and histories under the authenticated account ID.
  Native bookmarks and nested groups are projected from current ACLs, with
  credentials omitted and shared writes denied in the preview. Original
  server and admin data are not modified. Renderer browser state is transient
  in this preview rather than loading existing administrator tab snapshots.
- Native SSH UI bridge resolves the current authorized bookmark ID and uses
  the existing restricted member transport. Direct remote SSH with the native
  bridge has not yet been validated end-to-end. Native SFTP, AI provider
  requests, widget execution, global network/filesystem operations and
  delegated native bookmark mutations are not enabled in this preview.
  Existing /member remains usable as a compatibility workspace.
- 178 focused tests passed. Actual Chromium loaded the upstream renderer,
  saw the assigned bookmark and both default themes, rejected admin access,
  changed the native store theme to defaultLight, and retained it after
  reload (body background RGB 237,237,237). The test used an isolated database.
  All personal-data/ACL tests use synthetic accounts. Native SSH and SFTP,
  AI capability isolation, and a unified native login require further
  acceptance before the compatibility renderer can be retired.

## v6.0.6-plus.61 — Shared login IP whitelist

- Members now use the live administrator whitelist and trusted IP resolver.
  Matching IPs skip CAPTCHA and second-factor login challenges, but still
  require the member's own valid account credentials; other IPs retain the
  original verification policy. Enrollment and management permissions are
  unchanged.
- Member sessions issued through the whitelist bind to the exact verified
  client IP. Each protected member HTTP operation checks the binding and
  revokes the session and attached resources on mismatch. Policy changes
  continue to revoke member sessions. Whitelist sign-ins are audited.
- Added a real HTTP regression test for trusted-proxy header validation,
  wrong passwords, CAPTCHA/TOTP requirements outside the whitelist,
  IP changes, policy disabling and audit recording. All 260 Node unit tests
  passed; no live user credentials were used.

## v6.0.6-plus.62 — Native SSH algorithm editor compatibility

- Replace the empty member SSH algorithm response with the upstream backend's
  actual supported/default algorithm sets through authenticated member RPC.
- Explicitly warn and prevent unsupported native bookmark form mutations and
  connection tests instead of showing misleading successful saves.
  Authorized writes remain available in the compatibility workspace.
- Four focused tests and a production Vite build passed on the development
  machine; browser acceptance and public deployment were not yet verified
  when its connector became unavailable.

## v6.0.6-plus.63 — Independent member SFTP and delegated native bookmark editing

- Add a separate SFTP connection entry for users with browse permission.
  It opens only the SSH SFTP subsystem, without requiring a remote shell.
  Existing per-operation grants and trusted host-key validation remain
  mandatory. SSH-only roles do not gain SFTP rights automatically.
- Native bookmark forms expose only supported basic connection fields to
  users with edit permission. Saving uses the existing atomic,
  authorization-checked member mutation endpoint; no shared database RPC
  is exposed. Users without edit grants see a permission notice instead
  of editable controls. Unsupported group, duplicate, import and creation
  controls are withheld from the native preview.
- Browser acceptance with synthetic accounts confirmed unauthorized
  editing is blocked (including direct HTTP requests) and an authorized
  native form save persists to the original SQLite database.
- Real loopback SSH/SFTP protocol integration confirmed separate
  subsystem connections, directory listing, downloads, non-overwriting
  uploads, deletion and repeated operations when the remote shell is
  refused. 261 Node tests and production Vite build passed.

## v6.0.6-plus.64 — Native view-only bookmark interaction

- Project the actual authorized SSH and SFTP capabilities into the native
  bookmark list. View-only bookmarks show a visible localized badge and
  disabled cursor/interaction, and are not selectable in bulk connect.
- Guard single click, double click, keyboard activation, central bookmark
  opening and group/bulk connection; keep existing server ACL enforcement.
  Administrator behavior is unchanged. SFTP-only bookmarks remain labeled
  SFTP and cannot start an unsupported native SSH session.
- Chromium acceptance with synthetic viewer and connect accounts verified
  the visible badge, no terminal tabs or requests from blocked activation,
  HTTP 403 for direct connection attempts, and restored interactivity
  after permission is granted and the renderer is refreshed.
- 262 Node tests and production Vite build passed.

## v6.0.6-plus.65 — First independent audit remediation

- PLUS-001/002: strict port-specific known_hosts lookup; revoked keys win
  regardless of record order. Hashed IPv6 and wildcard/negative patterns tested.
- PLUS-003/004: preserve administrator SSH and SFTP switches on delegated
  edits; distinguish migrated editor grants from revoked other-user grants.
  Keep conservative resource-version rotation and require reauthorization.
- PLUS-005: normalize personal settings by field type and range on read and
  write, validate theme/language, and allow users to reset only their own settings.
- PLUS-006: activate read-only GitHub Actions checks and upstream monitoring,
  propagate build failures, and add Chromium + real loopback SSH smoke tests.
- PLUS-007: anchor relative renderer assets to the configured base path.
- R-01/02: document the persistent known_hosts path and decode legacy stored
  passwords on the server; normalize legacy password encoding on authorized edits.
- R-03/05: preserve final shell output once after graceful closure, with fresh
  ACL, revision and session checks; cap connections per account across sessions;
  enforce a 20-second connection deadline and 120-second idle handle lease.
- R-04: administrator widget assets require scoped revocable session tickets;
  redact ticket paths from logs, disable caching, sandbox SVG/XML, protect private
  bookmark icons, and retain personal-profile owner isolation.
- Linux x86_64: 265 Node tests passed, including actual SFTP protocol coverage.
  Production build and Chromium smoke passed on both / and /electerm, including
  actual legacy-password SSH login/input, final output, viewer restrictions,
  cross-account rejection, administrator renderer and sandboxed widget assets.
- Development prerelease: native member SFTP, AI, widget integration, advanced
  settings, and native creation/deletion remain incomplete; full commercial MFA,
  other architectures and production load testing are not certified.

## v6.0.6-plus.66 — Production audit remediation

- PROD-001/002: update ws to 7.5.14, tar to 8.1.4, nanoid and related
  dependencies; production npm audit reports zero findings. Full audit
  reports 11 moderate development dependency entries, no high/critical.
- PROD-003: shared UTF-8 byte-bounded chunking for both member renderers;
  real Chromium long mixed-Unicode paste preserved by loopback SSH.
- PROD-004: native bookmark, group and permission writes commit in the
  same SQLite attached-database rollback-journal transaction; a policy
  audit insert failure rolls back both stores. Require same filesystem
  and DELETE journal mode; reject incompatible storage.
- PROD-005: bounded authentication queue, retained hash concurrency,
  per-account/source limits and retry response; configurable connection
  limits. Short isolated 100-account tests succeeded with a configured
  100-connection limit (default remains 64).
- PROD-006: private native SQLite directories/files and opt-in authenticated
  AES-256-GCM storage of bookmarks/profiles; fresh Docker defaults to
  encryption. Existing encrypted rows require matching key. Legacy
  deployment migration requires a complete cold backup.
- PROD-007: reproducible source-based Docker/Compose, non-root execution,
  liveness endpoint, restart policy, graceful stop and deployment/recovery
  instructions. Linux x86_64 image build and startup verified.
- 268 Node tests and root/subpath real browser tests passed. No claim of
  full production certification: additional archive compatibility and
  full encrypted backup/restore testing remain incomplete, as do long
  soak, ARM64, live commercial MFA, native feature parity and HA.

## v6.0.6-plus.67 — Selective connection revocation and dependency maintenance

- Revalidate live SSH/SFTP handles against current grants instead of invalidating every handle on a global policy revision. Revoke only affected handles; account disable, password changes and global security changes retain their session revocation behavior.
- Verify resource identity and active capabilities, including in-flight file operations. Fail closed if authorization cannot be established consistently.
- Replace obsolete build utilities with Node.js filesystem/process APIs; use ESLint and neostandard. Full and production npm audits report zero findings at validation time.
- Real Chromium and loopback SSH tests cover unrelated-account and same-account resource changes, actual revocation, and continued authenticated access; SFTP tests cover revoked upload/list access.


## v6.0.6-plus.68 — Login failure protection

- Optional temporary per-source bans and shared global login pause, persisted configuration with immediate activation, bounded rolling counters and an administrator/member retry countdown.
- Failure counters count actual HTTP 401 login results, not separate CAPTCHA-part retries. Existing backoff stays enabled; global pause is opt-in because of denial-of-service risk.

## v6.3.6-plus.69 — Upstream migration

Baseline: Plus b3769adafa084272c0067f16ee6f98cf7de6ea9b and upstream 0ea304076f4d9228c811270e847ecbe2bfce2f01.
- Native renderer, locales, SSH, trzsz and zmodem upgraded; preserve Plus storage, member authorization, security settings and dependency hardening.
- Integrate official administrator login extension hooks and reserve pending login checks before awaiting verification. Reject conflicts between external login extensions and built-in CAPTCHA/MFA/IP whitelist instead of replacing a policy silently.
- Update the strict native sidebar adapter for the 6.3.6 import change; keep anchor validation.
- Local verification: 294/294 automated tests, all 274 prior test cases retained, full npm audit with zero reported vulnerabilities, frontend build, real loopback SSH in root and subpath, native security UI/ban countdown/audit/ALTCHA testing and login, old encrypted database fixture upgrade and integrity checks. No deleted tracked files.
- Remaining limits: live commercial provider credentials, complete manual protocol/UI coverage, cross-platform/container acceptance and soak testing are not certified. The existing restricted member native UI limitations remain; the independent extension repository is not migrated in this change.


## v6.3.6-plus.71 — Audit fixes (development prerelease)

- REV-001: official SDKs are the default; administrators see a third-party script trust warning before testing. Isolated management testing is explicitly experimental and opt-in, with CSP sandbox, bounded typed proof messages and no privileged request bridge. Optional dedicated HTTPS origin; no extra container in the default deployment.
- REV-002: explicitly report consumed CAPTCHA receipts on MFA/credential-queue cooldowns; discard stale client receipts and request a fresh challenge after the wait.
- REV-003/004: share administrator/member refresh eligibility and MFA deadline rules, use adjacent member login arrow, expose server MFA remaining lifetime, clear expired challenges and return to password login without caching the password.
- REV-005: cancel exact session-bound test requests on cancel, navigation, error and expiry; bounded cancellation markers prevent reordered generation from resurrecting a cancelled test.
- REV-006: distinguish mail, audit, extension and generic service errors without exposing internal exception details.
- Local verification of code 5062fe3: 312/312 unit tests, npm audit 0 reported vulnerabilities, production renderer build, three Chromium scripts (root, subpath, security) passed. Real isolated rendering: GeeTest displayed its widget, Tencent and Google failed to load their challenge; earlier Turnstile and hCaptcha rendering succeeded. No complete real commercial isolated proof validation was obtained. Commercial end-to-end verification, full browser mail-cooldown/MFA-expiry scenarios and clean image/production acceptance remain pending. Development prerelease only, not a production-stable certification. This change does not implement the separately documented native-member SFTP/AI/advanced bookmark gaps.

## v6.3.6-plus.72 — Deployment and independent review follow-up

- AUD-71-01: management CAPTCHA tests use authenticated session identity rather than the entire Cookie header.
- AUD-71-02: recheck session, cancellation, deadline and settings revision after asynchronous vendor verification; UI reports the verified revision and refreshes the saved configuration.
- AUD-71-03: atomically persist the administrator TOTP accepted time step per keyed authenticator identity in SQLite; administrator TOTP requires persistent security storage.
- Add editable member capacity limits, a redacted host-only deployment overview, documented environment variables, and a one-command source-based Compose installer. Default deployment remains one application container.
- Local verification: 314/314 unit tests, npm audit zero reported vulnerabilities, production frontend build, root and subpath Chromium SSH regression and ten security browser scenarios passed. Compose configuration and installer syntax passed. Clean .72 Docker deployment, full real commercial CAPTCHA, actual SMTP/MFA end-to-end and remaining production acceptance are not certified.

## v6.3.6-plus.73 — Native security console

Port the independent extension's security overview, six navigation categories, scoped cards, unified confirmation dialogs and cross-category draft retention into the existing native settings drawer. Keep host theme, native entry, member management, existing authorization and optional experimental CAPTCHA mode. Local verification: 314/314 unit tests, production build and ten security-browser scenarios passed. Real commercial accounts and clean production deployment remain outside this verification scope.
