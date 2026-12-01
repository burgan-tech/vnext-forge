# End-to-end verification against a live vNext runtime

How to prove a Forge change works against a **locally built** vNext runtime, not just in unit tests.
The procedure for agents is the `forge-e2e` skill (`.claude/skills/forge-e2e/SKILL.md`); this file is
the contract it follows. Sibling repos are referred to as `../<repo>` from the vnext-forge checkout
(`burgan-tech/vnext`, `burgan-tech/vnext-example`); never commit an absolute path.

## 1. When it is required

| Change | E2E |
|---|---|
| Alignment with a new runtime / vnext-schema release (new annotations, workflow attributes, runtime functions, error codes) | **Required** |
| A feature that talks to the runtime (QuickRun, Instance Monitor, Function Run, runtime proxy, schema validation, Monaco schemas) | **Required** |
| Designer-only behaviour derived from runtime rules (rule mirrors, role gating, lint) | Required: run the rule-mirror guard (§4.3) at least |
| Pure UI tweak, refactor, docs | Unit tests are enough — say so in the report |

## 2. The layers

1. **Unit tests** — `vitest` in every touched workspace, `tsc -b`, lint on touched files.
2. **Runtime baseline** — the vnext-example integration suites for the feature, on the runtime built
   from the `vnext` checkout under test. A red here is a runtime/environment problem, not a Forge one;
   settle it before testing Forge.
3. **Rule-mirror guard** — Forge's design-time copies of the runtime's publish rules must raise nothing
   on components the runtime accepted (`packages/designer-ui/src/e2e/`, opt-in, §4.3).
4. **UI e2e** — drive the Forge web shell in the browser pane against the same runtime: open real
   components, edit, save, run QuickRun / Monitor / Function Run, and check what the runtime stored.
5. **Extension-only checks** — what the browser cannot reach (VS Code Problems / quick fixes, host
   save/open frames, webview CSP). List them in the report as *not covered* unless run by hand.

## 3. Environment

### 3.1 Runtime (repo `vnext`)

Follow the vnext `runtime-integration-test` skill and its contract (`docs/testing/integration-testing.md`).
In short:

```bash
cd ../vnext/etc/docker
./run-docker.sh status                       # what is registered / running
lsof -iTCP:4201 -sTCP:LISTEN                 # then: ps -o command -p <pid>
```

- **Stale hosts:** if :4201/:4202/:4401/:4501 are served by binaries from another checkout or an old
  run (e.g. `Unhealthy`, database down, older `version` in `/health`), stop those processes before
  `up` — they answer instead of the build under test.
- `./run-docker.sh up core` builds this checkout and starts infra + sidecars + DbMigrator + the four
  hosts; the record lands in `ai-docs/local-environments/core.md`. The orchestration sidecar gets the
  `vnext-blob-local` binding (needed by `x-storage`).
- System flows: on a fresh database load `@burgan-tech/vnext-core-runtime` once through the init
  container (see the vnext runbook). An existing database already has `sys_*` schemas.
- `/health` may report the previous assembly version on `master` before the release bump (2026-10-16:
  the 0.0.100 code reported `0.0.99.0`). Forge's runtime version gates (`useRuntimeSupports`) then hide
  features — open those screens by route instead and note it.

### 3.2 Runtime baseline (repo `vnext-example`)

```bash
cd ../vnext-example
dotnet test tests/Core.IntegrationTests --settings tests/Core.IntegrationTests/test.runsettings \
  --filter "FullyQualifiedName~<Suite>|FullyQualifiedName~<Suite2>" -v minimal
```

Read `TEST-SCENARIOS.md` § *Koşum Öncesi Kontrol* first. The SDK publishes the domain's `core/**`
components itself, so after a green run the lab workflows exist on the runtime for QuickRun.

**Missing scenario** (the existing flows cannot exercise the Forge feature): add one with the vnext
`runtime-integration-test` skill rules — flow + test class + scenario README + `TEST-SCENARIOS.md` rows,
one commit — in a **separate worktree and branch** of vnext-example (do not commit on the user's
checkout), upstream unset, not pushed. Example: `forge-file-form-lab` (2026-10-16).

### 3.3 Forge

