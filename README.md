# 🔒 FocusJail - Radical AI Accountability System

An uncompromising productivity & anti-procrastination application that holds you hostage to your daily commitments.

## 🚀 Features
- **3 Accountability Styles**: Brutal Warden 🔥, Firm Commander ⚔️, Empathetic Mentor 🌱.
- **Dynamic Inmate Ranks**: Level up from *Inmate #0042* to *Liberated Sovereign* via unbroken daily streaks.
- **Interactive Daily Checklist**: Check off commitments in real time throughout your day.
- **Deep Focus Lockdown Cell**: Built-in 25-minute Deep Work / Pomodoro timer with visual lockdown bars.
- **Web Audio FX Synthesizer**: Immersive clicks, locks, and alarms without any external audio asset dependencies.
- **7-Day Accountability Heat Strip**: Visual history of your triumphs and failures.
- **Groq Llama 3.3 70B & 8B Instant Integration**: Instantaneous, punchy AI verdicts.

## 📁 File Structure
- `index.html` - Enhanced single-page frontend application
- `server.js` - Express backend proxying Groq API with model fallbacks & safety checks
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

The production backend runs as serverless functions on Netlify (`https://focusjail.netlify.app`):
- **CORS**: Locked strictly to `https://iamwarriorofmyuniverse-coder.github.io` (and localhost during development).
- **Rate Limiting Reality**: The in-memory rate limits (20 requests/hour per IP for `/verdict`, 10 requests/hour per IP for `/verify-proof`) and the global daily cap (500 requests/day) are **best-effort heuristics**. Because serverless execution environments (such as Netlify Functions / AWS Lambda) are ephemeral and stateless, memory state is not synchronized across concurrent instances and resets on cold starts. These limits mitigate accidental client loops and casual spam, but are **not strictly enforced distributed rate limits**.
- **Request Size & Timeouts**: Payloads are capped at 2.5 MB (returning HTTP 413 for oversized payloads), and client calls implement an explicit 20-second timeout with honest offline/unavailable fallback states.

