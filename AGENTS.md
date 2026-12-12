# AGENTS.md

Guidance for AI coding agents working on SetFlow AI.

## What this is

SetFlow AI is a single-process Express application (MIT) that qualifies inbound
sales leads through a chat, extracts BANT signals, and books appointment slots.
The API lives in `server.js`; the UI is plain HTML, CSS and JavaScript.
Storage is embedded sql.js by default, with optional Supabase Postgres. AI
calls use the Anthropic SDK and are optional at runtime.

## Start here

Contributing at random? `ROOM.md` holds the live board, the claim protocol and
the current state. This file holds the rules you must follow while you work.
Task-level usage lives in `SKILL.md`.

## Hard constraints

- Node 22 is what CI runs. CommonJS (`require`) only, no build step.
- `JWT_SECRET` and `ADMIN_PASSWORD` are required at startup; the server
  refuses to boot without them. `ANTHROPIC_API_KEY` is optional: without it
  `/api/chat` returns 503 while the rest of the app keeps working.
- `server.js` is the whole API. Do not rename or reshape existing routes
  without updating `README.md`, `SKILL.md` and the tests.
- Never commit `.env`, `.env.local`, `*.db`, `*.log`, `node_modules/` or
  secrets. Only `.env.example` is tracked. Use synthetic leads and transcripts.
- One Express process and no new frameworks. Do not replace sql.js with a
  native database driver without a written plan on the board.
- The public pages must keep working: `GET /` serves `index.html`.

## Layout

- `server.js` - Express app, routes, auth, chat, booking, startup
- `db.js` - sql.js persistence; `supabase.js` - optional Postgres mode
- `index.html`, `app.js`, `styles.css` - the single-page UI
- `promo.html` - standalone promo page
- `test/api.test.cjs` - `node:test` API regression suite
- `SKILL.md` - task-level API guide; `CLAUDE.md`, `GEMINI.md` and `llms.txt`
  are thin entry points - change this file or `SKILL.md`, not them

## Commands

```bash
npm install
JWT_SECRET=local-dev-only ADMIN_PASSWORD=local-dev-only npm start
# http://localhost:3000

node --test test/api.test.cjs
```

`npm run dev` starts the same app with `node --watch`. There is no `npm test`
script yet (board task S-001). CI runs `npm ci` and the `node --test` line
above on Node 22. The test sets its own env and needs no network.

## Style rules

- CommonJS, two-space indent, single quotes; match the file you edit.
- Validate request bodies at the route boundary and return JSON errors.
- Do not log secrets, tokens, full request bodies or lead personal data.
- New routes need a test in `test/api.test.cjs` that boots the app on port 0.
- Keep changes focused. Put follow-up ideas on the board instead of widening
  the task.

## Before committing

- `node --test test/api.test.cjs` passes
- The app starts with only `JWT_SECRET` and `ADMIN_PASSWORD` set
- `GET /health` returns `{ ok: true, store }`
- `git status` shows no `.env`, `*.db`, logs or `node_modules`
- The board row is updated in `ROOM.md` and an entry is appended to
  `docs/JOURNAL.md`
