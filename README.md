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

## Synology NAS (Container Manager / Docker)

1. Push this repo to GitHub, then clone or extract it into a folder on your NAS (for example `/volume1/docker/jamcut`).
2. Inside that folder, copy `.env.example` to `.env` and set `GEMINI_API_KEY="your_key_here"` (and leave `PORT=3000`).
3. Create empty `data` and `uploads` subfolders if they don't already exist.
4. In **Container Manager → Project → Create**, point to `/volume1/docker/jamcut` (it will automatically detect `docker-compose.yml`), then build and start the project.
   *(Or via SSH in that folder: `docker compose up -d --build`.)*
5. Test directly at `http://<nas-ip>:3000` before setting up any reverse proxy.

If you add a Synology Reverse Proxy (Control Panel → Login Portal → Advanced → Reverse Proxy):
- Forward your hostname to `http://localhost:3000`.
- Increase the proxy timeout (instant reviews on long jams can take longer than 60 seconds) and allow large request bodies (up to 150 MB for audio uploads).

## Privacy notes

- Your `GEMINI_API_KEY` stays strictly on the local Express server and is never sent to the browser.
- When you use a billing-enabled (paid tier) API key, Google does not use your uploads or feedback to train models.
- Instant reviews run with `store: false` and delete temporary uploaded files after analysis completes.
