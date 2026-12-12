# SetFlow AI — Skill: Autonomous Appointment Setter & Lead Qualification

## What this skill does
SetFlow AI is a production-grade autonomous sales appointment setter. It qualifies inbound leads through multi-turn conversational AI, extracts budget & timeline requirements (BANT scoring), and books calendar meetings in real-time — all without human intervention.

## Capabilities
- **Real-time conversational lead intake** — Multi-turn dialogue powered by NVIDIA Nemotron 3 Ultra 550B
- **Autonomous lead qualification** — Calculates BANT scores (Budget, Authority, Need, Timing) from chat responses
- **Dynamic slot scheduling** — Real-time calendar availability check + instant meeting booking
- **WASM SQLite persistence** — Embedded `appointment_setter.db` stores leads, booked slots, and transcripts (sql.js)
- **JWT Auth** — Protected routes for sales dashboard access
- **CSV Export** — One-click lead export for CRM integration

## How to invoke
```bash
# Local development
git clone https://github.com/Rudra-Attri-Pandey/setflow-ai.git
cd setflow-ai
npm install
# JWT_SECRET and ADMIN_PASSWORD are required; see .env.example.
npm start
# Open http://localhost:3000

# Or use the live app
# https://01aiappointmentsetter.vercel.app
```

## Input/Output
- **Input:** Lead chat messages (name, email, budget, timeline, requirements)
- **Output:** Qualified lead record with BANT score, booked meeting slot, CSV export

## Stack
- Express.js REST API + WASM SQLite (`sql.js`)
- NVIDIA Nemotron 3 Ultra 550B via OmniRoute Gateway
- Slate Dark Neumorphic frontend

## License
MIT License 2026 — VoidReformer
