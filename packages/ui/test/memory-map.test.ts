import { expect, it } from "vitest";
import { densityShape, gridSide, memoryReferences, wantsMemoryMap } from "../src/memory-map.js";

it("routes the exact highlight request but not qualified requests or gate edits", () => {
	expect(wantsMemoryMap("highlight the memory cells")).toBe(true);
	for (const text of [
		"highlight the memory cells except EMRA",
		"save a gate for memory cells",
		"show the violin plots for memory cells",
	])
		expect(wantsMemoryMap(text)).toBe(false);
	const refs = [
		"CD8 | CM",
		"Treg | Memory",
		"CD4 | Naive",
		"CD4 | EM",
		"CD4 | EM",
		"unlabelled cluster",
	].map((name, index) => ({ id: `ref:${index}`, index, name, count: null }));
	expect(memoryReferences(refs).map((r) => r.name)).toEqual(["Treg | Memory", "CD8 | CM"]);
});
it("keeps separated islands and anchors at an observed location, not between them", () => {
	const bounds = { minX: 0, minY: 0, maxX: 32, maxY: 32 },
		bins = new Uint32Array(gridSide ** 2);
	expect(densityShape(bins, bounds)).toBeNull();
	bins[6 * 32 + 4] = 21;
	bins[27 * 32 + 25] = 18;
	const s = densityShape(bins, bounds);
	if (!s) throw Error("Expected two density islands");
	expect(s.anchor).toEqual({ x: 4.5, y: 6.5 });
	expect(s.segments.some(([a]) => a.x > 20)).toBe(true);
	expect(s.segments.every(([a, b]) => Math.max(a.x, b.x) < 10 || Math.min(a.x, b.x) > 20)).toBe(
		true,
	);
});
