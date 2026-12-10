import type { Inspection } from "./inspection-review.js";

// Fixed phrases only: never pass a prompt, sample name, note or model output to a voice.
type CompletedResult =
	| Pick<Inspection, "local" | "violin" | "toolTrace">
	| { visibleMemoryCount: number };
export function confirmation(turn: CompletedResult) {
	if ("visibleMemoryCount" in turn)
		return turn.visibleMemoryCount
			? "Memory cells highlighted."
			: "No visible memory cells matched.";
	if (turn.toolTrace.some((event) => event.type === "error"))
		return "See the answer for tool errors.";
	if (turn.violin) return turn.violin.count ? "Distribution plot ready." : "No events in the plot.";
	if (!turn.local) return "Reply ready.";
	const { rows } = turn.local;
	if (!rows.length) return "No count available.";
	if (rows.some((row) => row.count === null)) return "The total is unknown.";
	if (rows.every((row) => row.count === 0)) return "Zero events counted.";
	return rows.length === 1 ? "Sample count ready." : "Sample counts ready.";
}

const preference = "flowatlas.spoken-confirmations.v1";

export class SpokenFeedback {
	private voice: SpeechSynthesisVoice | undefined;
	private enabled = false;
	private current: SpeechSynthesisUtterance | undefined;

	constructor(button: HTMLButtonElement, signal: AbortSignal) {
		const synth = window.speechSynthesis;
		button.hidden = !synth || !window.SpeechSynthesisUtterance;
		if (button.hidden) return;
		try {
			this.enabled = localStorage.getItem(preference) === "on";
		} catch {
			// Storage may be blocked; keep the preference for this page only.
		}
		const refresh = () => {
			try {
				const voices = synth.getVoices().filter((v) => v.localService === true);
				this.voice =
					voices.find((v) => /^en\b/i.test(v.lang)) ?? voices.find((v) => v.default) ?? voices[0];
			} catch {
				this.voice = undefined;
			}
			button.setAttribute("aria-pressed", String(this.enabled));
			button.textContent = `Spoken confirmations: ${!this.enabled ? "off" : this.voice ? "on" : "no local voice"}`;
		};
		refresh();
		synth.addEventListener("voiceschanged", refresh, { signal });
		button.addEventListener(
			"click",
			() => {
				this.enabled = !this.enabled;
				if (!this.enabled) this.stop();
				try {
					localStorage.setItem(preference, this.enabled ? "on" : "off");
				} catch {
					// Session-only preference.
				}
				refresh();
			},
			{ signal },
		);
		signal.addEventListener("abort", () => this.stop(), { once: true });
	}

	stop() {
		if (!this.current) return;
		this.current = undefined;
		try {
			window.speechSynthesis?.cancel();
		} catch {
			// Unavailable speech must not prevent microphone capture.
		}
	}

	speak(turn: CompletedResult) {
		// Submitting by touch or keyboard already activates Chrome (including after reload).
		if (!this.enabled || !this.voice || navigator.userActivation?.hasBeenActive === false) return;
		try {
			const utterance = new SpeechSynthesisUtterance(confirmation(turn));
			utterance.voice = this.voice;
			utterance.lang = this.voice.lang;
			this.stop();
			this.current = utterance;
			utterance.onend = utterance.onerror = () => {
				if (this.current === utterance) this.current = undefined;
			};
			window.speechSynthesis.speak(utterance);
		} catch {
			this.current = undefined;
			// No retries, deferred announcements or remote/default-voice fallback.
		}
	}
}
