import { createStorage } from "@flow-atlas/compute";
import { type AgentEvent, DemoAgent } from "./demo-agent.js";
import { DemoCommands } from "./demo-commands.js";
import { type DemoPopulation, DemoPopulations, populationName } from "./demo-populations.js";
import { DemoToolError } from "./demo-tool-errors.js";
import { Dictation } from "./dictation.js";
import { type Inspection, observeTurn } from "./inspection-review.js";
import {
	type DensityShape,
	densityShape,
	drawMemoryShapes,
	gridSide,
	memoryReferences,
	wantsMemoryMap,
} from "./memory-map.js";
import { type ReferencePopulation, resolvePopulation } from "./population-lookup.js";
import { referenceCoverage } from "./reference-coverage.js";
import type { PointRenderer } from "./renderer.js";
import { reviewCard } from "./review-card.js";
import {
	intersectSelections,
	type Point,
	type SelectionAnalysis,
	SelectionEngine,
	type SelectionSpec,
	unionSelections,
	validateSelectionSpec,
} from "./selection-engine.js";
import { scopeToSample, selectionSampleTotal, selectionScope } from "./selection-scope.js";
import { SpokenFeedback } from "./spoken-feedback.js";
import {
	companionMemoryPlot,
	isCompanionMemoryUnion,
	memoryPlotQuestion,
	plotMarkers,
	requestsCompanionMemoryPlot,
	type ViolinAnswer,
	violinSummary,
} from "./violin-answer.js";
import { violinPlots } from "./violin-plots.js";
import { drawVoiceWaveform } from "./voice-waveform.js";
import type { LoadedWorkspace } from "./workspace.js";
import { workspaceQuestion } from "./workspace-questions.js";

