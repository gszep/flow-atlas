import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmation, SpokenFeedback } from "../src/spoken-feedback.js";

describe("fixed spoken confirmations", () => {
	const withCounts = (...counts: (number | null)[]) => ({
		toolTrace: [],
		local: {
			answer: "private answer",
			basis: "private basis",
			rows: counts.map((count, sampleIndex) => ({
				count,
				sampleIndex,
				events: 10,
				sample: "private",
			})),
		},
	});
	it("never implies a positive count for an unknown, missing or empty result", () => {
		expect(confirmation({ visibleMemoryCount: 0 })).toBe("No visible memory cells matched.");
		expect(confirmation({ visibleMemoryCount: 42 })).toBe("Memory cells highlighted.");
		expect(confirmation(withCounts())).toBe("No count available.");
		expect(confirmation(withCounts(0, 0))).toBe("Zero events counted.");
		expect(confirmation(withCounts(1, null))).toBe("The total is unknown.");
		expect(confirmation(withCounts(2))).toBe("Sample count ready.");
		expect(confirmation(withCounts(2, 5))).toBe("Sample counts ready.");
	});
	it("acknowledges a reply without claiming tool success", () => {
		expect(confirmation({ local: null, toolTrace: [] })).toBe("Reply ready.");
		expect(
			confirmation({ local: null, toolTrace: [{ type: "error", tool: "", summary: "" }] }),
		).toBe("See the answer for tool errors.");
	});
});

describe("device output", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("restores opt-in, never falls back to remote voices, and does not replay missed replies", () => {
		const synth = Object.assign(new EventTarget(), {
			getVoices: () => [{ localService: false, lang: "en-US" }],
			speak: vi.fn(),
			cancel: vi.fn(),
		});
		class Utterance {
			constructor(readonly text: string) {}
		}
		vi.stubGlobal("window", { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance });
		vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
		const activation = { hasBeenActive: false };
		vi.stubGlobal("navigator", { userActivation: activation });
		const storage = { getItem: () => "on", setItem: vi.fn() };
		vi.stubGlobal("localStorage", storage);
		const button = Object.assign(new EventTarget(), { setAttribute: vi.fn() });
		const lifetime = new AbortController();
		const feedback = new SpokenFeedback(button as unknown as HTMLButtonElement, lifetime.signal);
		const done = { local: null, toolTrace: [] };
		activation.hasBeenActive = true;
		feedback.speak(done);
		expect(synth.speak).not.toHaveBeenCalled();
		activation.hasBeenActive = false;
		synth.getVoices = () => [{ localService: true, lang: "en-GB" }];
		synth.dispatchEvent(new Event("voiceschanged"));
		feedback.speak(done);
		expect(synth.speak).not.toHaveBeenCalled();
		activation.hasBeenActive = true;
		feedback.speak(done);
		expect(synth.speak).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ text: "Reply ready.", lang: "en-GB" }),
		);
		button.dispatchEvent(new Event("click"));
		expect(storage.setItem).toHaveBeenCalledWith("flowatlas.spoken-confirmations.v1", "off");
		expect(synth.cancel).toHaveBeenCalledOnce();
		feedback.speak(done);
		expect(synth.speak).toHaveBeenCalledOnce();
		lifetime.abort();
	});
});
