import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ServerConfig } from '../types.ts';

interface LocalSetupViewProps {
  serverConfig: ServerConfig | null;
}

function CommandBlock({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-ink-secondary">{label}</p>
      <div className="flex items-center justify-between gap-3 bg-canvas border border-hairline rounded-lg px-3.5 py-2.5">
        <code className="text-xs font-mono text-ink overflow-x-auto whitespace-nowrap">
          {command}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={`Copy ${label}`}
          className="text-ink-muted hover:text-amber-accent transition-colors shrink-0 cursor-pointer"
        >
          {copied ? <Check className="w-4 h-4 text-studio-green" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export function LocalSetupView({ serverConfig }: LocalSetupViewProps) {
  return (
    <div className="max-w-3xl mx-auto px-6 py-10 space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">Run JamCut locally</h1>
        <p className="text-sm sm:text-base text-ink-secondary leading-relaxed">
          Everything you record stays on your computer or goes straight through your own server
          process to the Gemini API—with no third-party database or cloud account required.
        </p>
      </div>

      {/* Server key readiness */}
      <div className="bg-surface border border-hairline rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold text-ink">Current environment</p>
          <p className="text-xs text-ink-secondary">
            {serverConfig?.apiKeyConfigured
              ? 'Server-side GEMINI_API_KEY is detected and ready.'
              : 'GEMINI_API_KEY is not set yet. Add it to your .env file (or Settings > Secrets) and restart.'}
          </p>
        </div>
        <span
          className={`text-xs font-medium ${
            serverConfig?.apiKeyConfigured ? 'text-studio-green' : 'text-amber-accent'
          }`}
        >
          {serverConfig?.apiKeyConfigured ? 'Ready' : 'Setup needed'}
        </span>
      </div>

      {/* Local hosting steps */}
      <div className="bg-surface border border-hairline rounded-xl p-6 space-y-5">
        <h2 className="text-lg font-semibold text-ink">Hosting on your own computer</h2>
        <p className="text-sm text-ink-secondary leading-relaxed">
          Requires Node.js 22 or newer and your own Gemini API key from Google AI Studio.
        </p>

        <div className="space-y-4">
          <CommandBlock label="1. Install dependencies" command="npm install" />
          <CommandBlock
            label="2. Create your local .env file"
            command='cp .env.example .env && echo "GEMINI_API_KEY=your_key_here" > .env'
          />
          <CommandBlock label="3. Start JamCut locally on port 3000" command="npm run dev" />
          <CommandBlock
            label="4. Production build (optional)"
            command="npm run build && NODE_ENV=production npm start"
          />
        </div>
      </div>

      {/* How privacy & efficiency work */}
      <div className="bg-surface border border-hairline rounded-xl divide-y divide-hairline">
        <div className="p-5 space-y-1.5">
          <h3 className="text-sm font-semibold text-ink">Browser 16 kHz mono resampling</h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Before uploading, JamCut uses your browser’s Web Audio engine to render a 16-bit mono
            16 kHz WAV copy for analysis—cutting upload sizes drastically on stereo studio WAVs
            while keeping your full-quality original file locally for playback and WAV clip exports.
          </p>
        </div>

        <div className="p-5 space-y-1.5">
          <h3 className="text-sm font-semibold text-ink">Data privacy & paid billing tier</h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Your API key stays strictly on the local server and is never sent to the browser. When
            you attach a billing-enabled (paid tier) API key, Google does not use your uploaded
            recordings or feedback to train models. Instant reviews also run in stateless mode and
            delete temporary uploaded files after finishing.
          </p>
        </div>

        <div className="p-5 space-y-1.5">
          <h3 className="text-sm font-semibold text-ink">Overnight Batch mode (50% off)</h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Batch jobs are submitted asynchronously through the Gemini Batch API at half the
            standard price with up to a 24-hour turnaround. Completed reviews and job records save
            directly to <span className="font-mono text-ink">data/store.json</span>, and original
            audio stays cached in your browser’s IndexedDB so waveforms reconnect automatically.
          </p>
        </div>
      </div>
    </div>
  );
}