- **Workspace copy.** Forge saves files. Point it at a copy of vnext-example in the scratchpad
  (`rsync` without `node_modules`, `bin`, `obj`, `.git`, `dist`), never at the user's checkout. Set the
  copy's `vnext.config.json#schemaVersion` to the schema release under test.
- **Project link.** The web shell resolves the project by `~/vnext-projects/<domain>.link.json`
  (`{"sourcePath", "domain"}`). Back the existing file up, point `sourcePath` at the copy, and **restore
  it at the end**. `projects/remove` on a linked project only deletes the link file, but don't rely on it.
- **Servers.** `preview_start` with `server` (:3001) and `web` (:3000) from `.claude/launch.json`. If the
  launcher cannot read the checkout (`getcwd: Operation not permitted`), run
  `pnpm --filter @vnext-forge-studio/server dev` and `pnpm --filter @vnext-forge-studio/web dev` as
  background shell jobs and open `http://localhost:3000` in the browser pane. The server's default
  runtime URL is `http://localhost:4201`.
- **Port clash:** MockLab also wants :3001. When a suite needs MockLab, move Forge's server
  (`PORT=` in `apps/server/.env`) and point the web shell at it (`VITE_API_BASE_URL=` in `apps/web/.env`;
  add the web origin to `CORS_ALLOWED_ORIGINS` if it changes).

## 4. Running the checks

### 4.1 Routes (web shell)

`/project/<id>/` + `schema/<group>/<name>`, `flow/<group>/<name>`, `quickrun/<group>/<name>`,
`monitor/<group>/<name>/<instanceId>`, `function-run-instance/<domain>/<fn>?scope=I&workflowKey=&instanceId=`,
`code/<encodeURIComponent(absolute path)>`.

### 4.2 Browser-pane techniques

- Prefer `find` / `get_page_text` / `javascript_tool` over screenshots to read state.
- **Native `<select>`:** `form_input` may not reach React; set the value with the prototype setter and
  dispatch `change` (`Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set`).
- **File inputs:** build a `File` from random bytes, put it on the input with `DataTransfer`, dispatch
  `change`; compute its SHA-256 in the page (`crypto.subtle.digest`) and compare with the handle's
  `eTag` after the run.
- **Downloads:** stub `HTMLAnchorElement.prototype.click` to capture `download` / `href`, or call the
  RPC (`POST :3001/api/v1/quickrun/downloadFile`) and hash the base64 body.
- **Monaco:** markers refresh after an edit, sometimes only after a second one; read
  `.squiggly-error` with the line under it. Discard edits (navigate away, `force: true`).
- HTTP probes from the shell may be blocked by a hook; use the sandboxed executor or `fetch` in the page.

### 4.3 Rule-mirror guard

```bash
E2E_EXAMPLE_ROOT=<path to the vnext-example copy> \
  pnpm --filter @vnext-forge-studio/designer-ui exec vitest run src/e2e
```

Walks every schema and workflow under `core/` and runs the role, `x-computed`, `x-storage`,
field-protection and `history: none` mirrors. Expect `[e2e] checked {…}` with non-zero counts and no
findings. A finding on a runtime-accepted component is a Forge false positive — fix the mirror.
Deliberately invalid fixtures are listed in `DELIBERATELY_INVALID`.

### 4.4 Scenario checklist (runtime 0.0.100 / vnext-schema 0.0.56)

