# JamCut

A local-first jam session review studio built with React, Express, and the Gemini API.

## Features

- **In-browser resampling:** Automatically renders a **16 kHz / 16-bit mono WAV** copy before upload using the Web Audio API (with a toggle for 22.05 kHz mono or keeping the original file), showing exact before/after size savings.
- **Full-quality local playback & clip export:** Keeps your original stereo recording in your browser's IndexedDB so you can scrub the waveform, jump to timestamped highlights, loop sections, and export full-quality `.wav` highlight clips directly in the browser.
- **Instant & Overnight Batch modes:** Run stateless instant reviews right away, or queue recordings through the Gemini Batch API for 50% lower API cost with up to a 24-hour turnaround.
- **Local storage:** Reviews and batch job records are saved directly to `data/store.json` on your machine. No external database required.

## Run locally

Requires Node.js 22+ and a Gemini API key from Google AI Studio.

```bash
npm install
cp .env.example .env
# Edit .env and set GEMINI_API_KEY="your_key_here"
npm run dev
```

Open `http://localhost:3000`.

For a production build:

```bash
npm run build
NODE_ENV=production npm start
```

## Privacy notes

- Your `GEMINI_API_KEY` stays strictly on the local Express server and is never sent to the browser.
- When you use a billing-enabled (paid tier) API key, Google does not use your uploads or feedback to train models.
- Instant reviews run with `store: false` and delete temporary uploaded files after analysis completes.
