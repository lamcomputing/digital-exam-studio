# Digital Exam Portal Demo — Full-Stack Online Exam & AI Authoring Platform

A full-stack demo web application for online language assessments (Reading, Writing, Listening) featuring a distraction-free two-pane exam runner, server-authoritative grading, an interactive WYSIWYG drag-and-drop Exam Builder, native Listening audio upload + AI voice fallback, and AI-assisted paper-to-digital exam digitization.

> **Demo Notice:** This is an independent portfolio and demonstration application for online testing workflows.

## Highlights

- **Candidate Exam Workspace**
  - Responsive split-pane layout (resizable on desktop, stacked for mobile) with question bookmarking, notes drawer, text-highlight quoting, contrast modes, font scaling, and minute-level countdown timer.
  - Supports Notice/Sign cards, Reading passages, MCQ & Open Cloze (`{{gap:N}}`), Listening audio players (native `<audio>` for uploaded/URL files with server-side Gemini TTS audio generation; audio scripts stay strictly server-side), Writing tasks, and customizable Free-Form 1-column / 2-column layouts.
- **WYSIWYG Exam Builder & AI Digitizer (Admin)**
  - Visual live-preview studio with collapsible Part/Question dropdowns, drag-and-drop reordering, structured part templates, Free-Form block builder, direct `.mp3`/`.m4a`/`.wav` audio upload or URL linking, and interactive PDF/image stimulus cropper.
  - Server-side Gemini Vision pipeline with automatic bounding-box extraction, JSON repair, retry/model failover, and SHA-256 response caching.
- **Security & Server-Authoritative Architecture**
  - **Zero client-side answer leaks:** Public `GET /api/exams` strips all answer keys, explanations, and internal metadata; sample exam data lives strictly on the server (`server/data/`).
  - **Server-side grading:** Attempts are tracked via `POST /api/attempts/start` and graded exclusively on the server via `POST /api/attempts/submit` with late-submission detection (+2 min grace period) and optional answer-key visibility toggle (off by default).
  - **Hardened Admin Auth:** Timing-safe password verification (`crypto.timingSafeEqual`), 8-hour HMAC-SHA256 signed `Authorization: Bearer` tokens, IP sliding-window rate limiting (5 failed logins / 15 min), and API quota guards. Admin portal stays disabled automatically when `ADMIN_PASSWORD` is unset.
  - **Safe Persistence & Uploads:** Atomic temp-file + rename writes, magic-byte audio validation (`.mp3`, `.m4a`, `.wav`, max 20 MB), and HTTP Range streaming for mobile Safari/Android.

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, `pdfjs-dist`
- **Backend:** Node.js (`>=22.18.0`, native TypeScript execution for `npm start`), Express, TypeScript, `@google/genai`
- **Package Manager:** `npm` (locked via `package-lock.json`)
- **Testing:** Node built-in test runner (`node:test`) via `tsx`

## Environment Variables

Copy `.env.example` to `.env` (or configure via your hosting platform's Secrets panel):

| Variable | Required | Description |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Optional (required to enable Admin portal) | Secret password for Admin login. Portal stays disabled when unset. |
| `SESSION_SECRET` | Recommended with `ADMIN_PASSWORD` | Secret key used to sign 8-hour Admin HMAC session tokens. |
| `GEMINI_API_KEY` | Optional (required for AI Scan & Gemini TTS) | Server-side Gemini API key for paper digitization and fallback speech generation. |
| `GEMINI_SCAN_MODELS` | Optional | Comma-separated failover model chain for Vision scan. |
| `EXAM_ROOM_RATE_LIMIT` | Optional | Max exam starts, submissions and report lookups (each) per IP per 15 minutes. Defaults to `300`, since an exam room usually shares one IP. |
| `PORT` | Optional | Listening port (defaults to `3000`). |

## Requirements & Scripts

Requires **Node.js >= 22.18.0** and **npm**.

```bash
# Install dependencies (uses package-lock.json)
npm install

# Run development server (Express + Vite middleware on port 3000)
npm run dev

# Run TypeScript type check
npm run lint

# Run unit test suite
npm test

# Build production frontend bundle
npm run build

# Start production server (serves dist/ + API on PORT using Node >=22.18.0)
NODE_ENV=production npm start
```

## Customization

To rebrand the portal for your own showcase, edit `src/config/brand.ts` and `index.html`.
