# A2 Key Practice Studio — Full-Stack English Exam Practice & AI Authoring Platform

A full-stack web application for practicing A2 Key English assessments (Reading, Writing, Listening) with a distraction-free two-pane exam runner, server-authoritative grading, an interactive WYSIWYG drag-and-drop Exam Builder, and AI-assisted paper-to-digital exam digitization.

> **Disclaimer:** This is an independent practice and portfolio tool. It is not an official testing system and is not affiliated with Cambridge University Press & Assessment or Inspera.

## Highlights

- **Candidate Practice Workspace**
  - Responsive split-pane layout (resizable on desktop, stacked for mobile) with question bookmarking, notes drawer, text-highlight quoting, contrast modes, font scaling, and minute-level countdown timer.
  - Supports Notice/Sign cards, Reading passages, MCQ & Open Cloze (`{{gap:N}}`), Listening forms, Writing tasks, and customizable Free-Form 1-column / 2-column layouts.
- **WYSIWYG Exam Builder & AI Digitizer (Admin)**
  - Visual live-preview studio with collapsible Part/Question dropdowns, drag-and-drop reordering, template presets, Free-Form block builder, and interactive PDF/image stimulus cropper.
  - Server-side Gemini Vision pipeline with automatic bounding-box extraction, JSON repair, retry/model failover, and SHA-256 response caching.
- **Security & Server-Authoritative Architecture**
  - **Zero client-side answer leaks:** Public `GET /api/exams` strips all answer keys, explanations, and internal metadata; sample exam data lives strictly on the server (`server/data/`).
  - **Server-side grading:** Attempts are tracked via `POST /api/attempts/start` and graded exclusively on the server via `POST /api/attempts/submit` with late-submission detection (+2 min grace period) and optional answer-key visibility toggle (off by default).
  - **Hardened Admin Auth:** Timing-safe password verification (`crypto.timingSafeEqual`), 8-hour HMAC-SHA256 signed `Authorization: Bearer` tokens, IP sliding-window rate limiting (5 failed logins / 15 min), and 20 scans/hour API quota guard. Admin portal stays disabled automatically when `ADMIN_PASSWORD` is unset.
  - **Safe Persistence:** Atomic temp-file + rename writes with a serialized mutation queue for concurrent submissions.

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, `pdfjs-dist`
- **Backend:** Node.js (v22+), Express, TypeScript, `@google/genai`
- **Testing:** Node built-in test runner (`node:test`) via `tsx`

## Environment Variables

Copy `.env.example` to `.env` (or configure via your hosting platform's Secrets panel):

| Variable | Required | Description |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Optional (required to enable Admin portal) | Secret password for Admin login. Portal stays disabled when unset. |
| `SESSION_SECRET` | Recommended with `ADMIN_PASSWORD` | Secret key used to sign 8-hour Admin HMAC session tokens. |
| `GEMINI_API_KEY` | Optional (required for AI Scan) | Server-side Gemini API key for paper PDF/image digitization. |
| `GEMINI_SCAN_MODELS` | Optional | Comma-separated failover model chain for Vision scan. |
| `PORT` | Optional | Listening port (defaults to `3000`). |

## Scripts

```bash
# Install dependencies
npm install

# Run development server (Express + Vite middleware on port 3000)
npm run dev

# Run TypeScript type check
npm run lint

# Run unit test suite (34 tests)
npm test

# Build production frontend bundle
npm run build

# Start production server (serves dist/ + API on PORT)
NODE_ENV=production npm start
```

## Customization

To rebrand the portal for a specific training center or personal portfolio, edit `src/config/brand.ts` and `index.html`.
