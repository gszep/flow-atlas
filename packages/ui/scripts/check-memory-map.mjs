/** Test-only synthetic workspace; the demo panel, shaders and renderer are real.
 * --release substitutes only the served bundle's final bootstrap call in this isolated
 * browser. It does not download publication data or run the projection. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import ts from "typescript";

const [url, screenshot, mode] = process.argv.slice(2);
if (!url || !["127.0.0.1", "flow.gszep.com"].includes(new URL(url).hostname))
	throw Error("Pass the local Vite URL or the production demo URL");
const release = mode === "--release";
const browser = await chromium.launch({
	channel: "chrome",
	headless: true,
	args: [
		"--enable-unsafe-webgpu",
		"--ignore-gpu-blocklist",
		...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
	],
});
try {
	const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const fixture = `
		const device=await (await navigator.gpu.requestAdapter()).requestDevice();
		device.addEventListener('uncapturederror',e=>{throw Error(e.error.message)});
		const buf=(a)=>{const b=device.createBuffer({size:a.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(b,0,a);return b;};
		const n=4096,bounds={minX:0,minY:0,maxX:1,maxY:1},labels=new Uint32Array(n),positions=new Float32Array(n*2);
		for(let i=0;i<n;i++){
			const g=i%8,j=Math.floor(i/8),t=2*Math.PI*j*0.6180339,r=0.075*Math.sqrt((j+0.5)/512);
			const x=0.5+0.31*Math.cos(g*Math.PI/4), y=0.5+0.31*Math.sin(g*Math.PI/4);
			positions[2*i]=x+r*Math.cos(t);positions[2*i+1]=y+r*Math.sin(t);
			if(g<7)labels[i]=(1<<g)|(j%5===0?2:0);
		}
		const embedding=buf(positions),colors=buf(new Uint32Array(n).fill(0xff787878));
		const workspace={n,embedding,bounds,labels:buf(labels),words:1,populations:memoryLeaves,samples:[{name:'Synthetic A'},{name:'Synthetic B'}],channels:[],channelBuffers:[],sampleId:buf(Uint32Array.from({length:n},(_,i)=>i<2048?0:1))};
		const renderer=new PointRenderer(device,document.querySelector('canvas'));
		renderer.setData(embedding,colors,n,bounds);
		document.querySelector('#loading-overlay').hidden=true;document.querySelector('#demo-panel').hidden=false;
		let scope=null;
		const panel=new DemoPanel(device,workspace,memoryLeaves.map((name,index)=>({name,index,id:'ref:'+index,count:null})),renderer,colors,1<<20,'synthetic',()=>scope,async()=>{},async()=>{});
		// Emulate the loader's sample change and completed base-color repaint, not its GPU result.
		globalThis.testScope=()=>{scope=1;panel.onSampleChanged();device.queue.writeBuffer(colors,0,new Uint32Array(2048));panel.onColorsChanged();};
		await renderer.draw(true);
	`;
	await page.route("**/publication/**", () => {
		throw Error("Acceptance must not download publication data");
	});
	if (release) {
		await page.route("**/assets/*.js", async (route) => {
			const response = await route.fetch();
			const code = await response.text();
			const ast = ts.createSourceFile(
				"app.js",
				code,
				ts.ScriptTarget.Latest,
				true,
				ts.ScriptKind.JS,
			);
			const symbol = (method) => {
				const classes = ast.statements.filter(
					(s) => ts.isClassDeclaration(s) && s.members.some((m) => m.name?.text === method),
				);
				assert.equal(classes.length, 1);
				return classes[0].name.text;
			};
			const entry = ast.statements.at(-1);
			assert.match(entry.getText(ast), /^\w+\(\)\.catch\(\w+\);$/);
			const setup = `const DemoPanel=${symbol("queueHighlight")},PointRenderer=${symbol("dataToScreen")},memoryLeaves=["CD4 | CM","CD4 | EM","CD4 | EMRA","Treg | Memory","CD8 | CM","CD8 | EM","CD8 | EMRA"];`;
			await route.fulfill({
				response,
				body: `${code.slice(0, entry.getStart(ast))}\n{${setup}\n${fixture}}`,
			});
		});
	} else {
		if (new URL(url).hostname !== "127.0.0.1") throw Error("Use --release on the served site");
		await page.route("**/src/main.ts", (route) =>
			route.fulfill({
				contentType: "application/javascript",
				body: `import {DemoPanel} from '/src/demo-panel.ts';import {PointRenderer} from '/src/renderer.ts';import {memoryLeaves} from '/src/violin-answer.ts';\n${fixture}`,
			}),
		);
	}
	await page.route("**/api/demo/config", (r) =>
		r.fulfill({ json: { agentConfigured: false, speechConfigured: false } }),
	);
	await page.goto(url);
	await page.locator("#demo-dictate").waitFor();
	await page.keyboard.press("/");
	await page.locator("#demo-prompt").fill("highlight the memory cells");
	await page.locator("#demo-send").tap();
	const summary = page.locator(".memory-chip summary");
	await summary.filter({ hasText: "3,584 visible memory cells" }).waitFor();
	assert.match(await summary.innerText(), /3,584 visible memory cells/);
	assert.equal(await page.locator(".memory-label").count(), 7);
	assert.equal(await page.locator(".density-outline").count(), 7);
	assert.equal(await page.locator("#voice-sheet").getAttribute("aria-hidden"), "true");
	assert.equal(await page.locator(".inspection").count(), 0);
	if (screenshot) await page.screenshot({ path: screenshot });
	await summary.tap();
	assert.match(await page.locator(".memory-chip p").innerText(), /not new gates/);
	await page.evaluate(() => globalThis.testScope());
	await summary.filter({ hasText: "1,792 visible memory cells" }).waitFor();
	await summary.tap();
	assert.match(await page.locator(".memory-chip p").innerText(), /Synthetic B/);
	await page.getByRole("button", { name: "Clear memory highlight" }).tap();
	await summary.waitFor({ state: "hidden" });
	assert.equal(await page.locator(".density-outline").count(), 0);
	await page.goto(new URL("/#memory-highlight", url).href);
	await page.reload();
	await summary.filter({ hasText: "3,584 visible memory cells" }).waitFor();
	assert.deepEqual(errors, []);
	console.log(
		"390×844: 3,584 unique visible events, seven anchored labels/outlines, no answer sheet, cleared successfully.",
	);
} finally {
	await browser.close();
}
