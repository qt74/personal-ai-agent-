# Audit — Personal AI OS, December 2026

This is Phase 1 of the upgrade brief: what exists today, what it is made of,
where it is weak, and how to change it without losing work. Every number here
was measured in this repository on the date above, not estimated.

---

## 1. What is actually built

| Area | State |
| --- | --- |
| Virtual office floor (2D SVG, 14 rooms, 18 employees) | Built, working |
| Live engine: task queue, router, scheduler, WebSocket snapshots | Built, working |
| Three-stage execution: rule → cache → model | Built, working |
| Approval gates before consequential actions | Built, working |
| Memory with confirm-before-store, department scopes | Built, working |
| Cost ledger in QAR, measured vs. estimated split | Built, working |
| Connector registry with sealed credentials | Built; adapters are mock-backed until real OAuth is added |
| Quality review on every deliverable | Built; deterministic checks only, zero tokens |
| Runtime hiring, desk moves, saved layout | Built this phase |
| Employee portraits | Built this phase, 18 of 18 |
| Bilingual AR/EN with RTL | Built, working |
| Docker image, compose file, VPS deploy path | Built, not yet deployed |

Not built, from the new brief: 3D office, 3D human employees, voice identity
and voice chat, the office editor beyond desk moves, enlargeable live agent
screens, CONSULT/REVIEW/IMPROVE/EXECUTE interaction modes, the ten named memory
workspaces, the project management system, web automation, push notifications,
passkeys/MFA, RBAC, rate limiting, dependency scanning in CI, the security
dashboard. Section 7 below maps each of those to a phase.

## 2. Size and shape

Measured with `wc -l` over tracked source, excluding `node_modules` and `dist`:

| Package | Lines | What it holds |
| --- | ---: | --- |
| `packages/shared` | 1,451 | Boundary types, roster, geometry, i18n, model tiers |
| `packages/server` | 5,954 | Fastify API, worker, SQLite, router, connectors, agents |
| `packages/web` | 3,158 | React client, office floor, panels |
| **Total** | **10,577** | 57 TypeScript/TSX files plus `schema.sql` |

Runtime dependencies, all of them: `fastify` 5, `@fastify/static` 11,
`@fastify/websocket` 11, `@fastify/cors` 10, `better-sqlite3` 11, `zod` 4,
`@anthropic-ai/sdk` 1.18, `react` 18, `react-dom` 18. That is a deliberately
small surface and it is worth keeping small.

## 3. Security findings

### Fixed in this phase

`npm audit --omit=dev` reported **4 vulnerabilities (2 high, 2 moderate)**:

- `@fastify/static` ≤ 10.1.1 — four advisories: path traversal in directory
  listing, route-guard bypass via encoded path separators, authorization bypass
  via non-canonical paths, route-guard bypass via traversal.
- `glob` and `minimatch`, pulled in by the above.
- `zod` < 4.6.6 — memory exhaustion while validating oversized collections.
  This one is reachable: every API body goes through a zod schema.

Both were upgraded (`@fastify/static` 11, `zod` 4.6.7). `npm audit --omit=dev`
now reports **0 vulnerabilities**, the build passes, and the API smoke test
passes. Traversal attempts (`/../../etc/passwd` and the percent-encoded form)
return the SPA shell, not file contents — verified by request, not by reading
the code.

### Open, ranked by what they would cost you

1. ~~**No automated tests at all.**~~ **Fixed in Phase 2.** 76 tests now cover
   the rule engine, the router and its prompt-cache stability, the quality
   review, the cost ledger, the roster, and the HTTP API end to end against a
   real server process. `npm run ci` runs typecheck, tests and the audit.
2. ~~**One long-lived bearer token, no revocation.**~~ **Largely fixed.** The
   token in `data/access-token` is now a bootstrap key: a device pastes it
   once and immediately exchanges it for its own session token, which is what
   the browser stores. Sessions are listed in Mission Control, expire after 90
   days, and can be revoked one at a time or all-but-this-one. Only the SHA-256
   of each token is stored, so a copy of the database is not a set of working
   credentials. A device holding a session cannot mint another, so a stolen
   session token cannot be used to manufacture more.
   What remains: the master token itself still never expires, and rotating it
   has no procedure yet.
