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
	const speech = "How many events are in each sample?";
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
		return route.abort();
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
		window.captureCalls = 0;
		navigator.mediaDevices.getUserMedia = async () => {
			window.captureCalls++;
			const context = new AudioContext();
			const tone = context.createOscillator();
			const out = context.createMediaStreamDestination();
			tone.connect(out);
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
		await page.waitForFunction(
			() => Number(document.querySelector("#record-meter").style.getPropertyValue("--level")) > 0,
		);
		const box = await page.locator("#record-bar").boundingBox();
		assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y > 700);
	}
	await start();
	assert.equal(await page.locator("#voice-sheet").getAttribute("aria-hidden"), "true");
	await page.locator("#record-cancel").tap();
	await page.keyboard.press("/");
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
	await start();
	await page.locator("#record-send").tap();
	await page.locator("#demo-inspections .inspection").waitFor();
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
	assert.equal(agentCalls, 0);
	console.log(
		"390×844: idle, live signal, cancel/restore, stop/edit, send/local answer and review note passed.",
	);
} finally {
	await context.close();
}
