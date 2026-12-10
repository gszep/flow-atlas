# Interactive population demo

## Walkthrough

1. Open the publication map. Tap the bottom microphone to record “How many events are in each sample?”. The map stays in view. Read the dotted waveform from left to right: taller stacks mark louder moments. Tap **×** to discard, **■** to stop and edit, or **↑** to run the finalized question directly, without another Ask button or preview. Timeout, cancellation and incomplete finalization never submit. Hold the microphone or press `/` to type or open workspace tools. Press Escape to cancel a recording or return to the map.
2. Open **Workspace evidence** for the sample-by-sample numbers. **Count reference NAME** uses the selected scope; **Compare reference NAME** compares samples. Both require a unique imported reference name. Missing coverage is unknown, not a negative finding. These queries use loaded metadata and do not call the model.
3. Ask **“Show me the violin plots for the memory cells”** or open `/#memory-violins`. The chart shows CD45RA and CCR7 for the selected sample or all samples without a model call. Open **Basis** for the gates and method. An open-ended follow-up uses the agent; the stop square cancels it even if the sheet is closed. Tool previews are not full receipts.
4. Open **Check or correct this answer**. Dictate or type a note; **Use note in follow-up** creates an editable question, not an automatic submission. To keep or replay an assessment, explicitly download the review JSON. Reviews are not automatically collected or used for training.
5. Lasso, map navigation, channel distributions and human naming are still available for inspection. Existing population protections apply.
6. Review files can contain questions, sample names, metadata, tool previews and notes. Keep them private; reviewed development cases are not an independent held-out evaluation.
7. **Reset demo** clears population/conversation state, stops work/recording and revokes
   the shared session. Reload creates fresh local demo state. **Clear cached data and
   reload** also clears only FlowAtlas's owned IndexedDB entries after pending writes drain.

Human and accepted populations cannot be renamed or removed by agent tools. Refinements
are new selections with an explicit parent reference. These exploratory embedding/display
selections are not raw-channel gates, and suggested biological names are not validated identities.
Reference selections use existing imported WSP annotations; their reuse is not de novo discovery.

Ask **“highlight the memory cells”** or open `/#memory-highlight` to see the visible members of the companion’s
CD4/CD8 CM, EM and EMRA and Treg Memory gates directly on the map. The count
does not double-count overlaps. Tap the count for the label basis, or **×** to
restore your previous view. Contours track concentrations of labelled events;
they may have separate islands and are not boundaries for classifying cells.

## Using a human correction to check the next version

For a measured count table, **Download as checked** makes its counts explicit expectations. To record a disagreement, add a note and optionally specify a sample and expected whole count or `unknown`, then **Download correction**. On a candidate checkout (Node 24), run:

```sh
node packages/ui/scripts/replay-review.mjs /private/path/to/review.json
```

The runner executes the current metadata-question code against the saved input summary. A checked table must reproduce the sample identities, counts and all-event denominators. A targeted correction checks only its named sample and expected count. Exit codes are 0 for agreement, 1 for discrepancy, and 2 for a malformed/non-scorable case. No model call, event-file processing or checkout change occurs. Prose-only reviews and model interpretations are **not scored**. A passing replay does not test speech recognition, upstream GPU gating, compensation, or phenotype validity. A failed review is a case to investigate, not authority to change the model, gate, or source annotation.

## Distribution and state contract

Legend counts cover **all workspace samples**, even when only one sample is displayed. New analyses use the selected sample index, not an inferred patient identity; saved selections retain their original scope. Display filters do not change source events or the embedding, and group/population filters do not limit statistics. If an eligible nonempty sample has skipped gates or lacks a uniquely evaluated reference leaf, coverage is unknown: the legend omits its count and a reference analysis in that scope refuses to report a measurement. An empty sample intersection is a known zero.

`show_violin_plots` draws 1–3 markers for the deduplicated union of 1–8 populations in sample scope without changing the map. WebGPU computes membership, finite counts, extrema and 128-bin histograms over all events in bounded windows. Each marker has its own display-transformed scale and approximate binned median. Missing values are reported, not zero-filled. These distributions do not test significance, measure raw fluorescence, or apply additional compensation.

Selections are definition-only in-memory objects bound to the current dataset/embedding
identity. GPU masks are temporary and serialized rather than retained per population.
Named-population mutations require `expectedRevision`; old asynchronous analyses cannot
overwrite later edits. There is no persistent community workspace or cross-browser document
database in this demo. Camera motion remains live point rendering, not raster preview tiles.

## Agent and MCP

The backend calls the existing Claude Cloudflare Worker's Messages subset. It uses the
configured fast model, a fixed tool allowlist, bounded history/output, automatic tool
choice and explicitly disabled thinking. It normalizes direct tool-caller metadata and
rejects truncated/refused/invalid tool responses. Only aggregate summaries go to the model.
Browser code executes the validated tools and displays their actual results; there is no
generated-code execution or arbitrary network/filesystem tool.

An unfinished lasso is preserved automatically when asking the agent to act. Routine
reversible proposal/view actions proceed without a second permission question. The
`combine_populations` tool forms a deduplicated GPU union; creation and combination
show/frame their result and return display state. `inspect_view` reports the current
renderer frame, camera and displayed layers. Coloured proposals remain visible together,
with selected overlays in front of grey context points.

