/** Mobile-size browser acceptance. Synthetic audio/transcripts only; no paid API calls. */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = process.argv[2];
if (!url) throw new Error("Pass the URL of a running publication demo.");
// Use a fresh, task-owned disk profile so Chrome can read the full publication
// blobs. Playwright removes this temporary profile when the context closes.
const context = await chromium.launchPersistentContext("", {
	headless: true,
	viewport: { width: 390, height: 844 },
	hasTouch: true,
	channel: process.env.CHROME_CHANNEL || "chrome",
	args: [
		"--enable-unsafe-webgpu",
		"--ignore-gpu-blocklist",
		...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
	],
});
try {
	const page = context.pages()[0] ?? (await context.newPage());
	const speech = "Describe the current map.";
	let agentCalls = 0;
	if (new URL(url).hostname === "127.0.0.1") {
		await page.route("**/api/demo/config", (route) =>
			route.fulfill({
				json: { speechConfigured: true, agentConfigured: true, model: "test-only" },
			}),
		);
	}
	await page.route("**/api/demo/agent", (route) => {
		agentCalls++;
		const payload = route.request().postDataJSON();
		assert.equal(JSON.parse(payload.messages[0].content[0].text).request, speech);
		return route.fulfill({
			json: {
				stop_reason: "end_turn",
				content: [{ type: "text", text: "The publication map is visible." }],
			},
		});
	});
	await page.route("**/api/demo/session", (route) =>
		route.fulfill({ json: { token: "test-only", expiresAt: Date.now() + 60000 } }),
	);
	await page.route("**/api/demo/speech-ticket", (route) =>
		route.fulfill({ json: { ticket: "test-only", expiresAt: Date.now() + 30000 } }),
	);
	await page.routeWebSocket("**/api/demo/speech", (socket) => {
		socket.onMessage((data) => {
			if (typeof data !== "string") {
				socket.send(
					JSON.stringify({ type: "Results", channel: { alternatives: [{ transcript: speech }] } }),
				);
			} else if (JSON.parse(data).type === "Finalize") {
				socket.send(
					JSON.stringify({
						type: "Results",
						is_final: true,
						channel: { alternatives: [{ transcript: speech }] },
					}),
				);
				socket.send('{"type":"Metadata"}');
			}
		});
		socket.send('{"type":"Ready"}');
	});
	await page.addInitScript(() => {
		// Stub output as well as input: this checks dispatch and capture ordering, not audibility.
		window.confirmations = [];
		window.testVoices = [];
		const synth = Object.assign(new EventTarget(), {
			getVoices: () => window.testVoices,
			speak: ({ text, voice }) => {
				window.confirmations.push({ text, local: voice.localService });
				window.outputActive = true;
			},
			cancel: () => {
				window.outputActive = false;
			},
		});
		Object.defineProperty(window, "speechSynthesis", { value: synth });
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			value: class {
				constructor(text) {
					this.text = text;
				}
			},
		});
		window.captureCalls = 0;
		navigator.mediaDevices.getUserMedia = async () => {
			if (window.outputActive) throw new Error("Capture started while speaking");
			window.captureCalls++;
			const context = new AudioContext();
			const tone = context.createOscillator();
			const out = context.createMediaStreamDestination();
			const envelope = context.createGain();
			tone.connect(envelope).connect(out);
			for (let i = 0; i < 60; i++) {
				envelope.gain.setValueAtTime(0.002, context.currentTime + i * 0.2);
				envelope.gain.setValueAtTime(0.5, context.currentTime + i * 0.2 + 0.1);
			}
			tone.start();
			await context.resume();
			return out.stream;
		};
	});
	await page.goto(url, { waitUntil: "domcontentloaded" });
	const mic = page.locator("#demo-dictate");
	await Promise.race([
		mic.waitFor({ timeout: 240000 }),
		page
			.locator("#retry-load")
			.waitFor({ timeout: 240000 })
			.then(async () => {
				throw new Error(`Map failed to load: ${await page.locator("#status").textContent()}`);
			}),
	]);
	assert.equal(await page.evaluate(() => window.captureCalls), 0);
	async function start() {
		await mic.tap();
		await page.waitForFunction(() => {
			const c = document.querySelector("#record-meter"),
				{ width: w, height: h } = c;
			if (!c.clientWidth || document.querySelector("#record-edit").disabled) return false;
			const data = c.getContext("2d").getImageData(0, 0, w, h).data;
			const occupied = Array.from({ length: w }, (_, x) => {
				let count = 0;
				for (let y = 0; y < h; y++) if (data[(y * w + x) * 4 + 3] > 32) count++;
				return count;
			}).filter(Boolean);
			return occupied.length > 12 && Math.max(...occupied) > Math.min(...occupied) * 3;
		});
		const box = await page.locator("#record-bar").boundingBox();
		assert.ok(
			box && box.x >= 0 && box.x + box.width <= 390 && box.y > 700,
			`Footer bounds ${JSON.stringify(box)}; status: ${await page.locator("#demo-status").textContent()}`,
		);
	}
	await start();
	assert.equal(await page.locator("#voice-sheet").getAttribute("aria-hidden"), "true");
	await page.locator("#record-cancel").tap();
	await page.keyboard.press("/");
	const toggle = page.getByRole("button", { name: "Spoken confirmations" });
	assert.equal(await toggle.getAttribute("aria-pressed"), "false");
	await toggle.tap();
	assert.match(await toggle.innerText(), /no local voice/);
	await page.evaluate(() => {
		window.testVoices = [
			{ lang: "en-US", localService: false },
			{ lang: "en-US", localService: true },
		];
		window.speechSynthesis.dispatchEvent(new Event("voiceschanged"));
	});
	assert.match(await toggle.innerText(), /: on$/);
	const prompt = page.locator("#demo-prompt");
	assert.equal(await prompt.inputValue(), "");
	await prompt.fill("Draft ");
	await start();
	await page.locator("#record-cancel").tap();
	assert.equal(await prompt.inputValue(), "Draft ");
	await prompt.fill("");
	await start();
	await page.locator("#record-edit").tap();
	await page.waitForFunction(() => document.activeElement?.id === "demo-prompt");
	assert.equal(await prompt.inputValue(), speech);
	assert.equal(await page.locator(".inspection").count(), 0);
	await prompt.fill("");
	await page.keyboard.press("Escape");
	const directViews = await page.evaluateHandle(() => {
		const views = [];
		new MutationObserver((records) => {
			for (const r of records) views.push(r.oldValue);
		}).observe(document.querySelector("#demo-panel"), {
			attributes: true,
			attributeFilter: ["data-view"],
			attributeOldValue: true,
		});
		return views;
	});
	await start();
	await page.locator("#record-send").tap();
	await page.locator("#demo-inspections .inspection").waitFor();
	assert.ok(
		!(await directViews.jsonValue()).some((view) => view === "compose" || view === "working"),
		"send must not open an intermediate sheet",
	);

	assert.deepEqual(await page.evaluate(() => window.confirmations), [
		{ text: "Reply ready.", local: true },
	]);
	await page.getByText("Check or correct this answer", { exact: true }).tap();
	await page.getByRole("button", { name: "Dictate / stop note" }).tap();
	await page.waitForFunction(() => document.querySelector("#record-edit")?.disabled === false);
	assert.ok(await page.locator("#record-send").isHidden());
	await page.locator("#record-edit").tap();
	const note = page.getByRole("textbox", { name: "Review note" });
	await page.waitForFunction(
		() => document.activeElement?.getAttribute("aria-label") === "Review note",
	);
	assert.equal(await note.inputValue(), speech);
	assert.equal(await page.locator("#demo-inspections .inspection").count(), 1);
	assert.equal(agentCalls, 1);

	assert.equal(await page.evaluate(() => window.confirmations.length), 1);
	await mic.focus();
	await page.keyboard.press("/");
	await prompt.fill("Highlight the memory cells");
	await page.locator("#demo-send").tap();
	await page.waitForFunction(() => window.confirmations.length === 2);
	assert.match(
		await page.locator(".memory-chip summary").innerText(),
		/^[\d,]+ visible memory cells$/,
	);
	assert.deepEqual(await page.evaluate(() => window.confirmations[1]), {
		text: "Memory cells highlighted.",
		local: true,
	});
	console.log(
		"390×844: idle, spatial waveform, cancel/restore, stop/edit, one direct agent request and review note passed.",
	);
} finally {
	await context.close();
}
