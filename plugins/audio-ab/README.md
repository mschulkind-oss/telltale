# `audio-ab` plugin

Shared-timeline A/B audio comparison player and listening-queue ergonomics contributed by `potato-music-lab`.

## Files

- `audioTransport.ts` — Zero-dependency transport state machine, keyboard shortcut handler, playback-safe live-sync deferral helper, and listening-inbox sorter.
- `audioTransport.test.ts` — Unit tests runnable directly with Node 24's built-in runner (`node --test plugins/audio-ab/*.test.ts`).
- `AudioABPlayer.astro` — Drop-in Astro island component styled exclusively with `src/styles/studio-light.css` tokens (Warm Paper + Crisp Gallery, zero hover-zoom/fade, zero horizontal scroll strips).

## Design contract

### 1. One shared timeline and transport
Separate native `<audio>` players are not a valid A/B interface. `AudioABPlayer.astro` uses a single `<audio>` element and a single shared transport bar so switching clips keeps the exact playhead position (`currentTime`) and play/pause state.

### 2. Keyboard shortcuts
- `Space` — toggle play/pause
- `1`–`9` — switch clip by 1-based index
- `ArrowLeft` / `ArrowRight` — seek `-5s` / `+5s`
- `L` — toggle loop

Shortcuts are ignored when focus is inside an editable element (`<input>`, `<textarea>`, `<select>`, or `contentEditable`).

### 3. Gain-semantics disclosure
Every clip declares `gainMode`:
- `'matched-body'` — loudness/body-matched for timbral A/B comparison.
- `'raw-dynamics'` — unnormalized or dynamic-range-preserving output (avoid assuming level differences are timbral).
- `'custom'` — disclosed explicitly via `gainNote`.

Optional `peakDbfs` values render alongside the pill using tabular monospace figures.

### 4. Playback-safe live sync
Listening pages must never auto-reload, swap clips, move the playhead, or interrupt playback.
- `shouldDeferLiveSync(state)` returns `true` while playing.
- `AudioABPlayer.astro` toggles `data-audio-playing="true|false"` on its root element so host portals can defer reloads whenever `document.querySelector('[data-audio-playing="true"]')` matches (alongside open `<dialog>` elements).
- When a new version arrives during playback, show the explicit `data-update-notice` banner with a manual Refresh button that stops playback only when clicked.

### 5. Listening inbox vs. journal record
- **The queue is an inbox, not a gallery:** keep only open items (`ready-for-owner`, `awaiting-feedback`, `working`) ordered by `sortListeningInbox(items)`.
- **Answered items leave the queue** once evaluated; keep their clips, dispositions (`active`, `good`, `superseded`, `rejected`), and notes in the experiment journal as the permanent record.
