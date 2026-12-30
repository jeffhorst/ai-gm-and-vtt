# Campaign safety and recovery

## Before upgrading

Use the prior release until you have a verified full SQLite backup. Keep the backup private because it contains local accounts, session records, campaign secrets and media. The PF1e sidecar is separate.

1. Finish or pause the game. In the repository root, use the same `CAMPAIGN_DB_PATH` as the server. The default is `data/campaign.sqlite`. Use an absolute path when setting an override. The scripts use process environment variables. Copying the example environment file alone does not configure the API.
2. Run `node scripts/backup.mjs "<existing private backup directory>"`. The script opens the source read-only, creates a unique output directory, invokes SQLite online backup and verifies integrity and foreign keys. It does not open the application or apply migrations.
3. Keep the verified backup untouched. Test a second copy in a separate empty directory with a scratch server, separate ports and the same sidecar. Check campaign membership, map images, modules, a private message, and undo followed by redo. Stop that instance afterward.
4. Build the workspaces in dependency order with `pnpm build`. Run `pnpm test`, `pnpm lint` and `pnpm eval:gm`. The new receipt table is additive. Existing history slots and legacy operation IDs remain in place.
5. For rollback, stop all writers and back up the current database separately. Point the prior build at a fresh copy of the verified pre-upgrade backup. Never overlay an active database or mix SQLite WAL and SHM files from different copies. Reconcile subsequent actions before resuming play. Keep prior builds on loopback only.

## State exchange versus full recovery

The v1 export contains the current state, modules, events for inspection and, for new exports, embedded binary assets. `POST /api/campaigns/restore` accepts the export in `bundle` and an optional unused `newCampaignId`. It creates a state copy owned by the importing administrator. An occupied ID returns 409 without replacing anything. Asset IDs and nested campaign references are remapped. Older exports without media cannot restore those files and unresolved asset references are cleared in the copy. The response reports `mode`, `historyRestored` and `assetsIncluded`. The imported copy starts its own sequence and undo history. Accounts, existing grants, receipts, old branches and prior undo slots require a full SQLite backup. Use that path for archives exceeding the API body limit of 25 MiB.

## Running the table

After `pnpm build`, run `pnpm start` or `./start.ps1` for solo play. Open the printed browser URL, normally `http://127.0.0.1:5173`. The launcher checks both ports before opening the campaign, starts the compiled API and a loopback preview of the built web files, then checks API health, the web entry point and proxied health. Keep the solo API and preview local. Rebuild after source changes.

Set distinct integer ports `PORT` and `WEB_PORT` from 1 through 65535 before launch. For UI development use `pnpm start:api` and `pnpm --filter @aigm/web run dev` with matching port settings. The API and seed CLI use `PF1E_DB_PATH` when set, otherwise `data/pf1e.sqlite` when present, then the limited `fixtures/pf1e-test.sqlite`. A missing explicit sidecar is reported as unmounted by `/api/health`.

Run `pnpm stop` or `./stop.ps1` from this checkout to close managed sockets and the database. Keep the private control record under `.pids` out of source control. If using `VTT_RUN_DIR`, use the same private directory for start and stop. A closed control port clears a stale record. An unexpected identity blocks shutdown. The launcher ignores legacy numeric PID files. Stop an older instance through its original process before starting the new stack. Never terminate a process based solely on a saved PID.

In shared mode the launcher starts only the API. Serve the built UI through your configured origin.

Shared mode is explicit. Set the following in the relevant launch environments.

|Setting|Purpose|
|---|---|
|`VTT_MODE=shared`|Require authenticated sessions. Use the same mode for API and UI.|
|`VTT_WEB_ORIGIN`|Exact scheme, host and optional port of the UI, with no path or trailing slash. Use HTTPS for shared networks.|
|`VTT_GM_PASSWORD`|Supply a private high-entropy password of at least 16 characters to the API process only. Use the existing username `gm`. The legacy default password is disabled.|
|`HOST`, `PORT`|API listener. Keep loopback behind a same-origin HTTPS proxy that forwards both /api and /ws. Default port is 3001.|
|`WEB_HOST`, `WEB_PORT`|Vite development listener. Defaults to loopback and port 5173. Keep the development server local. For a shared deployment serve the built web files and proxy requests from the configured origin.|
|`VTT_CAMPAIGN_ID`|Pin the bridge to one campaign unless each call specifies its target.|
|`VTT_AUTH_TOKEN`, `MCP_ACCESS_TOKEN`|Upstream API bearer credential and independent HTTP bridge credential. Prefer stdio. See [MCP setup](MCP_SETUP.md).|

Sign in with the browser form. The same-origin HTTP-only session cookie also authenticates asset and WebSocket requests. GM sessions must sign in again after an API restart. Use Sign out to revoke a session. A player account can be created with `POST /api/auth/register` using username, displayName and password. Registration alone grants no campaign access. As GM, assign the returned user ID with `POST /api/campaigns/<id>/members` using userId, role and actorIds. Players can control assigned actors and their visible owned minions, access shared party gear and view explicitly visible material. Player View on a GM account is a preview. Use separate accounts on shared devices.

