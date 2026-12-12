# Journal

Append-only. One entry per visit, newest at the bottom. Date, worker, what
changed, and anything the next worker needs to know.

## 2026-12-12 - room opened, agent entry points added

Worker: OpenCode agent

- Added `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `llms.txt` and this journal.
- Added `ROOM.md` with 10 board rows.
- Added the pull request template and a short agent section in `README.md`.
- Corrected the `SKILL.md` local port from 3005 to 3000, matching
  `server.js` and `.env.example`.
- Verified: clean tree at `e32ea67`, CI green, and
  `node --test test/api.test.cjs` passes with no AI key.

Next worker: S-001 (`npm test`) and S-005 (README quick start) are the cheapest
wins. S-003 is the honest one: the docs still claim Nemotron while the code
calls Claude. Do not commit `.env`, `*.db` or logs.

## 2026-12-12 · S-011

Removed the seeded demo business settings from active configuration. Existing user records remain in place.
