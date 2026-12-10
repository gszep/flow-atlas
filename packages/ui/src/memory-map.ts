import type { ReferencePopulation } from "./population-lookup.js";
import type { Point } from "./selection-engine.js";
import { memoryLeaves } from "./violin-answer.js";
import type { LoadedWorkspace } from "./workspace.js";

const palette = ["#73d6ff", "#4699ff", "#bd97ff", "#fde074", "#71edd4", "#ffac79", "#ff88af"];
export const gridSide = 32;
export const wantsMemoryMap = (question: string) =>
	/^(?:please\s+)?(?:highlight|show|select)\s+(?:me\s+)?(?:the\s+)?memory(?:\s+t)?\s+cells[.!?]?$/i.test(
		question.trim(),
	);
export function memoryReferences(refs: readonly ReferencePopulation[]) {
	return memoryLeaves.flatMap((name, i) => {
		const matches = refs.filter((r) => r.name === name);
		const color = palette[i] as string;
		return matches.length === 1 && matches[0]
			? [
					{
						...matches[0],
						color,
						packed: Number.parseInt(color.slice(5) + color.slice(3, 5) + color.slice(1, 3), 16),
					},
				]
			: [];
	});
}
type Bounds = NonNullable<LoadedWorkspace["bounds"]>;
export interface DensityShape {
	anchor: Point;
	segments: [Point, Point][];
}
/** March a level set of the small aggregated occupancy grid. No event readback or gate fitting. */
export function densityShape(bins: Uint32Array, b: Bounds): DensityShape | null {
	const n = gridSide;
	const at = (x: number, y: number) =>
		x < 0 || y < 0 || x >= n || y >= n ? 0 : (bins[y * n + x] ?? 0);
	const density = (x: number, y: number) =>
		4 * at(x, y) +
		2 * (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) +
		at(x - 1, y - 1) +
		at(x + 1, y - 1) +
		at(x - 1, y + 1) +
		at(x + 1, y + 1);
	const point = (x: number, y: number) => ({
		x: b.minX + ((x + 0.5) * (b.maxX - b.minX)) / n,
		y: b.minY + ((y + 0.5) * (b.maxY - b.minY)) / n,
	});
	let peak = 0,
		anchor = { x: 0, y: 0 };
	for (let y = 0; y < n; y++)
		for (let x = 0; x < n; x++) {
			const d = density(x, y);
			if (d > peak && at(x, y) > 0) {
				peak = d;
				anchor = point(x, y);
			}
		}
	if (!peak) return null;
	const level = peak * 0.18,
		segments: [Point, Point][] = [];
	for (let y = -2; y < n + 1; y++)
		for (let x = -2; x < n + 1; x++) {
			const corners = [
				[x, y],
				[x + 1, y],
				[x + 1, y + 1],
				[x, y + 1],
			] as const;
			const values = corners.map(([a, b]) => density(a, b)) as [number, number, number, number];
			for (const tri of [
				[0, 1, 2],
				[0, 2, 3],
			] as const) {
				const cross: Point[] = [];
				for (const [i, j] of [
					[tri[0], tri[1]],
					[tri[1], tri[2]],
					[tri[2], tri[0]],
				] as const) {
					const a = values[i],
						c = values[j];
					if (a >= level === c >= level) continue;
					const t = (level - a) / (c - a),
						u = corners[i],
						v = corners[j];
					cross.push(point(u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1])));
				}
				if (cross[0] && cross[1]) segments.push([cross[0], cross[1]]);
			}
		}
	return { anchor, segments };
}

const ns = "http://www.w3.org/2000/svg";
export function drawMemoryShapes(
	svg: SVGSVGElement,
	shapes: readonly (DensityShape & { name: string; color: string })[],
	project: (p: Point) => Point,
	width: number,
	height: number,
) {
	if (!shapes.length) return;
	// The map transform is affine; read DOM dimensions only twice per frame.
	const origin = project({ x: 0, y: 0 }),
		unit = project({ x: 1, y: 1 });
	const screen = (p: Point) => ({
		x: origin.x + p.x * (unit.x - origin.x),
		y: origin.y + p.y * (unit.y - origin.y),
	});
	const occupied: { x: number; y: number }[] = [];
	const element = (tag: "path" | "text", attrs: Record<string, string>) => {
		const el = document.createElementNS(ns, tag);
		for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
		svg.append(el);
		return el;
	};
	for (const { name, color, segments, anchor } of shapes) {
		const path = segments
			.map(([a, b]) => {
				const p = screen(a),
					q = screen(b);
				return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
			})
			.join("");
		element("path", {
			d: path,
			stroke: color,
			"stroke-width": "1.6",
			fill: "none",
			class: "density-outline",
		});
		const p = screen(anchor);
		if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) continue;
		const x = Math.max(4, Math.min(width - 92, p.x + 8));
		const y = Array.from(
			{ length: 31 },
			(_, i) => p.y - 7 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 17,
		).find(
			(y) =>
				y > 16 &&
				y < height - 4 &&
				!occupied.some((q) => Math.abs(q.x - x) < 92 && Math.abs(q.y - y) < 16),
		);
		if (y === undefined) continue;
		occupied.push({ x, y });
		element("path", { d: `M${p.x} ${p.y}L${x + 3} ${y - 4}`, stroke: color });
		element("text", {
			x: String(x),
			y: String(y),
			fill: color,
			class: "memory-label",
		}).textContent = name;
	}
}
