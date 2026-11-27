# 🔒 FocusPact - Daily AI Accountability PWA

A local-first Progressive Web App (PWA) for daily personal accountability, built for students and individuals who want structured daily follow-through.

- **Canonical App URL:** [https://focusjail.netlify.app](https://focusjail.netlify.app) *(both frontend and serverless functions are hosted canonically on Netlify)*.

## 💾 Data Storage & Privacy
Goals and streaks are stored in your browser on your device. When you check in, your name, goal text and reflection are sent to our server and to Groq (AI) to generate feedback.

> **Per-Browser Storage Notice:** Because your data is stored locally per browser (`localStorage`), clearing site data or switching devices/browsers loses your streaks, goals, and check-in history.

## 🚀 Features
- **3 Coaching Tones**: Direct, Firm, and Supportive AI feedback styles.
- **Interactive Daily Checklist**: Track 3 daily commitments and maintain consecutive-day streaks.
- **Deep Focus Session Timer**: Built-in `15m`, `25m`, `50m`, `90m`, and custom focus timer with Web Audio soundscapes and optional Strict Lock tab-switch tracking.
- **7-Day & 30-Day Analytics**: Visual consistency heatmaps, weekly focus minutes, and downloadable achievement cards.
- **Groq Reasoning Integration**: Daily check-in coaching powered by `openai/gpt-oss-120b` (with `openai/gpt-oss-20b` fallback).
- **Coming Soon**: Visual proof verification, multiplayer squads, and financial stakes are disabled/marked *Coming soon* in this release.

## 📁 File Structure
- `index.html` - Single-page PWA frontend
- `privacy.html` - Privacy policy and processor disclosures
- `server.js` - Express backend proxying Groq API with model fallbacks & safety guards
- `netlify/functions/` - Production serverless handlers (`/health`, `/api/verdict`, `/api/verify-proof`)
- `sw.js` & `manifest.json` - Offline service worker caching and PWA manifest
- `package.json` - Node dependencies

## 🛠️ Local Development
```bash
# Install dependencies
npm install

# Start backend server
GROQ_KEY=your_groq_api_key npm start
```
Then open `index.html` in your browser.

## 🛡️ Backend Architecture & Rate Limiting Realities

The canonical deployment and serverless backend run on Netlify (`https://focusjail.netlify.app`):
- **CORS**: Cross-origin API access is restricted to `https://iamwarriorofmyuniverse-coder.github.io` and `localhost` during development; requests served from the canonical `https://focusjail.netlify.app` app origin are same-origin.
- **Rate Limiting Reality**: The in-memory rate limits (20 requests/hour per IP for `/verdict`, 10 requests/hour per IP for `/verify-proof`) and the global daily cap (500 requests/day) are **best-effort heuristics**. Because serverless execution environments (such as Netlify Functions / AWS Lambda) are ephemeral and stateless, memory state is not synchronized across concurrent instances and resets on cold starts. These limits mitigate accidental client loops and casual spam, but are **not strictly enforced distributed rate limits**.
- **Request Size & Timeouts**: Payloads are capped at 2.5 MB (returning HTTP 413 for oversized payloads), and client calls implement an explicit 20-second timeout with honest offline/unavailable fallback states.

