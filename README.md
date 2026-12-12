# 📅 SetFlow AI — Autonomous Appointment Setter & Qualification Engine

[![CI](https://github.com/Rudra-Attri-Pandey/setflow-ai/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Rudra-Attri-Pandey/setflow-ai/actions/workflows/ci.yml)

**AI appointment setter with automated lead qualification, conversational AI, BANT scoring, and intelligent meeting scheduling.**

[![Live App](https://img.shields.io/badge/🌐_Live_App-01aiappointmentsetter.vercel.app-000000?style=for-the-badge&logo=vercel)](https://01aiappointmentsetter.vercel.app)
![AI Engine](https://img.shields.io/badge/AI%20Engine-NVIDIA%20Nemotron%203%20Ultra%20550B-76B900?style=for-the-badge&logo=nvidia)
![Database](https://img.shields.io/badge/Database-SQLite%20WASM%20(sql.js)-003B57?style=for-the-badge&logo=sqlite)
![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)

> 🚀 **Official Production Web App:** **[https://01aiappointmentsetter.vercel.app](https://01aiappointmentsetter.vercel.app)**
>
> **SetFlow AI** is a production-grade, autonomous sales appointment setter that qualifies leads, extracts budget & timeline requirements, and schedules calendar meetings in real-time.

---

## 🌟 Key Features

- **💬 Real-Time Multi-Turn Conversational AI:** Conversational lead intake powered by NVIDIA Nemotron 3 Ultra 550B.
- **🎯 Autonomous Lead Qualification:** Analyzes lead responses to calculate BANT qualification scores (Budget, Authority, Need, Timing).
- **📅 Dynamic Slot Scheduling:** Real-time calendar availability check & instant appointment booking.
- **🛡️ WASM SQLite Persistence & JWT Auth:** Embedded database (`appointment_setter.db`) storing leads, booked slots, and conversation transcripts.
- **📑 Appointment Export:** 1-click CSV Export for CRM integration.

---

## 🏬 Architecture & Stack

- **Core:** Express.js REST API + WASM SQLite (`sql.js`)
- **AI Engine:** NVIDIA Nemotron 3 Ultra 550B via OmniRoute Gateway
- **Frontend:** Slate Dark Neumorphic Design System

---

## 📄 License
Distributed under the MIT License. Built with ❤️ for real-world problem solving.

---

## Working on this repo (humans and agents)

This repo is a room: take one task from the board, finish it, and leave the
journal entry that helps the next worker.

- [`AGENTS.md`](AGENTS.md) - rules, layout and commands
- [`SKILL.md`](SKILL.md) - task-level API and usage guide
- [`ROOM.md`](ROOM.md) - current state, board and claim protocol
- [`docs/JOURNAL.md`](docs/JOURNAL.md) - append-only visit history

Verify a change with `node --test test/api.test.cjs`. Claude Code and Gemini
CLI/Antigravity load `CLAUDE.md` and `GEMINI.md`; other agents can start from
`llms.txt`.

---

## Demo data note
Demo mode — your data lives in temporary storage and resets when the server restarts or redeploys. Connect a persistent database (e.g. Supabase Postgres) for production.
