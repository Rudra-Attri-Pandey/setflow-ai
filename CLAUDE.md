# CLAUDE.md

SetFlow AI is an Express app (MIT) that qualifies sales leads through chat,
scores them with BANT signals, and books appointments. Storage is embedded
sql.js or optional Supabase Postgres. AI calls use the Anthropic SDK and are
optional at runtime.

Repo rules, layout and commands live in `AGENTS.md` and are imported below.
Task-level usage lives in `SKILL.md`.

@AGENTS.md

@SKILL.md

## Quick check before you finish

```bash
npm ci
node --test test/api.test.cjs
```