| Area | Steps | Expected |
|---|---|---|
| Schema roles | Open a schema with a legacy type that a workflow references as master (`file-offload-lab/fo-master`) | Role picker, legacy warning, **Use master** (from `vnext/schemas/inferRole`); save passes 0.0.56 validation |
| Role-gated cards | vNext tab on a master property | Refused cards listed under *Not available on a master schema*; `x-storage` card without errors on a valid file field |
| Monaco | `code/` route on a role-typed schema | `validate/getVocabularies?schemaVersion=…` 200, no squiggles; a legacy `attributes.type` is squiggled |
| history: none | `flow/history-none-lab/hn-oneshot` → settings | History = None; cancel/exit/timeout/update-data/shared create buttons disabled with the reason |
| history: none rules | Switch a flow with manual / Human / long-poll states to None (unsaved) | Problems gains `history.*` issues and server validation errors |
| QuickRun files | `quickrun/forge-file-form-lab/ffl-flow` → New Run, upload through the widget, Start; then `replace` | Generated sample data leaves file fields empty; Data tab lists the file; handle `eTag` = page-side SHA-256 |
| Downloads | Save as on a stored file; `downloadFile` RPC | Bytes' SHA-256 = `eTag`; content type and name from the handle |
| Monitor | `monitor/.../<history-none instance>` and a file instance | One-shot notice + path-rail text, no error banner; Data tab file list |
| Function Run | `function-run-instance/core/file?…` with a stored file id | Name, size, type, ETag, Open / Save as |
| Runtime error details (web) | `function-run-instance/core/file?scope=I&workflowKey=fo-flow&instanceId=<file instance>` → an unknown file id → Send; also `POST :3001/api/v1/quickrun/downloadFile` | Banner: *File request failed (HTTP 404) · Instance:100049*, the runtime's message and the hint; RPC `error.details` holds only the whitelisted runtime fields (no `instance` path, no forge URLs) — ADR 005 addendum |

#### Scenario checklist (pseudo-ui 0.8.5 · forge-subflow-view-lab)

| Area | Steps | Expected |
|---|---|---|
| Sub-flow data target | `quickrun/forge-subflow-view-lab/sfv-parent` → New Run → open the chain (A→B→C) | `quickrun/getData` goes to the grandchild; the view shows `$instance` GRANDCHILD-C and caller CHILD-B; Data tab *Active sub-flow: sfv-grandchild · &lt;id8&gt;* |
| Data tab source switch | Data tab → Main instance | PARENT-A data; the view stays on GRANDCHILD-C (`activeData` untouched) |
| FilePicker | Leaf view: pick a disallowed type, then a ≤ 1 MiB text file → Attach | English refusal text (no raw `filePicker.*` keys); `{name, mimeType, size, content}` stored base64 on the grandchild, equal to the page-side `btoa`; the view refreshes (no stuck 304) |
| Chain unwinds | Leaf Finish | Target moves back to the parent; no *Active sub-flow* line; data `{chainDone: true, sfvMarker: PARENT-A}`; state `sfv-p-summary` |
| `$subFlow` read-through | Parent summary view | *Chain child marker: CHILD-B*, state `sfv-c-done` |
| `$subProcess` read-through | Parent review/summary view | Started 2, rows newest first (NOTIFY-2, NOTIFY-1); `$item.state` empty because the runtime sends `currentState: null` on P correlations (not a Forge bug) |
| Remote x-validation (schema side) | `sfv-remote-check.json` with `schemaVersion` 0.0.57-local.1 | Validates; the same rule without `source` is rejected |
| Remote x-validation (UI) | `quickrun/forge-subflow-view-lab/sfv-remote` → New Run; type `BAD` + blur, Submit; type `OK-1` + blur, Submit | `BAD`: `quickrun/executeFunction` → `sfv-check-code`, the field shows the server's *Code must start with OK (server)*, Submit fires no `fireTransition`; `OK-1`: error clears, Submit completes (`sfv-r-done`) |
| Remote x-validation (unreachable) | New Run; stop the Forge server; type a new value + blur | No field error; console *Remote validation "code" failed — treated as valid* |
| Remote x-validation (schema editor) | `schema/forge-subflow-view-lab/sfv-remote-input` → `code` → vNext tab | Rule *Remote (function)* with source / result / message fields filled; Remote is offered because the pin is ≥ 0.0.57 |
| Not yet run | Scaffold view rendered bare in Quick Run against the runtime; VS Code webview (FilePicker native dialog, Quick Run panel) | — |

#### Scenario checklist (runtime 0.0.106 / vnext-schema 0.0.61 · resource-lock-lab)