## Rules and automation

- Preserve one opId per logical rules request when retrying. A repeated operation returns its stored outcome, even after undo. A changed request or legacy rules key without a complete receipt returns 409. Inspect the history before intentionally starting a new action. Damage, slot or resource costs and roll events share one undo step for new grouped actions.
- Monster spawn, portfolio import and travel with a faction clock each commit as one undo step. Retry with the same `opId` and inputs to recover the original IDs and results. The accompanying state reflects the current campaign. Travel and rest without a key start a new action. Portfolio import defaults to a key derived from the archive. A conflicting or already imported legacy portfolio returns 409 to protect existing actors and inventory.
- Autonomous mutating mechanics, spawn and travel through HTTP tools and MCP accept an optional top-level opId. Supply it for safe retries. Without a key each invocation remains a new action. The key does not deduplicate a whole model turn, separate approvals or arbitrary transport requests.
- Choose an attack from the sheet or explicitly request `Generic attack` for the generic BAB and 1d4 calculation. Grave Touch has its own internal touch resolution.
- Approval requires an explicit approve or reject decision. A changed campaign sequence invalidates a pending approval. Reject and regenerate it. Check executionOk separately from the decision. Pending requests and the AI inbox are transient.
- Browser synchronization uses the server stream head, independent of state revision. A reconnect refreshes projected state before resubscribing. Historic catch-up messages do not replay speech.

## Validation baseline

The audit baseline at 2afb486 was 37 passing tests and six offline scenarios. The bundled in-memory demo had 1,886,723 bytes of snapshot JSON before movement and 24,836,243 after 500 moves. For comparison use the same demo, issue unique token.move operations, and measure `SELECT count(*), sum(length(cast(state_json AS blob))) FROM snapshots`. Those figures exclude SQLite pages, WAL and assets. They are a storage baseline for a specific fixture, not a throughput claim.

After building, `node scripts/smoke-browser.mjs` runs an optional two-context browser drill using installed Chrome and Playwright. Supply `PLAYWRIGHT_MODULE` as an absolute path to an existing Playwright Node package if it is outside normal module resolution. Override `BROWSER_CHANNEL` if needed. No live campaign file or provider is used. It checks GM and player sign-in, canvas mounting at five widths, keyboard movement, native dialog focus, draft protection, chat, a forced socket disconnect, nested NPC projection and sign-out. Core Vitest checks cover roll retries, transactional failure, backup reopen, state import, role and session boundaries, approval validation and inbox delivery.

## Upgrade and resource limits

Startup applies missing migrations in one transaction. A missing critical table, a gap in the ledger or a newer revision stops startup. Preserve the file and use the backup procedure above. Do not edit the ledger to force startup.

- The HTTP request limit remains 25 MiB including Base64 overhead. Portfolio archives support stored or deflated entries, up to 2,048 entries, 16 MiB expanded per entry and 64 MiB expanded overall. An over-limit import returns HTTP 413 before saving assets or commands.
- Local PDF import accepts files up to 256 MiB. Cancel PDF stops the current read without submitting a module.
- Browser and MCP requests normally have a 30-second deadline. MCP inbox waits allow 70 seconds. Direct provider calls allow 45 seconds per request within a 120-second turn. Browser turns allow 130 seconds. On timeout, inspect committed actions before retrying. Cancellation cannot reverse earlier committed steps.

## Release checklist

Provision the pinned pnpm from `package.json`, Node 24, a frozen workspace install and a Playwright driver. CI provisions these separately on Windows and Linux. With the dependencies and browser available, run `pnpm check:release` offline. The checks build before type checking, run lint and the workspace suites, then run GM evaluations, launcher tests and the browser drill. The browser channel defaults to Chrome and can be changed to `msedge`. No provider credentials are needed. Keep local secrets and real campaign traces out of test artifacts.

Before releasing, repeat the backup drill above and test the following with a disposable campaign.

1. At normal desktop width verify both docks. At 200% browser zoom, use Party, Board and Table to reach each pane. Check that the map still has usable space, the header scrolls and the focused control remains visible.
2. With Tab and Enter, select a controlled token from the scene list. Choose Move token, enter a zero-based column and row and submit. Check the second viewer, then undo and redo. Repeat on a hex grid.
3. Open each import dialog and physical dice entry. Check Tab and Shift+Tab, Escape and focus return. In Modules, load synthetic text and decline the discard prompt. Verify the draft is intact.
4. With a screen reader, verify the workspace landmarks, selected token, hit points, connection changes, action summaries and errors. Verify player-only visibility after reconnect.
5. Sign out, stop the stack, verify both ports are free, then reopen the disposable campaign and compare state and history.
