# The Room

This repo is a room, not a queue assigned to anyone. Workers - human or AI -
arrive at random intervals, take one piece of work, finish it, and leave the
room ready for the next arrival.

No meetings, no assignment, no schedule. The board is the only coordination.

## Where the project stands

Updated 2026-12-12.

- Version 1.0.0 in `package.json`; Express 4.21, Node 22 in CI, CommonJS,
  no build step.
- CI is green on `main` at `e32ea67`: `npm ci`, then
  `node --test test/api.test.cjs`.
- One regression test exists. It checks `/health`, auth validation and
  baseline HTTP headers. There is no `npm test` script.
- `JWT_SECRET` and `ADMIN_PASSWORD` are mandatory. `ANTHROPIC_API_KEY` is
  optional: without it `/api/chat` returns 503 and the rest of the app works.
- Storage is embedded sql.js by default, or Supabase Postgres when
  `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are both set. Responses carry
  `X-Storage-Tier`. Demo data is not durable on Vercel.
- Docs drift: `README.md` and `SKILL.md` still say NVIDIA Nemotron, but the
  code calls Claude through the Anthropic SDK. Tracked as S-003.
- `README.md` has no local setup section, and 7 Dependabot PRs are open,
  including an Express 5 major bump.
- Rules: `AGENTS.md`. Task-level API guide: `SKILL.md`. Visit history:
  `docs/JOURNAL.md`.

## The board

Take one `open` task per visit. Do not start a second one in the same visit.

Sizes: **S** one sitting, **M** a long sitting, **L** needs a plan or several
sittings.

| ID | Task | Done when | Size | Status |
| --- | --- | --- | --- | --- |
| S-001 | Add `npm test` and use it in CI | `npm test` runs the `node:test` suite; CI calls it | S | open |
| S-002 | Fix stale `voidreformer` repository links | `package.json` repository, bugs and homepage point at `Rudra-Attri-Pandey/setflow-ai` | S | open |
| S-003 | Reconcile the AI provider story | README and `SKILL.md` describe Claude/Anthropic, matching the code | M | open |
| S-004 | Correct the Anthropic key docs | `.env.example` and README say the key is optional and chat returns 503 without it | S | open |
| S-005 | Add a local quick start to the README | Clone, env, `npm start`, port 3000, test command | S | open |
| S-006 | Triage the Dependabot backlog | 7 open PRs merged or closed with a reason; CI green | M | open |
| S-007 | Write `docs/API.md` from the routes | Every route, auth requirement and error shape documented | M | open |
| S-008 | Test the chat 503 path | Missing key returns 503 with a clear error | S | open |
| S-009 | Test the 404 and error shape | Unknown route and thrown handler return consistent JSON | S | open |
| S-010 | Reconcile the storage docs | README, `SKILL.md` and the demo note agree on sql.js vs Supabase vs demo | S | open |

| S-011 | Remove production demo data | Removed the seeded demo business settings from active configuration. | S | in review |

### Ideas without a shape yet

Turn one of these into a board row before starting it.

- Split `server.js` (386 lines) into routes and services without changing URLs.
- Export a lead-transcript fixture for demos and tests.
- A readiness check that reports Supabase connectivity, not just process up.

## How to take a task

1. Read `AGENTS.md`, and the `SKILL.md` section for the route you will touch.
2. Pick one `open` row.
3. Claim it in its own commit: change the status to
   `claimed by <name> at <YYYY-MM-DD HH:MM UTC>`, then push that commit before
   you start. If the push is rejected, `git pull --rebase`; if the row is no
   longer yours, pick another task.
4. Work on a branch named `task/<id>-<short-name>`.
5. Run the checks in `AGENTS.md`, plus `node --test test/api.test.cjs`.
6. Open a PR. In the same PR, mark the row `done` and append one entry to
   `docs/JOURNAL.md`.
7. If you stop early, set the row back to `open` and leave a handoff note in
   the journal. Unfinished is fine; silent is not.

Workers without push access: open an issue titled `[claim] S-00X` with your
plan, then send a PR when it is ready.

## Rules of the room

- One task per visit. Small PRs only.
- If a task does not fit in one PR, split it and put the rest back on the board.
- Never rewrite someone else's claim or journal entry. Append, do not delete.
- Do not change route names, auth behavior or storage fallbacks without a test.
- New idea mid-task? Add a row. Do not silently widen the task.
- Keep the room clean: no secrets, no local databases, no absolute local paths.

## Leaving the room

The next worker should be able to start from the board and the journal alone.
That is the only definition of done that matters here.