| Area | Steps | Expected |
|---|---|---|
| Lock editor | `flow/resource-lock-lab/resource-lock-lab` → Idle → Transitions → Resource Lock | On Conflict offers Abort and Reject (enum read from the pinned schema) with a per-value hint; Release hides TTL and On Conflict; Extend hides On Conflict and notes the 200010 answer |
| Rule mirror | Guard over vnext-example `core/Workflows` | `resourceLockIssues` raises nothing (errors or warnings) on runtime-accepted workflows |
| Reject (sync) | A variant with `rl-acquire` `onConflict: Reject` published with `wf update --file`; instance 1 takes `rl-lab:<k>`, instance 2 (same key) fires `rl-acquire` with *Sync* | Dialog: runtime message + `Execution:200014 · …retry the same transition…`; instance stays Active in `rl-idle` |
| Abort (sync) | Same variant without the state boundary; instance fires `rl-acquire-short` with *Sync* | Dialog: `Execution:200010 · …this instance faulted…`; the panel switches to Failed + active incident without a manual refresh |
| Boundary routing | `quickrun/resource-lock-lab/resource-lock-lab`, same key, fire `rl-acquire` | Instance lands in `rl-waiting`, Active; incident history: `Execution:200010`, layer Pipeline, Rollback · State, resolved |
| Monitor path | `monitor/resource-lock-lab/resource-lock-lab/<that instance>` | Path step `rl-acquire` reads `rl-idle · not completed` (the runtime omits `toState`), no `undefined` |
| Not covered | Async QuickRun fire (default) of a rejected/aborted transition returns `200 {status}`; the outcome shows only after the state poll. Extend on the Postgres provider; VS Code webview | — |

#### Scenario checklist (runtime 0.0.108 · field protection inside array items, vnext#1377)

| Area | Steps | Expected |
|---|---|---|
| Tree | `schema/role-matrix-lab/role-matrix-items-mask-master` | `cards` lists its element fields (`holder`, `pan`, `history` → `ref`) in the property tree |
| Item masking | Select `cards` → `pan` → vNext tab | `x-masking` card without an error (no "not under items") |
| Query keywords | Select `cards` → vNext tab | `x-filterOperators` and `x-sortable` toggles disabled; the reason names `cards[].pan, cards[].history[].ref` |
| Rule mirror | Guard over vnext-example (`test/array-item-field-protection-1261`, role-matrix-lab `items-*` schemas) | No `fieldProtectionIssues` finding, no `x-roles.placementWarning` |
| Not covered | x-roles placement warning card in the browser (unit-tested), Quick Run hints for `Instance:100056` / `100041` / `Validation:900010` against a runtime, VS Code webview | — |

Extend the table when a feature is added.

## 5. Cleanup

Restore `~/vnext-projects/<domain>.link.json` from the backup, stop the Forge dev servers, leave the
runtime running (say so) unless you started it only for this run and the user asked to stop it
(`./run-docker.sh down core`). Delete nothing in the user's checkouts.

## 6. Report

Runtime commit and base URL, suites and counts, guard counts, each UI check with its result, every
finding (fixed or not) with its cause, what was not covered (§2.5), and the branches/commits created in
sibling repos. Put the same in the PR body under `## E2E evidence`.

## 7. Last run

