import { DemoToolError } from "./demo-tool-errors.js";
import type { ReferencePopulation } from "./population-lookup.js";
import type { SelectionAnalysis, SelectionSpec } from "./selection-engine.js";

// Only for the pinned publication companion: these existing seven leaf gates use
// CD45RA and CCR7. This is a display shortcut, not a phenotype classifier.
export const memoryLeaves = [
	"CD4 | CM",
	"CD4 | EM",
	"CD4 | EMRA",
	"Treg | Memory",
	"CD8 | CM",
	"CD8 | EM",
	"CD8 | EMRA",
];
export const memoryPlotQuestion = "Show violin plots for the memory cells";
export const memoryGateMarkers: readonly string[] = Object.freeze(["CD45RA", "CCR7"]);
export function isCompanionMemoryUnion(inputs: readonly { id: string; name: string }[]) {
	return (
		inputs.length === memoryLeaves.length &&
		inputs.every((i) => /^ref:\d+$/.test(i.id)) &&
		memoryLeaves.every((name) => inputs.some((i) => i.name === name))
	);
}
export function requestsCompanionMemoryPlot(question: string) {
	return /^(?:(?:show(?: me)?|draw|plot)\s+)?(?:the\s+)?violin plots?\s+(?:for|of)\s+(?:the\s+)?memory(?: t)? cells$/i.test(
		question
			.trim()
			.replace(/[.,?!]+/g, " ")
			.replace(/\s+/g, " ")
			.trim(),
	);
}
export function companionMemoryPlot(refs: readonly ReferencePopulation[]) {
	const ids = memoryLeaves.map((name) => {
		const matches = refs.filter((r) => r.name === name);
		if (matches.length !== 1 || !matches[0])
			throw new DemoToolError(
				"reference_incomplete",
				"Cannot uniquely identify all seven memory references. No partial plot was drawn.",
			);
		return matches[0].id;
	});
	return { ids, markers: memoryGateMarkers };
}
export interface ViolinAnswer {
	title: string;
	scope: string;
	count: number;
	inputs: { id: string; name: string }[];
	source: SelectionSpec;
	channels: SelectionAnalysis["channels"];
}
export function violinSummary(plot: ViolinAnswer): string {
	return `${plot.title} · ${plot.count.toLocaleString()} ${plot.count === 1 ? "event" : "events"} · ${plot.channels.map((c) => c.name).join(" and ")}`;
}
export function plotMarkers(value: unknown, available: readonly string[]): string[] {
	if (
		!Array.isArray(value) ||
		value.length < 1 ||
		value.length > 3 ||
		new Set(value).size !== value.length ||
		!value.every((name) => typeof name === "string" && available.includes(name))
	)
		throw new DemoToolError(
			"invalid_plot_markers",
			"Choose one to three distinct exact channel names from inspect_dataset.",
		);
	return value;
}
