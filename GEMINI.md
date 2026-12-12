# GEMINI.md

SetFlow AI is an Express app (MIT) that qualifies sales leads through chat,
scores them with BANT signals, and books appointments. Storage is embedded
sql.js or optional Supabase Postgres. AI calls use the Anthropic SDK and are
optional at runtime.

Project instructions, layout and commands:

@./AGENTS.md

When you need to use the app rather than change it, load the API quick
reference:

@./SKILL.md

Verify any change with `node --test test/api.test.cjs`. The suite sets its own
env and needs no network.
