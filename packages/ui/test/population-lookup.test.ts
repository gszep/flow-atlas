import { expect, it } from "vitest";
import { DemoPopulations } from "../src/demo-populations.js";
import { DemoToolError } from "../src/demo-tool-errors.js";
import { referencePopulations, resolvePopulation } from "../src/population-lookup.js";

const refs = referencePopulations(
	Array.from(
		{ length: 23 },
		(_, i) =>
			({ 18: "CD8 | CM", 19: "CD8 | EM", 20: "CD8 | EMRA", 21: "CD8 | Naive" })[i] ??
			`Population ${i}`,
	),
	[],
);
it("keeps incomplete and absent reference counts unknown, not zero", () => {
	const samples = [
		{
			count: 3,
			skippedGateCount: 0,
			gateCounts: [
				{ name: "a", isLeaf: true, count: null },
				{ name: "b", isLeaf: true, count: 0 },
			],
		},
	];
	expect(referencePopulations(["a", "b", "c"], samples)).toMatchObject([
		{ count: null },
		{ count: 0 },
		{ count: null },
	]);
});
it("binds whole-workspace counts to the workspace order; an incomplete sample is not zero", () => {
	const sample = (n: number) => ({
		count: 10,
		skippedGateCount: 0,
		gateCounts: [{ name: "leaf", isLeaf: true, count: n }],
	});
	const samples = [sample(2), sample(3)];
	expect(referencePopulations(["missing", "leaf"], samples)).toEqual([
		{ id: "ref:0", index: 0, name: "missing", count: null },
		{ id: "ref:1", index: 1, name: "leaf", count: 5 },
	]);
	expect(
		referencePopulations(["leaf"], [...samples, { ...sample(0), skippedGateCount: 1 }])[0]?.count,
	).toBeNull();
});
it("every advertised CD8 reference is inspectable by canonical id and legacy index", () => {
	for (const index of [18, 19, 20, 21]) {
		const reference = refs[index] as (typeof refs)[number];
		const targets = [reference.id, index, String(index), `reference:${index}`, reference.name];
		expect(targets.map((id) => resolvePopulation(id, [], refs).source)).toEqual(
			targets.map(() => ({ kind: "reference", population: index })),
		);
	}
});
it("keeps named IDs separate and returns actionable recovery for unknown lookups", () => {
	const store = new DemoPopulations();
	const p = store.add(
		{
			name: "Unknown CD8 ISH?",
			actor: "human",
			source: { kind: "reference", population: 20 },
			analysis: { count: 20, total: 100, channels: [] },
			refines: null,
			rationale: "",
		},
		0,
	);
	expect(resolvePopulation(p.id, store.items, refs).named).toBe(p);
	expect(resolvePopulation("all", store.items, refs).source).toEqual({ kind: "all" });
	let error: unknown;
	try {
		resolvePopulation("fake-reference-id", store.items, refs);
	} catch (e) {
		error = e;
	}
	expect(error).toBeInstanceOf(DemoToolError);
	expect((error as DemoToolError).code).toBe("population_not_found");
	expect(JSON.stringify((error as DemoToolError).recovery)).toContain("ref:20");
});
it("does not let a display name shadow a stable reference id", () => {
	const store = new DemoPopulations();
	store.add(
		{
			name: "ref:18",
			actor: "human",
			source: { kind: "reference", population: 0 },
			analysis: { count: 1, total: 1, channels: [] },
			refines: null,
			rationale: "",
		},
		0,
	);
	expect(resolvePopulation("ref:18", store.items, refs).reference?.index).toBe(18);
});