const NS = "http://www.w3.org/2000/svg";
const object = (value: unknown): Record<string, unknown> => {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Tool input must be an object");
	return value as Record<string, unknown>;
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const recordLabel = "Record a question. Hold or press / to type or open workspace tools.";
export class DemoPanel {
	private readonly store = new DemoPopulations();
	private readonly agent = new DemoAgent();
	private readonly commands = new DemoCommands();
	private mcpToken: string | null = null;
	private lifecycleBusy = false;
	private readonly dictation: Dictation;
	private readonly spoken: SpokenFeedback;
	private speechBase = "";
	private voiceSending = false;
	private dockRevision = 0;
	private dockSampleRevision = 0;
	private speechTarget: HTMLTextAreaElement | null = null;
	private modelName: string | null = null;
	private lastInspection: Pick<Inspection, "question" | "requestedView" | "answer"> | null = null;
	private speechConfigured: boolean | null = null;
	private readonly configReady: Promise<void>;
	private openingGuest: Promise<void> | null = null;
	private agentConfigured = false;
	private asking = false;
	private readonly engine: SelectionEngine;
	private readonly highlight: GPUBuffer;
	private readonly highlightSpare: GPUBuffer;
	private activeHighlight: GPUBuffer | null = null;
	private readonly mapStatus = document.createElement("div");
	private readonly memoryChip = document.createElement("section");
	private memoryActive = false;
	private visibleMemoryCount: number | null = null;
	private memoryShapes: (DensityShape & { name: string; color: string })[] = [];
	private lastDisplay: { status: string; populationIds: string[]; error?: string } = {
		status: "initial",
		populationIds: [],
	};
	private readonly overlay = document.createElementNS(NS, "svg");
	private readonly root: HTMLElement;
	private readonly controller = new AbortController();
	private operation = new AbortController();
	private generation = 0;
	private sampleRevision = 0;
	private draftRevision = 0;
	private draftBusy = false;
	private draftTask: Promise<void> | null = null;
	private selectedId: string | null = null;
	private referenceFocus: {
		id: string;
		name: string;
		source: SelectionSpec;
		analysis: SelectionAnalysis;
	} | null = null;
	private draft: { source: SelectionSpec; analysis: SelectionAnalysis } | null = null;
	private lasso = false;
	private drawing: { points: Point[]; lastX: number; lastY: number; pointer: number } | null = null;
	private hoverTimer: ReturnType<typeof setTimeout> | null = null;
	private displayRevision = 0;
	private highlightTail: Promise<void> = Promise.resolve();
	private highlightRequest: AbortController | null = null;
	private readonly analysisCache = new Map<string, SelectionAnalysis>();

	constructor(
		private readonly device: GPUDevice,
		private readonly workspace: LoadedWorkspace,
		private readonly references: readonly ReferencePopulation[],
		private readonly renderer: PointRenderer,
		private readonly colors: GPUBuffer,
		maxBinding: number,
		private readonly datasetKey: string,
		private readonly sampleScope: () => number | null,
		private readonly setMarker: (channel: string, signal?: AbortSignal) => Promise<void>,
		clearCache: () => Promise<void>,
	) {
		this.root = document.getElementById("demo-panel") as HTMLElement;
		this.root.inert = false;
		this.engine = new SelectionEngine(device, workspace, maxBinding);
		this.highlight = createStorage(device, workspace.n * 4, undefined, "demo.highlight");
		this.highlightSpare = createStorage(device, workspace.n * 4, undefined, "demo.highlight-spare");
		this.mapStatus.className = "map-agent-status";
		this.mapStatus.setAttribute("role", "status");
		this.mapStatus.textContent = "Map ready";
		this.root.innerHTML = `<section id="voice-sheet" aria-label="Ask the map" inert aria-hidden="true">
		<header><span id="sheet-label">Ask the map</span><button type="button" id="sheet-close" aria-label="Return to map">×</button></header>
		<p id="demo-status" role="status" aria-live="polite"></p>
		<textarea id="demo-prompt" rows="2" maxlength="4000" placeholder="Ask about this map…" aria-label="Question about the data"></textarea>
		<div class="demo-toolbar"><button id="demo-send" type="button">Ask</button><button id="demo-spoken" type="button" aria-label="Spoken confirmations" aria-pressed="false" title="Use a voice on this device for short confirmations"></button></div>
		<div id="demo-inspections" aria-label="Answers and evidence"></div>
		<details id="answer-history" hidden><summary>Earlier answers</summary><div id="older-inspections"></div></details>
		<details id="demo-tools"><summary>Workspace tools</summary>
		<div id="map-settings"></div>
		<details><summary>Tool activity</summary><ol id="demo-activity" aria-label="Agent tool activity" aria-live="polite"></ol></details>
		<div class="demo-toolbar"><button id="demo-pan" type="button" aria-pressed="true">Pan</button><button id="demo-lasso" type="button" aria-pressed="false">Lasso</button></div>
		<div class="demo-name"><input id="demo-name" maxlength="80" placeholder="Name this population" aria-label="Population name"><button id="demo-save" type="button" disabled>Save</button></div>
		<div id="demo-populations" aria-label="Named populations"></div>
		<details><summary id="demo-distribution-title">Channel distributions</summary><p class="demo-note">Display-transformed fluorescence. Independent channel scales; medians are histogram estimates.</p><div id="demo-violins" class="violin-grid"></div></details>
		<details id="demo-connect"><summary>External agent connection</summary><p id="demo-connection-state">Connecting…</p><button id="demo-unlock" type="button">Reconnect</button><button id="demo-mcp" type="button" disabled>Copy MCP connection</button></details>
		<details><summary>Demo data and reset</summary><button id="demo-reset" type="button">Reset demo</button><button id="demo-clear-cache" type="button">Clear cached data and reload</button></details>
		<p class="demo-note">Dictation uses Kotoleaf / Deepgram. Typing does not use the microphone.</p></details></section>
		<button id="demo-dictate" type="button" aria-pressed="false" aria-controls="voice-sheet"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3.5M9 21.5h6"/></svg><span id="mic-label"></span></button>
		<div id="record-bar" role="group" aria-label="Voice recording" hidden>
		<button id="record-cancel" type="button" aria-label="Cancel recording" title="Cancel recording">×</button>
		<canvas id="record-meter" aria-hidden="true"></canvas>
		<span id="record-time" role="timer">00:00</span>
		<button id="record-edit" type="button" aria-label="Stop to edit" title="Stop to edit"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="2" fill="currentColor"/></svg></button>
		<button id="record-send" type="button" aria-label="Stop and send question" title="Stop and send"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5"/></svg></button></div>`;
		this.setMicLabel(recordLabel);
		this.spoken = new SpokenFeedback(
			this.el("demo-spoken") as HTMLButtonElement,
			this.controller.signal,
		);
		const sidebar = document.getElementById("sidebar");
		if (sidebar) this.el("map-settings").append(sidebar, this.mapStatus);
		this.setDock("quiet");
		this.root.hidden = false;
		const bar = this.el("record-bar"),
			meter = this.el("record-meter") as HTMLCanvasElement,
			time = this.el("record-time");
		this.dictation = new Dictation({
			onWaveform: (samples, seconds) => {
				drawVoiceWaveform(meter, samples);
				const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
				if (time.textContent !== clock) time.textContent = clock;
			},
			getToken: async () => {
				await this.configReady;
				if (!this.speechConfigured || this.controller.signal.aborted) return null;
				await this.ensureGuest();
				return this.agent.connection()?.token ?? null;
			},
			onText: (finalText, interimText) => {
				if (!this.controller.signal.aborted && this.speechTarget)
					this.speechTarget.value = [this.speechBase, finalText, interimText]
						.filter(Boolean)
						.join(" ")
						.slice(0, this.speechTarget.maxLength);
			},
			onState: (state, message) => {
				if (this.controller.signal.aborted) return;
				const active = ["connecting", "recording", "finishing"].includes(state),
					button = this.el("demo-dictate") as HTMLButtonElement;
				bar.hidden = !active;
				button.hidden = active;
				if (state === "connecting") {
					drawVoiceWaveform(meter);
					time.textContent = "Opening…";
					this.el("record-cancel").focus({ preventScroll: true });
				}
				if (state === "recording") time.textContent = "00:00";
				if (state === "finishing") time.textContent = "Finishing…";
				const send = this.el("record-send") as HTMLButtonElement;
				send.hidden = this.speechTarget !== this.el("demo-prompt");
				send.disabled = (this.el("record-edit") as HTMLButtonElement).disabled =
					state !== "recording";
				if (this.speechTarget) this.speechTarget.readOnly = active;
				(this.el("demo-send") as HTMLButtonElement).disabled = this.asking || active;
				if (message) {
					this.setDock(this.speechTarget === this.el("demo-prompt") ? "compose" : "answer");
					this.status(message);
				} else if (state === "recording")
					this.status(
						this.speechTarget === this.el("demo-prompt")
							? "Listening… Stop to edit or send your question."
							: "Listening to your review note…",
					);
				else if (
					state === "idle" &&
					!this.voiceSending &&
					this.speechTarget === this.el("demo-prompt")
				) {
					this.setDock("compose");
					this.status("Draft only. Edit or ask when ready.");
				}
			},
		});
		this.overlay.id = "selection-overlay";
		this.overlay.setAttribute("aria-label", "Population selection overlay");
		this.renderer.canvas.parentElement?.append(this.overlay);
		this.memoryChip.className = "memory-chip";
		this.memoryChip.hidden = true;
		this.memoryChip.innerHTML =
			'<details><summary aria-live="polite"></summary><p></p></details><button class="memory-clear" type="button" aria-label="Clear memory highlight">×</button>';
		this.renderer.canvas.parentElement?.append(this.memoryChip);
		this.memoryChip
			.querySelector("button")
			?.addEventListener("click", () => this.restoreInspection(), {
				signal: this.controller.signal,
			});
		this.renderer.onViewChange = () => this.drawOverlay();
		const bind = (id: string, event: string, callback: EventListener) =>
			this.el(id).addEventListener(event, callback, { signal: this.controller.signal });
		bind("demo-pan", "click", () => this.setLasso(false));
		bind("demo-lasso", "click", () => {
			this.hideDock();
			this.setLasso(true);
		});
		bind("demo-reset", "click", () => {
			void this.reset().catch((error) => this.status(errorText(error)));
		});
		bind("demo-clear-cache", "click", () => {
			void this.reset()
				.then(clearCache)
				.catch((e) => this.status(errorText(e)));
		});
		bind("demo-save", "click", () => {
			try {
				this.saveDraft();
			} catch (e) {
				this.status(errorText(e));
			}
		});
		bind("demo-unlock", "click", () => {
			void this.connect();
		});
		bind("demo-send", "click", () => {
			void this.ask();
		});
		bind("demo-prompt", "keydown", (event) => {
			const key = event as KeyboardEvent;
			if (!key.isComposing && key.key === "Enter" && (key.ctrlKey || key.metaKey)) {
				key.preventDefault();
				void this.ask();
			}
		});
		bind("demo-mcp", "click", () => {
			void this.copyMcp().catch((error) => this.status(errorText(error)));
		});
		this.bindDock();
		bind("record-cancel", "click", () => {
			const target = this.speechTarget;
			const view = this.root.dataset.view;
			this.dockRevision++;
			this.dictation.cancel();
			if (target) target.value = this.speechBase;
			if (view === "answer" || view === "quiet") this.setDock(view);
			this.status("Recording discarded. Nothing was sent.");
			this.el("demo-dictate").focus({ preventScroll: true });
		});
		for (const [id, send] of [
			["record-edit", false],
			["record-send", true],
		] as const)
			bind(id, "click", () => {
				if (this.dictation.recording && this.speechTarget)
					void this.toggleDictation(this.speechTarget, send);
			});
		this.attachLasso();
		window.addEventListener(
			"pagehide",
			() => {
				this.commands.stop();
				this.dictation.cancel();
				void this.agent.disconnect().catch(() => {});
			},
			{ signal: this.controller.signal },
		);
		this.configReady = this.agent
			.config()
			.then((config) => {
				if (this.controller.signal.aborted) return;
				this.modelName = config.model;
				this.agentConfigured = config.agentConfigured;
				this.speechConfigured = config.speechConfigured;
				this.el("demo-connection-state").textContent = config.agentConfigured
					? `Ready · ${config.model}`
					: "The agent gateway is not configured yet. Lasso and statistics work locally.";
				if (config.agentConfigured || config.speechConfigured) void this.ensureGuest();
			})
			.catch(() => {
				this.speechConfigured = false;
				this.el("demo-connection-state").textContent =
					"Agent connection unavailable. Lasso and statistics work locally.";
			});
		if (location.hash === "#memory-violins") {
			(this.el("demo-prompt") as HTMLTextAreaElement).value = memoryPlotQuestion;
			void this.ask();
		}
		if (location.hash === "#memory-highlight") {
			(this.el("demo-prompt") as HTMLTextAreaElement).value = "highlight the memory cells";
			void this.ask();
		}
	}
	private el(id: string) {
		return this.root.querySelector(`#${id}`) as HTMLElement;
	}
	private setMicLabel(label: string) {
		const mic = this.el("demo-dictate");
		mic.setAttribute("aria-label", label);
		mic.title = label;
	}
	private setAsking(active: boolean) {
		this.asking = active;
		this.el("demo-dictate").classList.toggle("stop-request", active);
		this.setMicLabel(active ? "Stop request" : recordLabel);
	}
	private setDock(view: "quiet" | "compose" | "answer" | "working") {
		this.root.dataset.view = view;
		const sheet = this.el("voice-sheet");
		sheet.inert = view === "quiet";
		sheet.setAttribute("aria-hidden", String(sheet.inert));
		this.el("sheet-label").textContent = {
			quiet: "Ask the map",
			compose: "Ask the map",
			working: "Inspecting",
			answer: "From the workspace",
		}[view];
		if (view === "quiet") (this.el("demo-tools") as HTMLDetailsElement).open = false;
	}
	private hideDock() {
		this.dockRevision++;
		this.dictation.cancel();
		this.el("demo-dictate").focus({ preventScroll: true });
		this.setDock("quiet");
	}
	private editDock() {
		this.dockRevision++;
		this.dictation.cancel();
		this.setDock("compose");
		this.status("");
		this.el("demo-prompt").focus();
	}
	private bindDock() {
		const mic = this.el("demo-dictate"),
			signal = this.controller.signal;
		let held = false,
			timer: ReturnType<typeof setTimeout> | undefined;
		const clear = () => clearTimeout(timer);
		mic.addEventListener(
			"pointerdown",
			(event) => {
				held = false;
				clear();
				if (event.button !== 0 || this.dictation.busy || this.asking) return;
				timer = setTimeout(() => {
					held = true;
					this.editDock();
				}, 520);
			},
			{ signal },
		);
		for (const name of ["pointerup", "pointercancel", "pointerleave"])
			mic.addEventListener(name, clear, { signal });
		signal.addEventListener("abort", clear, { once: true });
		mic.addEventListener(
			"contextmenu",
			(event) => {
				event.preventDefault();
				clear();
				held = true;
				this.editDock();
			},
			{ signal },
		);
		mic.addEventListener(
			"click",
			() => {
				if (held) {
					held = false;
					return;
				}
				if (this.asking) {
					this.dictation.cancel();
					this.commands.stop();
					this.mcpToken = null;
					this.agent.cancel();
					this.operation.abort();
					this.operation = new AbortController();
					this.status(
						"Stopped. Existing selections are preserved. Reconnect to resume external MCP actions.",
					);
					return;
				}
				if (this.dictation.busy && !this.dictation.recording) {
					this.hideDock();
					return;
				}
				if (this.speechConfigured === false) {
					this.editDock();
					this.status("Microphone unavailable. Type your question instead.");
					return;
				}
				void this.toggleDictation();
			},
			{ signal },
		);
		this.el("sheet-close").addEventListener("click", () => this.hideDock(), { signal });
		window.addEventListener(
			"keydown",
			(event) => {
				if (
					event.isComposing ||
					event.defaultPrevented ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey
				)
					return;
				if (event.key === "Escape" && this.dictation.busy) {
					event.preventDefault();
					this.el("record-cancel").click();
				} else if (event.key === "Escape" && this.root.dataset.view !== "quiet") {
					event.preventDefault();
					this.hideDock();
				} else if (
					event.key === "/" &&
					!this.asking &&
					!(
						event.target instanceof Element &&
						event.target.closest("textarea,input,select,[contenteditable=true]")
					)
				) {
					event.preventDefault();
					this.editDock();
				}
			},
			{ signal },
		);
	}
	private status(text: string) {
		this.el("demo-status").textContent = text;
	}
	private scope(source: SelectionSpec) {
		return selectionScope(
			source,
			this.workspace.samples.map((sample) => sample.name),
		);
	}
	onSampleChanged() {
		this.sampleRevision++;
		if (this.memoryActive) {
			this.highlightRequest?.abort();
			this.memoryShapes = [];
			this.memoryChip.hidden = true;
			this.drawOverlay();
		}
		this.status(
			"New analyses use the selected sample. Saved selections retain their original scope; other display filters do not limit statistics.",
		);
	}
	private setLasso(enabled: boolean) {
		this.lasso = enabled;
		this.overlay.classList.toggle("drawing", enabled);
		this.el("demo-pan").setAttribute("aria-pressed", String(!enabled));
		this.el("demo-lasso").setAttribute("aria-pressed", String(enabled));
		this.status(
			enabled
				? "Draw around a population. The selected sample limits new lasso statistics; other display filters do not."
				: "Pan and zoom the map.",
		);
	}
	private attachLasso() {
		const options = { signal: this.controller.signal };
		this.overlay.addEventListener(
			"pointerdown",
			(event) => {
				if (!this.lasso || this.drawing || this.lifecycleBusy) return;
				event.preventDefault();
				this.overlay.setPointerCapture(event.pointerId);
				this.drawing = {
					pointer: event.pointerId,
					points: [this.renderer.screenToData(event.clientX, event.clientY)],
					lastX: event.clientX,
					lastY: event.clientY,
				};
				this.drawOverlay();
			},
			options,
		);
		this.overlay.addEventListener(
			"pointermove",
			(event) => {
				const drawing = this.drawing;
				if (!drawing || drawing.pointer !== event.pointerId) return;
				if (Math.hypot(event.clientX - drawing.lastX, event.clientY - drawing.lastY) < 5) return;
				if (drawing.points.length >= 128)
					drawing.points = drawing.points.filter((_, i) => i % 2 === 0);
				drawing.points.push(this.renderer.screenToData(event.clientX, event.clientY));
				drawing.lastX = event.clientX;
				drawing.lastY = event.clientY;
				this.drawOverlay();
			},
			options,
		);
		this.overlay.addEventListener(
			"pointerup",
			(event) => {
				const drawing = this.drawing;
				if (!drawing || drawing.pointer !== event.pointerId) return;
				this.drawing = null;
				this.setLasso(false);
				this.drawOverlay();
				if (drawing.points.length < 3) {
					this.status("Draw a closed area containing at least three points.");
					return;
				}
				this.draftTask = this.inspectDraft(
					scopeToSample({ kind: "polygon", points: drawing.points }, this.sampleScope()),
				);
			},
			options,
		);
		this.overlay.addEventListener(
			"pointercancel",
			() => {
				this.drawing = null;
				this.drawOverlay();
			},
			options,
		);
	}
	private drawOverlay() {
		this.overlay.replaceChildren();
		this.overlay.setAttribute(
			"viewBox",
			`0 0 ${this.renderer.canvas.clientWidth} ${this.renderer.canvas.clientHeight}`,
		);
		const add = (points: Point[], color: string, name = "", id?: string) => {
			const xy = points.map((point) => this.renderer.dataToScreen(point));
			const polygon = document.createElementNS(NS, "polygon");
			polygon.setAttribute("points", xy.map((p) => `${p.x},${p.y}`).join(" "));
			polygon.setAttribute("fill", color);
			polygon.setAttribute("fill-opacity", id === this.selectedId ? ".12" : ".04");
			polygon.setAttribute("stroke", color);
			polygon.setAttribute("stroke-width", id === this.selectedId ? "3" : "1.5");
			if (id) {
				polygon.classList.add("population-outline");
				polygon.addEventListener("click", () => this.select(id));
			}
			this.overlay.append(polygon);
			if (name && xy[0]) {
				const label = document.createElementNS(NS, "text");
				label.textContent = name;
				label.setAttribute("x", String(xy[0].x));
				label.setAttribute("y", String(xy[0].y - 5));
				label.setAttribute("fill", color);
				this.overlay.append(label);
			}
		};
		const polygon = (source: SelectionSpec) =>
			source.kind === "polygon"
				? source
				: source.kind === "intersection"
					? source.selections.find((part) => part.kind === "polygon")
					: undefined;
		for (const item of this.store.items) {
			const shape = polygon(item.source);
			if (shape?.kind === "polygon") add(shape.points, item.color, item.name, item.id);
		}
		const shape = this.draft && polygon(this.draft.source);
		if (shape?.kind === "polygon") add(shape.points, "#ffcc66");
		if (this.drawing) add(this.drawing.points, "#ffffff");
		drawMemoryShapes(
			this.overlay,
			this.memoryShapes,
			(p) => this.renderer.dataToScreen(p),
			this.renderer.canvas.clientWidth,
			this.renderer.canvas.clientHeight,
		);
	}
	private async inspectDraft(source: SelectionSpec) {
		this.referenceFocus = null;
		this.draftBusy = true;
		this.operation.abort();
		this.operation = new AbortController();
		const draftRevision = ++this.draftRevision,
			signal = this.operation.signal;
		this.draft = null;
		this.selectedId = null;
		(this.el("demo-save") as HTMLButtonElement).disabled = true;
		this.status("Analysing selected cells…");
		try {
			const analysis = await this.engine.analyze(source, { signal });
			if (draftRevision !== this.draftRevision || signal.aborted) return;
			this.draft = { source, analysis };
			this.showAnalysis("Current lasso", analysis, "#ffcc66", source);
			(this.el("demo-save") as HTMLButtonElement).disabled = analysis.count === 0;
			this.status(
				`${analysis.count.toLocaleString()} cells selected. Inspect the distributions and give this population a name.`,
			);
			this.drawOverlay();
			this.queueHighlight(source);
		} catch (error) {
			if (!signal.aborted) this.status(errorText(error));
		} finally {
			if (draftRevision === this.draftRevision) this.draftBusy = false;
		}
	}
	private saveDraft(automatic = false) {
		if (this.lifecycleBusy) throw new Error("Wait for the session transition to finish");
		if (!this.draft) throw new Error("Draw a selection first");
		const entered = (this.el("demo-name") as HTMLInputElement).value.trim();
		const item = this.store.add(
			{
				name: populationName(
					entered ||
						(automatic
							? `Your lasso ${this.store.items.filter((p) => p.actor === "human").length + 1}`
							: ""),
				),
				actor: "human",
				source: this.draft.source,
				analysis: this.draft.analysis,
				rationale: "User lasso in embedding space",
				refines: null,
			},
			this.store.revision,
		);
		this.draft = null;
		(this.el("demo-save") as HTMLButtonElement).disabled = true;
		this.renderList();
		this.select(item.id);
		this.status(`Saved ${item.name}. Ask the agent to compare or refine it.`);
	}
	private showAnalysis(
		name: string,
		analysis: SelectionAnalysis,
		color: string,
		source: SelectionSpec,
	) {
		this.el("demo-distribution-title").textContent =
			`${name} · ${analysis.count.toLocaleString()} cells · ${this.scope(source)}`;
		violinPlots(this.el("demo-violins"), analysis, color, this.workspace.originalChannelNames);
	}
	private select(id: string, fromAgent = false) {
		if (fromAgent && (this.draft || this.drawing || this.draftBusy)) return;
		if (!fromAgent) {
			this.operation.abort();
			this.draftRevision++;
			this.draftBusy = false;
			this.draft = null;
			(this.el("demo-save") as HTMLButtonElement).disabled = true;
		}
		const item = this.store.get(id);
		this.referenceFocus = null;
		this.selectedId = item.id;
		this.showAnalysis(item.name, item.analysis, item.color, item.source);
		this.drawOverlay();
		this.renderList();
		this.queueHighlight(item.source);
	}
	private restoreInspection() {
		const item = this.store.items.find((population) => population.id === this.selectedId);
		if (item) {
			this.showAnalysis(item.name, item.analysis, item.color, item.source);
			this.queueHighlight(item.source);
		} else if (this.referenceFocus) {
			this.showAnalysis(
				this.referenceFocus.name,
				this.referenceFocus.analysis,
				"#82b5ff",
				this.referenceFocus.source,
			);
			this.queueHighlight(this.referenceFocus.source);
		} else if (this.draft) {
			this.showAnalysis("Current lasso", this.draft.analysis, "#ffcc66", this.draft.source);
			this.queueHighlight(this.draft.source);
		} else {
			this.el("demo-distribution-title").textContent = "Channel distributions";
			this.el("demo-violins").replaceChildren();
			this.queueHighlight(null);
		}
	}
	private queueHighlight(source: SelectionSpec | null, memory = false) {
		this.visibleMemoryCount = null;
		this.memoryActive = memory;
		this.memoryShapes = [];
		this.memoryChip.hidden = !memory;
		if (memory) {
			const summary = this.memoryChip.querySelector("summary"),
				details = this.memoryChip.querySelector("details"),
				evidence = this.memoryChip.querySelector("p");
			if (details) details.open = false;
			if (summary) summary.textContent = "Highlighting memory cells…";
			if (evidence) evidence.textContent = "Reading the visible events’ imported gate labels.";
		}
		this.drawOverlay();
		this.highlightRequest?.abort();
		const controller = new AbortController();
		this.highlightRequest = controller;
		const signal = AbortSignal.any([controller.signal, this.controller.signal]);
		const ticket = ++this.displayRevision;
		this.highlightTail = this.highlightTail
			.catch(() => {})
			.then(async () => {
				if (ticket !== this.displayRevision || this.controller.signal.aborted) return;
				const pack = (color: string) =>
					Number.parseInt(color.slice(5, 7) + color.slice(3, 5) + color.slice(1, 3), 16);
				const layers = this.store.items
					.filter((item) => item.source !== source)
					.map((item) => ({ source: item.source, color: pack(item.color) }));
				const focused = this.store.items.find((item) => item.source === source);
				if (source) layers.push({ source, color: pack(focused?.color ?? "#ffcc66") });
				const target =
					this.activeHighlight === this.highlight ? this.highlightSpare : this.highlight;
				if (memory) {
					const refs = memoryReferences(this.references),
						bounds = this.workspace.bounds;
					if (!refs.length || !bounds)
						throw new Error("No unambiguous memory reference labels available.");
					const summary = await this.engine.memoryMap(
						refs,
						bounds,
						this.colors,
						target,
						gridSide,
						signal,
					);
					signal.throwIfAborted();
					await this.renderer.pause();
					signal.throwIfAborted();
					this.renderer.setColors(this.workspace.embedding as GPUBuffer, target, true);
					this.activeHighlight = target;
					await this.renderer.draw(true);
					signal.throwIfAborted();
					this.memoryShapes = refs.flatMap((r, i) => {
						const shape = densityShape(
							summary.subarray(1 + i * gridSide ** 2, 1 + (i + 1) * gridSide ** 2),
							bounds,
						);
						return shape ? [{ ...shape, name: r.name, color: r.color }] : [];
					});
					this.drawOverlay();
					const count = summary[0] ?? 0;
					this.visibleMemoryCount = count;
					const sample = this.sampleScope(),
						scope = this.requestedView(sample).name;
					const unknownCoverage = refs.some(
						(r) =>
							referenceCoverage(
								this.workspace.samples,
								r.name,
								sample === null ? null : [sample],
							) === null,
					);
					const headline = `${count.toLocaleString()} visible memory cells`;
					const summaryNode = this.memoryChip.querySelector("summary"),
						evidenceNode = this.memoryChip.querySelector("p");
					if (summaryNode) summaryNode.textContent = headline;
					if (evidenceNode)
						evidenceNode.textContent = `${scope} · Imported leaf gates: ${refs.map((r) => r.name).join(", ")}. Visible members count once. The CD4 | Memory parent has no stored event mask. Unlabelled cells are not classified. Outlines show dense regions, not new gates.${refs.length < 7 ? " Missing or ambiguous labels omitted." : ""}${unknownCoverage ? " Complete gate coverage is not established." : ""}`;
					this.memoryChip.hidden = false;
					this.mapStatus.textContent = headline;
					this.lastDisplay = { status: "rendered", populationIds: refs.map((r) => r.id) };
					return;
				}
				if (layers.length)
					await this.engine.compose(layers, this.colors, target, signal, this.sampleScope());
				if (ticket !== this.displayRevision || this.controller.signal.aborted) return;
				await this.renderer.pause();
				if (ticket !== this.displayRevision || signal.aborted) return;
				this.renderer.setColors(
					this.workspace.embedding as GPUBuffer,
					layers.length ? target : this.colors,
					layers.length > 0,
				);
				this.activeHighlight = layers.length ? target : null;
				await this.renderer.draw(true);
				if (ticket !== this.displayRevision || signal.aborted) return;
				this.lastDisplay = { status: "rendered", populationIds: this.store.items.map((p) => p.id) };
				this.mapStatus.textContent = focused
					? `${focused.name} · saved count ${focused.analysis.count.toLocaleString()} · ${this.scope(focused.source)} (display may be filtered)`
					: source
						? "Showing the current selection"
						: layers.length
							? `Showing ${layers.length} populations`
							: "All cells · ready";
			})
			.catch((e) => {
				if (!signal.aborted) {
					this.memoryActive = false;
					this.memoryChip.hidden = true;
					this.lastDisplay = { status: "failed", populationIds: [], error: errorText(e) };
					this.status(errorText(e));
					this.mapStatus.textContent = "Display update failed";
				}
			});
	}
	private displayState() {
		return {
			...this.lastDisplay,
			selectedId: this.selectedId ?? this.referenceFocus?.id ?? null,
			layers: this.store.items.map((p) => ({
				id: p.id,
				name: p.name,
				count: p.analysis.count,
				countScope: this.scope(p.source),
				countMeaning: "Saved selection scope, not necessarily the currently visible map.",
				plottableCount: p.analysis.plottableCount ?? p.analysis.count,
				color: p.color,
			})),
			draftPresent: !!this.draft,
			viewer: this.renderer.viewState(),
		};
	}
	private async present(item: DemoPopulation, signal: AbortSignal, guard?: () => Promise<void>) {
		this.select(item.id, true);
		await this.highlightTail;
		signal.throwIfAborted();
		await guard?.();
		signal.throwIfAborted();
		if (this.selectedId === item.id && !this.drawing && !this.draftBusy && item.analysis.bounds)
			await this.renderer.focus(item.analysis.bounds);
		return this.displayState();
	}
	onColorsChanged() {
		if (this.memoryActive) {
			this.queueHighlight(null, true);
			return;
		}
		this.queueHighlight(
			this.selectedId
				? this.store.get(this.selectedId).source
				: (this.referenceFocus?.source ?? this.draft?.source ?? null),
		);
	}
	private renderList() {
		const list = this.el("demo-populations");
		list.replaceChildren();
		for (const item of this.store.items) {
			const row = document.createElement("div");
			row.className = "demo-population";
			row.style.borderColor = item.color;
			const pick = document.createElement("button");
			pick.type = "button";
			pick.textContent = `${item.name} · ${item.analysis.count.toLocaleString()}`;
			pick.setAttribute("aria-pressed", String(this.selectedId === item.id));
			pick.onclick = () => this.select(item.id);
			row.onpointerenter = () => {
				if (this.hoverTimer) clearTimeout(this.hoverTimer);
				this.hoverTimer = setTimeout(() => {
					this.showAnalysis(item.name, item.analysis, item.color, item.source);
					this.queueHighlight(item.source);
				}, 120);
			};
			row.onpointerleave = () => {
				if (this.hoverTimer) clearTimeout(this.hoverTimer);
				this.restoreInspection();
			};
			const attribution = document.createElement("small");
			attribution.textContent =
				item.actor === "human"
					? "Human selection"
					: item.accepted
						? "Agent suggestion · accepted"
						: "Agent suggestion";
			attribution.textContent += ` · ${this.scope(item.source)}`;
			attribution.title = item.rationale;
			if (item.source.kind === "reference")
				attribution.textContent += ` · imported ${this.workspace.populations[item.source.population]}`;
			else if (item.source.kind === "ranges")
				attribution.textContent += " · display-channel ranges";
			if (item.refines) attribution.textContent += " · refinement proposal";
			if (item.within)
				attribution.textContent += ` · subset of ${this.store.items.find((p) => p.id === item.within)?.name ?? this.references.find((p) => p.id === item.within)?.name ?? item.within}`;
			if (item.source.kind === "intersection") {
				const refs = item.source.selections
					.filter((part) => part.kind === "reference")
					.map((part) => this.workspace.populations[part.population]);
				if (refs.length) attribution.textContent += ` · imported ${refs.join(" + ")}`;
			}
			const rename = document.createElement("button");
			rename.type = "button";
			rename.textContent = "Rename";
			rename.onclick = () => {
				const name = prompt("Population name", item.name);
				if (name !== null) {
					try {
						this.store.rename(item.id, name, "human", this.store.revision);
						this.renderList();
						this.drawOverlay();
						this.restoreInspection();
					} catch (e) {
						this.status(errorText(e));
					}
				}
			};
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "Remove";
			remove.onclick = () => {
				this.store.remove(item.id, "human", this.store.revision);
				if (this.selectedId === item.id) {
					this.selectedId = null;
					this.queueHighlight(null);
				}
				this.renderList();
				this.drawOverlay();
				this.restoreInspection();
			};
			row.append(pick, attribution, rename, remove);
			if (item.actor === "agent" && !item.accepted) {
				const accept = document.createElement("button");
				accept.textContent = "Accept";
				accept.onclick = () => {
					this.store.accept(item.id);
					this.renderList();
				};
				row.append(accept);
			}
			list.append(row);
		}
	}
	private summary(item: DemoPopulation) {
		return {
			id: item.id,
			name: item.name,
			actor: item.actor,
			accepted: item.accepted,
			count: item.analysis.count,
			scope: this.scope(item.source),
			refines: item.refines,
			within: item.within ?? null,
			rationale: item.rationale,
			sourceKind: item.source.kind,
		};
	}
	private async analyzeSource(
		source: SelectionSpec,
		signal: AbortSignal,
	): Promise<SelectionAnalysis> {
		signal.throwIfAborted();
		const key = JSON.stringify(source),
			generation = this.generation;
		const cached = this.analysisCache.get(key);
		if (cached) return cached;
		const analysis = await this.engine.analyze(source, { signal });
		signal.throwIfAborted();
		if (generation !== this.generation)
			throw new DemoToolError("state_changed", "The demo changed; inspect_dataset again.");
		if (this.analysisCache.size >= 32)
			this.analysisCache.delete(this.analysisCache.keys().next().value as string);
		this.analysisCache.set(key, analysis);
		return analysis;
	}
	private context() {
		return {
			revision: this.store.revision,
			datasetKey: this.datasetKey,
			total: this.workspace.n,
			activeSample:
				this.sampleScope() === null
					? null
					: {
							index: this.sampleScope(),
							name: this.workspace.samples[this.sampleScope() as number]?.name,
							count: this.workspace.samples[this.sampleScope() as number]?.count,
						},
			referenceCountScope:
				"All samples; null means incomplete or ambiguous reference coverage. Display group and population filters do not constrain analysis.",
			selectedId: this.selectedId ?? this.referenceFocus?.id ?? null,
			embeddingBounds: this.workspace.bounds,
			channels: this.workspace.channels.map((name, index) => ({
				index,
				name,
				originalNames: this.workspace.originalChannelNames?.[index] ?? [],
				domain: "display-transformed",
			})),
			populations: this.store.items.map((item) => this.summary(item)),
			referencePopulations: this.references,
			selectionMeaning:
				"Exploratory embedding/display-space selection, not a validated raw-channel gate. Reference populations are imported annotations, not new discoveries.",
		};
	}
	async invoke(
		name: string,
		input: unknown,
		signal: AbortSignal,
		guard?: () => Promise<void>,
		plotTurn?: { turn: Inspection; view: number; sampleRevision: number },
	): Promise<unknown> {
		signal.throwIfAborted();
		if (this.lifecycleBusy) throw new Error("Session transition in progress");
		await guard?.();
		signal.throwIfAborted();
		const args = object(input),
			generation = this.generation,
			sampleRevision = this.sampleRevision,
			activeSample = this.sampleScope();
		const assertSampleUnchanged = () => {
			if (sampleRevision !== this.sampleRevision)
				throw new DemoToolError(
					"state_changed",
					"The sample view changed; inspect the dataset again.",
				);
		};
		if (name === "inspect_dataset") return this.context();
		if (name === "show_violin_plots") {
			if (plotTurn && plotTurn.sampleRevision !== sampleRevision)
				throw new DemoToolError(
					"state_changed",
					"The sample changed after the question. Ask again in the intended sample.",
				);
			if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 8)
				throw new DemoToolError("invalid_plot", "Choose 1–8 population ids.");
			const view = plotTurn?.view ?? this.dockRevision,
				revision = this.store.revision;
			const targets = args.ids.map((id) =>
				resolvePopulation(id, this.store.items, this.references),
			);
			const markers = plotMarkers(args.markers, this.workspace.channels);
			const source = scopeToSample(unionSelections(...targets.map((t) => t.source)), activeSample);
			const analysis = await this.analyzeSource(source, signal);
			await guard?.();
			signal.throwIfAborted();
			assertSampleUnchanged();
			if (
				generation !== this.generation ||
				revision !== this.store.revision ||
				this.controller.signal.aborted
			)
				throw new DemoToolError("state_changed", "Population state changed; ask again.");
			const inputs = targets.map(({ id, name }) => ({ id, name }));
			const plot: ViolinAnswer = {
				title: isCompanionMemoryUnion(inputs)
					? "Memory T cells"
					: targets.length === 1
						? (targets[0]?.name ?? "Population")
						: `Union of ${targets.length} populations`,
				scope: this.scope(source),
				source,
				inputs,
				count: analysis.count,
				channels: markers.map((name) => {
					const c = analysis.channels.find((c) => c.name === name);
					if (!c) throw new Error("Marker distribution unavailable");
					return c;
				}),
			};
			const turn: Inspection = plotTurn?.turn ?? {
				question: "Show violin plots",
				datasetKey: this.datasetKey,
				requestedView: this.requestedView(activeSample),
				answer: "",
				model: null,
				toolTrace: [],
				local: null,
			};
			// Freeze this chart's inputs, measurement and view even if a later turn changes scope.
			this.publishInspection({
				...turn,
				toolTrace: [...turn.toolTrace],
				answer: violinSummary(plot),
				violin: plot,
			});
			turn.violin = plot;
			if (view === this.dockRevision) {
				this.setDock("answer");
				this.el("voice-sheet").scrollTop = 0;
				this.status("");
			}
			return {
				status: view === this.dockRevision ? "rendered" : "saved_in_answers",
				kind: "violin",
				name: plot.title,
				count: plot.count,
				scope: plot.scope,
				inputs,
				markers: plot.channels.map(({ name, finiteCount, missingCount, median }) => ({
					name,
					finiteCount,
					missingCount,
					approximateMedian: median,
				})),
				domain: "display-transformed",
				inference: "descriptive only",
			};
		}
		if (name === "inspect_view") {
			await this.highlightTail;
			signal.throwIfAborted();
			return this.displayState();
		}
		if (name === "list_populations")
			return {
				revision: this.store.revision,
				populations: this.store.items.map((p) => this.summary(p)),
				references: this.references,
			};
		if (name === "inspect_population") {
			const target = resolvePopulation(args.id, this.store.items, this.references);
			const within =
				args.within == null
					? null
					: resolvePopulation(args.within, this.store.items, this.references);
			const source = scopeToSample(
				within ? intersectSelections(within.source, target.source) : target.source,
				activeSample,
			);
			const analysis =
				activeSample === null && !within && target.named
					? target.named.analysis
					: await this.analyzeSource(source, signal);
			const base = within
				? activeSample === null && target.named
					? target.named.analysis
					: await this.analyzeSource(scopeToSample(target.source, activeSample), signal)
				: analysis;
			const parent = within
				? activeSample === null && within.named
					? within.named.analysis
					: await this.analyzeSource(scopeToSample(within.source, activeSample), signal)
				: null;
			signal.throwIfAborted();
			await guard?.();
			signal.throwIfAborted();
			assertSampleUnchanged();
			return {
				id: target.id,
				name: target.name,
				actor: target.named?.actor ?? (target.reference ? "imported-reference" : "dataset"),
				accepted: target.named?.accepted ?? false,
				count: analysis.count,
				total: selectionSampleTotal(
					source,
					this.workspace.samples.map((sample) => sample.count),
				),
				totalMeaning:
					"Events in eligible samples, before population selection; not a parent-gate denominator.",
				scope: this.scope(source),
				within: within?.id ?? null,
				withinName: within?.name ?? null,
				...(within
					? {
							overlap: {
								count: analysis.count,
								ofTarget: base.count ? analysis.count / base.count : null,
								ofWithin: parent?.count ? analysis.count / parent.count : null,
								targetCount: base.count,
								withinCount: parent?.count,
							},
						}
					: {}),
				...(args.includeGeometry === true ? { source } : { sourceKind: source.kind }),
				channels: analysis.channels.map(({ bins, ...channel }) => ({
					...channel,
					// Compact the GPU histogram for the model without sending event data.
					histogram: Array.from({ length: 32 }, (_, i) =>
						bins.slice(i * 4, i * 4 + 4).reduce((sum, count) => sum + count, 0),
					),
				})),
				revision: this.store.revision,
			};
		}
		if (name === "create_population" || name === "combine_populations") {
			this.store.checkRevision(args.expectedRevision);
			const revision = this.store.revision;
			let source: SelectionSpec;
			if (name === "combine_populations") {
				if (!Array.isArray(args.ids) || args.ids.length < 2 || args.ids.length > 8)
					throw new DemoToolError("invalid_union", "Choose 2–8 population ids to combine.");
				source = unionSelections(
					...args.ids.map((id) => resolvePopulation(id, this.store.items, this.references).source),
				);
			} else source = object(args.source) as unknown as SelectionSpec;
			const within =
				args.within == null
					? null
					: resolvePopulation(args.within, this.store.items, this.references);
			if (within) source = intersectSelections(within.source, source);
			source = scopeToSample(source, activeSample);
			validateSelectionSpec(
				source,
				this.workspace.channels.length,
				this.workspace.populations.length,
				this.workspace.samples.length,
			);
			const label = populationName(args.name);
			const analysis = await this.analyzeSource(source, signal);
			signal.throwIfAborted();
			await guard?.();
			signal.throwIfAborted();
			assertSampleUnchanged();
			if (generation !== this.generation)
				throw new Error("Demo reset or selection changed; inspect the dataset again");
			if (!analysis.count)
				throw new DemoToolError(
					"empty_selection",
					"This selection or intersection contains no cells. Inspect a different reference; do not invent a threshold.",
				);
			const item = this.store.add(
				{
					name: label,
					source,
					analysis,
					actor: "agent",
					rationale:
						typeof args.rationale === "string"
							? args.rationale.slice(0, 1000)
							: "Agent-created candidate",
					refines: typeof args.refines === "string" ? args.refines : null,
					...(within ? { within: within.id } : {}),
				},
				revision,
			);
			this.renderList();
			let display: ReturnType<DemoPanel["displayState"]>;
			try {
				display = await this.present(item, signal, async () => {
					await guard?.();
					assertSampleUnchanged();
				});
				assertSampleUnchanged();
			} catch (error) {
				if (sampleRevision === this.sampleRevision || signal.aborted) throw error;
				// The candidate was already saved. Do not delete it (the human may have
				// interacted with it); report its original scope and the changed view.
				return {
					...this.summary(item),
					revision: this.store.revision,
					focused: false,
					viewChanged: true,
					message:
						"Candidate saved with its original scope; the sample view changed before presentation.",
					display: this.displayState(),
				};
			}
			return {
				...this.summary(item),
				revision: this.store.revision,
				focused: this.selectedId === item.id,
				display,
			};
		}
		if (name === "rename_population") {
			this.store.rename(args.id, args.name, "agent", args.expectedRevision);
			this.renderList();
			this.drawOverlay();
			this.restoreInspection();
			return { revision: this.store.revision };
		}
		if (name === "delete_population") {
			this.store.remove(args.id, "agent", args.expectedRevision);
			if (this.selectedId === args.id) {
				this.selectedId = null;
				this.queueHighlight(null);
			}
			this.renderList();
			this.drawOverlay();
			this.restoreInspection();
			return { revision: this.store.revision };
		}
		if (name === "select_population") {
			const target = resolvePopulation(args.id, this.store.items, this.references);
			if (target.named) {
				this.select(target.id, true);
				await this.highlightTail;
				signal.throwIfAborted();
				await guard?.();
				signal.throwIfAborted();
				assertSampleUnchanged();
				const focused = this.selectedId === target.id && !this.drawing && !this.draftBusy;
				if (focused && args.focus !== false && target.named.analysis.bounds)
					await this.renderer.focus(target.named.analysis.bounds);
				assertSampleUnchanged();
				return { ...this.summary(target.named), focused, display: this.displayState() };
			}
			const source = scopeToSample(target.source, activeSample);
			const analysis = await this.analyzeSource(source, signal);
			await guard?.();
			signal.throwIfAborted();
			assertSampleUnchanged();
			if (generation !== this.generation)
				throw new DemoToolError("state_changed", "Demo changed; inspect_dataset again.");
			const focused = !(this.draft || this.drawing || this.draftBusy);
			if (focused) {
				this.selectedId = null;
				this.referenceFocus = { ...target, source, analysis };
				this.showAnalysis(target.name, analysis, "#82b5ff", source);
				this.renderList();
				this.drawOverlay();
				this.queueHighlight(source);
				await this.highlightTail;
				signal.throwIfAborted();
				await guard?.();
				signal.throwIfAborted();
				assertSampleUnchanged();
				if (
					this.referenceFocus?.id === target.id &&
					!this.drawing &&
					!this.draftBusy &&
					args.focus !== false &&
					analysis.bounds
				)
					await this.renderer.focus(analysis.bounds);
			}
			assertSampleUnchanged();
			return {
				id: target.id,
				name: target.name,
				count: analysis.count,
				scope: this.scope(source),
				focused,
				display: this.displayState(),
			};
		}
		if (name === "set_marker") {
			if (
				typeof args.channel !== "string" ||
				!["labels", ...this.workspace.channels].includes(args.channel)
			)
				throw new Error("Unknown marker");
			await this.setMarker(args.channel, signal);
			signal.throwIfAborted();
			return { channel: args.channel };
		}
		throw new Error("Unknown tool");
	}
	private activity(event: AgentEvent) {
		if (event.type === "tool-call")
			this.mapStatus.textContent = `Agent working · ${event.name ?? event.text}`;
		const list = this.el("demo-activity"),
			item = document.createElement("li");
		item.className = `activity-${event.type}`;
		item.textContent = event.text;
		if (event.details) {
			const details = document.createElement("details"),
				summary = document.createElement("summary"),
				data = document.createElement("pre");
			summary.textContent = "Tool data (preview)";
			data.textContent = event.details;
			details.append(summary, data);
			item.append(details);
		}
		list.append(item);
		while (list.children.length > 60) list.firstElementChild?.remove();
		list.scrollTop = list.scrollHeight;
	}
	/** Share the initial guest handshake without making the local mic/control inert. */
	private async ensureGuest() {
		if (this.agent.connected || this.lifecycleBusy || this.controller.signal.aborted) return;
		this.openingGuest ??= this.agent
			.connect()
			.then(() => {
				if (this.controller.signal.aborted) return;
				this.el("demo-connection-state").textContent =
					"Connected. Commands apply only to this demo session.";
				(this.el("demo-mcp") as HTMLButtonElement).disabled = false;
			})
			.catch((e) => {
				if (!this.controller.signal.aborted)
					this.el("demo-connection-state").textContent = errorText(e);
			})
			.finally(() => {
				this.openingGuest = null;
			});
		await this.openingGuest;
	}
	private async connect() {
		if (this.lifecycleBusy || this.controller.signal.aborted) return;
		if (this.openingGuest) return this.openingGuest;
		this.dictation.cancel();
		this.lifecycleBusy = true;
		this.root.inert = true;
		this.commands.stop();
		this.mcpToken = null;
		this.agent.cancel();
		try {
			await this.agent.disconnect();
			await this.agent.connect();
			this.el("demo-connection-state").textContent =
				"Connected. Commands apply only to this demo session.";
			(this.el("demo-connect") as HTMLDetailsElement).open = false;
			(this.el("demo-mcp") as HTMLButtonElement).disabled = false;
		} catch (e) {
			if (!this.controller.signal.aborted)
				this.el("demo-connection-state").textContent = errorText(e);
		} finally {
			this.lifecycleBusy = false;
			if (!this.controller.signal.aborted) this.root.inert = false;
		}
	}
	private requestedView(sampleIndex: number | null): Inspection["requestedView"] {
		return {
			sampleIndex,
			name:
				sampleIndex === null
					? "All samples"
					: (this.workspace.samples[sampleIndex]?.name ?? "Unknown sample"),
		};
	}
	private publishInspection(turn: Inspection) {
		const list = this.el("demo-inspections"),
			field = this.el("demo-prompt") as HTMLTextAreaElement;
		if (list.childElementCount + this.el("older-inspections").childElementCount >= 64)
			throw new DemoToolError(
				"answer_limit",
				"Answer history is full. Download reviews before resetting.",
			);
		if (list.firstElementChild) {
			this.el("older-inspections").prepend(list.firstElementChild);
			const history = this.el("answer-history") as HTMLDetailsElement;
			history.hidden = false;
			history.open = false;
		}
		list.prepend(
			reviewCard(
				turn,
				(prompt) => {
					if (this.dictation.busy || field.value.trim()) {
						this.status("Finish your current draft before using a review note.");
						return;
					}
					if (prompt.length > field.maxLength) {
						this.status(
							"Question plus correction is too long. Shorten the note or enter a shorter follow-up.",
						);
						return;
					}
					field.value = prompt;
					this.setDock("compose");
					field.focus();
					this.status("Edit the follow-up, then ask when ready.");
				},
				(target) => {
					void this.toggleDictation(target);
				},
				this.speechConfigured === true,
			),
		);
	}
	private async ask(fromVoice = false) {
		if (this.lifecycleBusy || this.dictation.busy || this.asking) return;
		const field = this.el("demo-prompt") as HTMLTextAreaElement,
			send = this.el("demo-send") as HTMLButtonElement;
		const question = field.value.trim(),
			active = this.sampleScope(),
			sampleRevision = this.sampleRevision;
		if (!question) return;
		const uiRevision = this.dockRevision;
		if (wantsMemoryMap(question)) {
			this.setDock("quiet");
			this.queueHighlight(null, true);
			const ticket = this.displayRevision;
			await this.highlightTail;
			if (this.memoryActive && !this.memoryChip.hidden) {
				if (field.value.trim() === question) field.value = "";
				this.lastInspection = {
					question,
					requestedView: this.requestedView(active),
					answer: this.memoryChip.querySelector("summary")?.textContent ?? "",
				};
				if (
					ticket === this.displayRevision &&
					this.visibleMemoryCount !== null &&
					!this.dictation.busy &&
					!this.lifecycleBusy &&
					!this.controller.signal.aborted
				)
					this.spoken.speak({ visibleMemoryCount: this.visibleMemoryCount });
			} else if (this.lastDisplay.status === "failed" && uiRevision === this.dockRevision)
				this.setDock("compose");
			return;
		}
		if (/^(?:open|show) (?:map controls|workspace tools)[.!?]?$/i.test(question)) {
			this.setDock("compose");
			(this.el("demo-tools") as HTMLDetailsElement).open = true;
			field.value = "";
			this.status("");
			return;
		}
		if (/^(?:show|open) (?:my )?(?:answers|history)[.!?]?$/i.test(question)) {
			this.setDock("answer");
			(this.el("answer-history") as HTMLDetailsElement).open = true;
			this.status(this.lastInspection ? "" : "No answers yet.");
			field.value = "";
			return;
		}
		const list = this.el("demo-inspections");
		if (list.childElementCount + this.el("older-inspections").childElementCount >= 64) {
			this.status(
				"This session contains 64 answers. Download any reviews you want to keep before resetting.",
			);
			return;
		}
		const memoryPlot = requestsCompanionMemoryPlot(question);
		const local = workspaceQuestion(
			question,
			this.workspace.samples,
			this.workspace.populations,
			active,
		);
		const turn: Inspection = {
			question,
			datasetKey: this.datasetKey,
			requestedView: this.requestedView(active),
			answer: local?.answer ?? "",
			local,
			model: local || memoryPlot ? null : this.modelName,
			toolTrace: [],
		};
		if (local?.rows.length)
			turn.replay = {
				references: local.reference ? [local.reference] : [],
				samples: this.workspace.samples.map(({ name, count, skippedGateCount, gateCounts }) => ({
					name,
					count,
					skippedGateCount,
					gateCounts: gateCounts
						.filter((gate) => gate.name === local.reference)
						.map(({ name, count, isLeaf }) => ({ name, count, isLeaf })),
				})),
			};
		send.disabled = true;
		this.setAsking(true);
		// A voice send is already confirmed. Keep the current map/sheet in place
		// until there is a result; the microphone still offers Stop request.
		if (!fromVoice) this.setDock("working");
		let completed = false;
		const plotTurn = { turn, view: uiRevision, sampleRevision };
		try {
			if (memoryPlot) {
				this.status("Drawing memory T-cell distributions…");
				await this.invoke(
					"show_violin_plots",
					companionMemoryPlot(this.references),
					this.operation.signal,
					undefined,
					plotTurn,
				);
			} else if (!local) {
				if (!this.agent.connected) {
					if (!this.agentConfigured) {
						this.status(
							"Agent unavailable. You can still ask “How many events are in each sample?” or “Count reference <name>”.",
						);
						return;
					}
					await this.connect();
					if (!this.agent.connected) {
						this.status("Agent connection failed. Your question is still here.");
						return;
					}
				}
				if (this.draftBusy && this.draftTask) {
					this.status("Finishing the lasso before starting the agent…");
					await this.draftTask;
				}
				if (this.draft?.analysis.count) this.saveDraft(true);
				if (sampleRevision !== this.sampleRevision)
					throw new Error("Sample changed before submission. Check the view and ask again.");
				this.status("Inspecting the workspace…");
				await this.agent.ask(
					question,
					{ ...this.context(), previousInspection: this.lastInspection },
					(name, input, signal) => this.invoke(name, input, signal, undefined, plotTurn),
					(event) => {
						observeTurn(turn, event);
						this.activity(event);
					},
				);
				if (!turn.answer || this.controller.signal.aborted) return;
				if (sampleRevision !== this.sampleRevision)
					throw new Error(
						"The sample changed during this answer. See tool activity; repeat in a stable sample view before reviewing.",
					);
			}
			if (!turn.violin) this.publishInspection(turn);
			completed = true;

			if (field.value.trim() === question) field.value = "";
			this.lastInspection = {
				question: turn.question,
				requestedView: turn.requestedView,
				answer: (turn.violin ? violinSummary(turn.violin) : turn.answer).slice(0, 4000),
			};
			if (!this.controller.signal.aborted && !this.lifecycleBusy && !this.dictation.busy)
				this.spoken.speak(turn);
			if (uiRevision === this.dockRevision) {
				this.setDock("answer");
				this.el("voice-sheet").scrollTop = 0;
				this.status("");
			}
		} catch (e) {
			this.status(errorText(e));
		} finally {
			this.setAsking(false);
			if (
				this.root.dataset.view === "working" ||
				(fromVoice && !completed && uiRevision === this.dockRevision)
			)
				this.setDock("compose");
			send.disabled = this.dictation.busy;
		}
	}
	private async toggleDictation(
		target = this.el("demo-prompt") as HTMLTextAreaElement,
		send = false,
	) {
		if (this.lifecycleBusy || this.asking) return;
		if (this.dictation.busy && !this.dictation.recording) return;
		const revision = this.dockRevision;
		if (!this.dictation.busy && target === this.el("demo-prompt")) {
			this.status("");
			this.dockSampleRevision = this.sampleRevision;
		}
		try {
			if (this.dictation.recording) {
				const original = this.speechTarget;
				this.voiceSending = send;
				let final: string | null;
				try {
					final = await this.dictation.stop();
				} finally {
					this.voiceSending = false;
				}
				if (revision !== this.dockRevision || this.controller.signal.aborted || original !== target)
					return;
				if (target !== this.el("demo-prompt")) {
					target.focus();
					return;
				}
				if (!final || this.sampleRevision !== this.dockSampleRevision) {
					this.setDock("compose");
					this.status("Check the draft and sample before asking. Nothing was sent.");
					return;
				}
				const prompt = [this.speechBase.trim(), final].filter(Boolean).join(" ");
				if (prompt.length > target.maxLength) {
					this.setDock("compose");
					this.status("Draft too long. Shorten before asking.");
					return;
				}
				target.value = prompt;
				if (send) await this.ask(true);
				else target.focus();
			} else {
				this.spoken.stop();
				this.speechTarget = target;
				this.speechBase = target.value;
				await this.dictation.start();
			}
		} catch (error) {
			this.status(errorText(error));
		}
	}
	private async copyMcp() {
		const connection = this.agent.connection();
		if (!connection) return;
		if (this.mcpToken !== connection.token) {
			this.commands.start(
				connection,
				(name, args, signal, guard) => this.invoke(name, args, signal, guard),
				(event) => this.activity(event),
			);
			this.mcpToken = connection.token;
		}
		await navigator.clipboard.writeText(
			JSON.stringify(
				{
					type: "http",
					url: `${location.origin}/api/demo/mcp`,
					headers: { Authorization: `Bearer ${connection.token}` },
				},
				null,
				2,
			),
		);
		this.status("Copied this session's MCP connection. It expires when you reset or disconnect.");
	}
	async reset() {
		if (this.lifecycleBusy || this.controller.signal.aborted) return;
		this.spoken.stop();
		this.dictation.cancel();
		this.dockRevision++;
		this.speechBase = "";
		this.lifecycleBusy = true;
		this.root.inert = true;
		this.commands.stop();
		this.mcpToken = null;
		this.generation++;
		this.displayRevision++;
		this.operation.abort();
		this.operation = new AbortController();
		if (this.hoverTimer) clearTimeout(this.hoverTimer);
		this.store.reset();
		this.analysisCache.clear();
		this.draft = null;
		this.selectedId = null;
		this.drawing = null;
		this.referenceFocus = null;
		this.draftBusy = false;
		this.draftRevision++;
		(this.el("demo-name") as HTMLInputElement).value = "";
		(this.el("demo-prompt") as HTMLTextAreaElement).value = "";
		(this.el("demo-save") as HTMLButtonElement).disabled = true;
		(this.el("demo-mcp") as HTMLButtonElement).disabled = true;
		this.el("demo-activity").replaceChildren();
		this.el("demo-inspections").replaceChildren();
		this.el("older-inspections").replaceChildren();
		this.el("answer-history").hidden = true;
		this.speechTarget = null;
		this.lastInspection = null;
		this.el("demo-violins").replaceChildren();
		this.renderList();
		this.drawOverlay();
		let revocationFailed = false;
		try {
			await this.agent.disconnect();
		} catch {
			revocationFailed = true;
		}
		if (this.controller.signal.aborted) {
			this.lifecycleBusy = false;
			return;
		}
		this.renderer.zoom = 1;
		this.renderer.panX = 0;
		this.renderer.panY = 0;
		try {
			await this.setMarker("labels");
			this.queueHighlight(null);
			await this.highlightTail;
			this.setLasso(false);
			this.status(
				revocationFailed
					? "Local demo reset. Remote session revocation could not be confirmed; the browser is disconnected."
					: "Demo reset. Dataset cache retained; draw a new selection.",
			);
		} finally {
			this.lifecycleBusy = false;
			if (!this.controller.signal.aborted) this.root.inert = false;
		}
		if (this.agentConfigured && !this.controller.signal.aborted) await this.connect();
		if (!this.controller.signal.aborted) this.hideDock();
	}
	async dispose() {
		this.commands.stop();
		this.controller.abort();
		this.dictation.cancel();
		this.operation.abort();
		this.generation++;
		this.displayRevision++;
		if (this.hoverTimer) clearTimeout(this.hoverTimer);
		await this.agent.disconnect().catch(() => {});
		await this.highlightTail;
		this.renderer.onViewChange = null;
		this.overlay.remove();
		this.memoryChip.remove();
		this.mapStatus.remove();
		const sidebar = document.getElementById("sidebar");
		if (sidebar) document.getElementById("controls-stash")?.append(sidebar);
		this.root.hidden = true;
		await this.device.queue.onSubmittedWorkDone().catch(() => {});
		this.highlight.destroy();
		this.highlightSpare.destroy();
	}
}