2026-12-02 — runtime 0.0.108 field protection inside array items (vnext#1377 handoff): rule mirror +
schema editor. Guard over vnext-example `test/array-item-field-protection-1261` @ `60e2bb4` (PR #87, open):
0 findings, x-masking 10, x-encryption 12, x-roles 39, 0 placement warnings. Web shell (scratch copy linked
as `core`): item fields listed in the tree, `cards[].pan` masking card clean, `x-filterOperators` /
`x-sortable` blocked on `cards` with the reason. Found: the property tree never listed array element
fields, so item-level protection could not be authored in the visual editor (fixed: arrays expand into
their object `items`). Runtime baseline **not run** (user decision): the Dapr sidecars of the first `up core`
exited while Redis was still loading its dataset, and the run was dropped instead of retried. `preview_start` failed on `getcwd` —
servers ran as background `pnpm dev` jobs.

2026-11-13 — runtime 0.0.105 `context.Caller` (script-caller-roles handoff): designer-only (completions,
hover, caller-role lint), so per §1 the guard plus a UI check; no runtime baseline run. Guard over
vnext-example `origin/master` @ `a1b101c` (caller-roles-lab, rule-schema-lab): 0 findings, Caller seen on
automaticRule 1, timer 1, subFlowMapping 1, transitionSchemaRule 2, viewRule 1 (one `caller.unguarded`
warning on the start-driven auto rule, allowed); a planted onEntry read was flagged. Web shell (scratch copy
linked as domain `crl`): a state view rule was authored from `context.` → `Caller.` → `HasRoleAsync`
completions, hover named the surface, no caller lint, saved as `views[0].rule`, and reopening it after a
reload changed nothing (file hash equal). Found: state-level view rules edited in the script panel were
written to a stray `"views[0].rule"` key (fixed); a state whose `view` holds a rule-entry array (runtime-
accepted, rule-schema-lab `review`) crashes the property panel (`SingleViewMode`, open follow-up).
`preview_start` failed on `getcwd` again — servers ran as background `pnpm dev` jobs.

2026-11-13 — vnext `master` @ `10d0e387` (v0.0.106, `/health` 0.0.106.0, Dapr lock provider);
vnext-schema 0.0.61. Baseline ResourceLockLab 3/3 + Extend skipped (needs `ResourceLock:Provider=postgres`).
Guard 0 findings over 144 workflows. All resource-lock §4.4 rows passed after three fixes: QuickRun
Start/Transition dialogs showed no runtime hints (`ValidationErrorBlock` now resolves the code like
`RuntimeErrorBanner`); a failed transition did not refresh the instance (an Abort-faulted instance kept
showing Active); the Monitor path rail printed `→ undefined` for a transition without `toState`. The
Reject variant (`resource-lock-reject-lab`) lived only in the scratchpad copy and on the local runtime —
vnext-example has no Reject scenario yet (its README lists it as a gap). `preview_start` worked this time.

2026-10-18 (second run) — same runtime; pseudo-ui 0.8.6-local.1 (vendor tgz built from
vnext-client-view-renderer `develop` @ `919b5ef`, 0.8.6 not yet on npm). ForgeRemoteValidation 5/5 (new,
vnext-example `feature/forge-subflow-view-lab` @ `fc36e6f`, local). All four remote x-validation §4.4 rows
passed in the web shell. Runtime note: the runtime does not evaluate `x-validation` rule `remote` at
intake (no rule registered under that name; it logs a warning and accepts `BAD`) — only the client gates
the submit.

2026-10-18 — vnext `master` @ `8189337a` (`/health` 0.0.99.0); vnext-schema 0.0.57-local.1 (vendor tgz
from vnext-schema `feature/x-validation-remote` @ `0a3cace`, local); pseudo-ui 0.8.5. Baseline 30/30:
ForgeSubflowViewLab 4/4 (new, vnext-example `feature/forge-subflow-view-lab` @ `dc7f4f9`, local),
SubflowOrchestration 22/22, ForgeFileFormLab 4/4. Guard 0 findings over 95 workflows. All pseudo-ui
0.8.5 §4.4 rows passed in the web shell. Not covered: remote validation UI and runtime call (pseudo-ui
0.8.6 not on npm), Scaffold bare render against the runtime, VS Code extension webview. Runtime notes:
P correlations carry `currentState: null`; `functions/state` correlations is flattened (the grandchild
is listed on the parent while the chain is open). `preview_start` could not read the worktree
(`getcwd`) — servers ran as background `pnpm dev` jobs.

2026-10-16 — vnext `master` @ `f06961ec` (v0.0.100, `/health` 0.0.99.0), vnext-schema 0.0.56:
baseline FileOffloadLab + HistoryNoneLab + HistoryNoneSubflowLab + SchemaRolesLab 59/59,
ForgeFileFormLab 4/4 (new, vnext-example `feature/forge-file-form-lab`); guard 0 findings over 91
workflows and ~400 annotations; all §4.4 rows passed after two fixes (sample data filled file fields;
legacy-type hint wording). Not covered: VS Code Problems / quick fix / Fix Legacy Schema Types, host
save/open frames. Follow-up (same day): the web server stripped error `details`, so runtime codes and
hints (e.g. `Instance:100049`) reached the banner in VS Code but not in the web shell. Fixed by the
whitelisted runtime-answer projection (ADR 005 addendum) plus a banner fix for the 0.0.100
problem-details body (`prefix: notfound`, `code: Instance:100049` was shown as
`notfound:Instance:100049` without a hint, in both shells); the *Runtime error details* row passed.
