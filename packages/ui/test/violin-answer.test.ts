import { describe, expect, it } from "vitest";
import { referencePopulations } from "../src/population-lookup.js";
import {
	companionMemoryPlot,
	isCompanionMemoryUnion,
	plotMarkers,
	requestsCompanionMemoryPlot,
	violinSummary,
} from "../src/violin-answer.js";

const names = [
	"CD4 | EMRA",
	"CD8 | EM",
	"Treg | Memory",
	"CD8 | CM",
	"CD4 | CM",
	"CD4 | EM",
	"CD8 | EMRA",
];
const refs = referencePopulations(names, [{ count: 100, skippedGateCount: 1, gateCounts: [] }]);
describe("focused violin requests", () => {
	it("recognizes the dictated request without swallowing a comparison, marker, or subset qualifier", () => {
		expect(requestsCompanionMemoryPlot("Show me the Violin plots. For the memory cells.")).toBe(
			true,
		);
		for (const q of [
			"Compare memory and naive cells",
			"Show the violin plots for memory cells excluding EMRA",
			"Show CD127 violin plots for memory cells",
			"How significant are these violin plots for memory cells?",
		])
			expect(requestsCompanionMemoryPlot(q)).toBe(false);
	});
	it("resolves the seven exact gates by name regardless of index and selects only the two gate axes", () => {
		const request = companionMemoryPlot(refs);
		expect(new Set(request.ids)).toEqual(new Set(refs.map((r) => r.id)));
		expect(request.markers).toEqual(["CD45RA", "CCR7"]);
		expect(isCompanionMemoryUnion(refs)).toBe(true);
		expect(isCompanionMemoryUnion(refs.map((r) => ({ ...r, id: "custom" })))).toBe(false);
		expect(() => companionMemoryPlot(refs.slice(1))).toThrow(/No partial/);
		expect(() => companionMemoryPlot([...refs, ...refs])).toThrow(/uniquely/);
	});
	it("does not invent markers or rank by an untested significance score", () => {
		const available = ["CCR7", "CD45RA", "CD25", "CD127"];
		expect(plotMarkers(["CD127", "CCR7"], available)).toEqual(["CD127", "CCR7"]);
		for (const invalid of [[], ["CD127", "CD127"], ["CD4"], available])
			expect(() => plotMarkers(invalid, available)).toThrow();
	});
	it("summarizes the chart actually rendered, including requested marker order", () => {
		const measured = {
			index: 0,
			finiteCount: 1,
			missingCount: 0,
			min: 4,
			max: 4,
			median: 4,
			bins: [1],
			domain: "display-transformed" as const,
			approximateMedian: true as const,
		};
		expect(
			violinSummary({
				title: "Selected cells",
				scope: "All samples",
				inputs: [],
				source: { kind: "all" },
				count: 1,
				channels: [
					{ ...measured, name: "CD127" },
					{ ...measured, index: 1, name: "CCR7" },
				],
			}),
		).toBe("Selected cells · 1 event · CD127 and CCR7");
	});
});