3. ~~**No rate limiting.**~~ **Fixed.** Repeated wrong tokens lock an address
   out for fifteen minutes, and authenticated traffic has a per-minute ceiling.
   The token is checked *before* the lockout, deliberately: behind a reverse
   proxy every request shares one address, so a lockout must never be able to
   shut the CEO out of their own office. In-memory, so it protects one process
   — behind more than one instance it has to move to the database.
4. **No MFA or passkeys**, so the token is the only factor.
5. **No RBAC.** There is one principal, `ceo`. Fine today, wrong the moment a
   second person or a delegated agent exists.
6. **`localStorage` token is XSS-reachable.** The client renders model output as
   markdown; the renderer is hand-written and escapes HTML, but this is the kind
   of code that is one careless change away from being an injection sink.
7. **Connector adapters are mock-backed.** They are labelled as such in the UI
   and in `ARCHITECTURE.md`. The risk is not the mock; it is that a future
   change swaps in a real adapter without the approval gate being re-checked.
8. **No dependency scanning in CI** — there is no CI. The audit above was run by
   hand and will go stale.

I am not claiming the system is secure. These are the problems I can see; a
system of this size will have others I cannot.

### What is already right

- Credentials are sealed with AES-256-GCM; the key file is created at mode 0600
  and never leaves the server. No secret is sent to the client.
- Every unauthenticated API call returns 401 — verified by request.
- The container binds `127.0.0.1:8787`, so nothing is exposed without a
  deliberate reverse proxy.
- Consequential actions queue an approval instead of executing.
- Agents cannot widen their own permissions; permission level is server-side
  state the agent code reads and never writes.
- The audit log records who did what, including memory export.

## 4. Backup and rollback

State lives in exactly two places: the git history, and `data/` (SQLite
database, access token, encryption key).

**Before each phase:**

```bash
git tag phase-N-start            # named, pushed, never deleted
cp -a data data.phase-N-start    # DB + keys, taken while the server is stopped
```

**To roll back:** `git checkout phase-N-start`, rebuild, restore `data/`.

This works because the schema is additive — every statement in `schema.sql` is
`CREATE TABLE IF NOT EXISTS`, nothing is dropped or altered, so an older build
simply ignores tables a newer one added. That property is worth keeping. The
first destructive migration will break it, and at that point the rollback plan
needs a real down-migration, not a file copy.

**Caveat worth stating plainly:** restoring `data/` restores the encryption key
with it. If a key is ever rotated, a restored database will not decrypt
credentials sealed after the rotation. Rotation needs its own procedure before
it is offered as a feature.

## 5. The 3D question

The brief asks for a realistic 3D office with first-person, third-person and
bird's-eye navigation, and realistic 3D human employees with facial expressions.
Here is the honest evaluation.

**Renderer.** Three.js via React Three Fiber is the right base: it fits the
existing React tree, and the office is a scene graph, which is exactly what R3F
is good at. WebGPU through Three's `WebGPURenderer` is real but still the newer
path; iOS Safari — your primary device, as a PWA — is the weakest link for it.
Recommendation: **WebGL2 as the baseline, WebGPU behind a capability check**,
never as a requirement.

**Human characters.** This is where the cost sits, and it is not small:

- A rigged, expressive human GLB is roughly 2–8 MB each. Eighteen of them is
  tens of megabytes before textures — on a phone, over a home connection.
- Facial expression needs blendshapes (ARKit-style morph targets) and a model
  authored with them. Free Mixamo rigs do not have them.
- Ready Player Me and similar services solve this, but they are third-party
  components. Per your own rule, that means reviewing source, licence,
  dependencies, data flow and permissions *before* installing — and their
  avatars are generated on their servers, which is a data-flow decision you
  should make deliberately rather than have me make.

**What I recommend, and why:** build the 3D office in two steps rather than one.
Step one is the room — real 3D space, real cameras, furniture, lighting, the
editor — with employees as billboarded portraits (the artwork now in the repo)
on simple animated bodies. That delivers navigation, the editor and the sense of
a living office at a fraction of the weight. Step two swaps the billboards for
rigged GLB characters behind a quality setting, once there is something to
measure the cost against. If I built the full character pipeline first, you
would have eighteen beautiful avatars and an office that an iPhone cannot open.