`Copy MCP connection` gives a session-scoped Streamable HTTP connection to
`/api/demo/mcp`. The same demo tools execute through the connected browser. External
MCP requires that browser to remain open. Stop/reset/reconnect invalidates old polling,
commands have deadlines and cancellation checks, and mutations check their command lease
again after analysis. Results are not reported as complete when acknowledgment fails.
Transport failure after a mutation can leave an uncertain outcome: inspect state before
retrying, rather than automatically repeating a write.

Every imported reference now has an inspectable `ref:<index>` identifier. Reference
indices and exact unambiguous names also resolve. `inspect_population` can inspect
`all` or compute overlap via `within=<population id>`; `create_population` uses that
same `within` argument for actual GPU intersection membership. `refines` alone is
provenance and permits an expanded correction. Selecting a population can frame
its measured embedding bounds. Marker interpretation should compare measured
profiles/overlaps, not infer purity or positivity from arbitrary transformed medians.

Runtime configuration (secret values must come from the backend secret store):

| Variable | Purpose |
|---|---|
| `FLOW_CLAUDE_WORKER_URL` | Verified HTTPS origin, no path or query |
| `FLOW_CLAUDE_WORKER_TOKEN` | Backend-only application credential |
| `FLOW_CLAUDE_MODEL` | Full supported model ID; tested here with `claude-haiku-5-5` |
| `FLOW_DEMO_ORIGIN` | Exact browser origin for Origin validation |
| `FLOW_DEEPGRAM_WORKER_URL` | Verified Kotoleaf HTTPS origin |
| `FLOW_DEEPGRAM_WORKER_TOKEN` | Current shared dictation credential, backend only |
| `FLOW_DICTATION_ENABLED` | Set to `false` to disable dictation ticket issuance |
| `FLOW_TRUST_PROXY_HOPS` | `1` only behind the configured trusted platform proxy; otherwise use peer IP |

One instance is required for the process-local session/command state. Sessions expire after
one hour; there are at most 64, with at most eight outstanding per visitor IP. Model calls
are capped at two concurrently and one per session, with a sixty-call session budget and
per-IP caps of twenty/minute and 120/hour. Upstream credentials are not
logged. Origin checks, body limits, fixed upstream origins and typed tools remain required.

## Spoken confirmations

Hold the microphone or press `/` to open the question sheet, then turn on
**Spoken confirmations** beside **Ask**. This device remembers the setting.
Completed typed and dictated questions get one short confirmation, not a reading
of the answer. Starting another recording stops playback. If Chrome has no local
voice, the answer stays on screen and nothing is spoken. No speech-output service,
credentials or microphone permission are needed for confirmations.

## EN/JA dictation

FlowAtlas uses the Kotoleaf Cloudflare Worker, not browser SpeechRecognition. A one-use,
thirty-second ticket authorizes a same-origin browser WebSocket via its subprotocol header.
The backend attaches the private Worker Authorization header. No long-lived upstream token
is present in the page, URL or frontend bundle.

AudioWorklet converts mono microphone input to 16 kHz PCM16 in 100 ms frames. Input at other
sample rates is resampled with bounded state. Tapping requests the microphone immediately;
local capture does not wait for guest authorization, a ticket, or the speech relay. Browser
permission and device startup still apply. The microphone is not warmed or recorded while idle.
Up to 80 frames (8 seconds) can wait in memory for delivery; another 8 may be in flight
from the worklet. Audio is sent in order only after authenticated Ready, paced below the
relay limit. Overflow stops recording rather than dropping the opening words. Stop flushes
the tail and releases the mic before draining the queue and requesting final text.
Cancel/reset releases audio resources and discards unsent frames. Dictating a review note only edits that note.

Every upstream stream includes `store=false` and `mip_opt_out=true`. The former disables
Kotoleaf meeting/transcript storage for FlowAtlas only; it does not assert that no processing
occurs at Deepgram. The latter opts out of Deepgram model-improvement use. Other applications
using the shared Worker/token retain their own policies.

FlowAtlas limits admission independently of the shared Worker:
- Per visitor IP: 360 demo-API requests/minute, 10 session creations/minute,
  6 dictation starts/minute and 30/hour, across sessions.
- Per session: 12 dictation starts and one active speech stream.
- Per instance: two active speech streams; maximum 90 seconds each; audio/frame,
  byte-rate and queued-byte caps. The browser stops recording at 60 seconds.

These are in-memory admission controls, not a durable financial spending cap; restarts
reset counters and rolling revisions can overlap. A missing/expired ticket, wrong Origin/IP,
replay, overload or disabled relay fails closed. Do not trust arbitrary client-supplied
forwarding headers; configure and verify the platform proxy boundary before enabling it.

To shut off new dictation admissions, update the service's `FLOW_DICTATION_ENABLED=false`
configuration. Existing streams remain bounded by their deadline and close on instance
shutdown. This does not alter the shared Kotoleaf Worker or throttle other applications.

## Acceptance evidence

Tests cover membership/histograms, source/target ownership, revision guards, actor protections,
client tool roundtrips, cancellation/reconnection, API isolation/limits and WebSocket transport.
Native-browser testing exercises actual lasso distributions, the live Claude Worker, MCP
state sharing and reset. Browser audio acceptance uses synthetic EN/JA speech through a real
MediaStream, AudioWorklet and the live relay/Worker; it does not prove physical microphone
quality, actual-phone performance, or long-session recognition accuracy.

To check the recording footer without a microphone, transcription charge or screenshot,
run `node packages/ui/scripts/check-voice-footer.mjs <demo-url>` with headless Chrome
and WebGPU available. It loads the map at 390 × 844, substitutes a synthetic microphone
and relay responses, and checks cancel, edit, send and review-note behavior.