One constraint stays absolute either way: **the animation keeps reporting real
state**. A character types because a task is executing, waits because an
approval is genuinely pending, and stands still when nothing is happening. The
richer the 3D gets, the more tempting fake motion becomes, and it stays out.

## 6. Where the current design will resist the brief

- **Positions are 2D.** `Employee.desk` is `{x, y}` in SVG units and
  `desk_overrides` stores the same. A 3D floor needs `{x, y, z}` plus rotation,
  and layouts need to be a saved document, not one row per employee. This is an
  additive migration: a new `layouts` table, with the current override table
  left in place as layout zero.
- **Rooms are rectangles in `org.ts`.** Fine for a floor plan, not enough for
  walls, doors and furniture. Room geometry should move to data the editor can
  write, with the current constants as the seed.
- **There is no notion of an interaction mode.** `OperatingMode` is a cost
  control (ECO and friends) and is unrelated to CONSULT/REVIEW/IMPROVE/EXECUTE.
  Those are a separate field on the task, not a reuse of this one.
- **Memory is scoped by department**, fourteen of them. The brief's ten named
  workspaces are a different taxonomy. They can coexist — scope stays for
  routing, workspace becomes a label — but one must not be quietly renamed into
  the other, or existing confirmed memories change meaning.

## 7. Phase plan

Each phase ends with the system working, tagged and pushed. Nothing is reported
as complete until it has been exercised against a running server.

| Phase | Work | Status |
| --- | --- | --- |
| 1 | Audit, dependency remediation, backup/rollback | **Done** (this document) |
| 2 | Test harness: unit tests for router, rules, QA, cost, roster; API smoke suite; CI running typecheck, tests and `audit` | **Done** — 76 tests |
| 3 | Security program: rate limiting **(done)**, device sessions with revocation **(done)**; passkeys/MFA, master-token rotation, security dashboard | In progress |
| 4 | Data model for space: layouts table, 3D coordinates, room/furniture geometry as data | |
| 5 | 3D office step one: R3F scene, three cameras, lighting, portrait-billboard employees | |
| 6 | Office editor: drag furniture, rooms, lighting, undo/redo, autosave, multiple layouts | |
| 7 | Interaction modes, project management, memory workspaces, project archive | |
| 8 | Agent control center: enlargeable per-employee views showing verified output with its timestamp | |
| 9 | Voice and multimodal, 3D characters step two, PWA push, web automation with approval-before-submit | |

Phases 8 and 9 contain the two items I want to flag now rather than at the end:

- **"Live agent screens" cannot show a live screen**, because the agents do not
  run in a desktop session — they are server-side code paths. What the panel can
  honestly show is the latest verified output with the time it was produced, and
  that is what it will show. Your brief already requires exactly this fallback.
- **Web automation that registers you for competitions** will stop at the final
  submit, every time, and ask. It will not touch CAPTCHA, authentication or age
  gates, and it will refuse sites whose terms forbid automation.

## 8. Acceptance criteria for Phase 1

- [x] `npm audit --omit=dev` reports 0 vulnerabilities on runtime dependencies
- [x] Full build passes with the upgraded dependencies
- [x] Unauthenticated API returns 401; authenticated returns 200
- [x] Task creation completes end to end against a running server
- [x] Path traversal attempts return the SPA, not file contents
- [x] Static assets, including the new portraits, serve correctly
- [x] Backup and rollback procedure written and reproducible
- [x] Automated tests — delivered in Phase 2 (`npm run ci`)

## Rotating the master token

The master token is minted into `data/access-token` on first run and is the
only credential that can sign a new device in. It can now be replaced without
rebuilding anything:

```
curl -s -X POST https://<your-host>/api/master-token/rotate \
  -H "Authorization: Bearer $OLD_TOKEN"
```

The response carries the new token exactly once, plus the number of device
sessions that were signed out — all of them, since the point of rotating is
that the old secret is no longer trusted. The old token stops working on the
next request, not the next restart. `GET /api/master-token` reports whether
rotation is possible: it is refused with 409 when `AI_OS_ACCESS_TOKEN` pins the
value in the environment, because the file is not the source of truth then.

A device session cannot rotate (403). That is deliberate: a phone can be
revoked from the office, but it must not be able to lock the CEO out of it.
