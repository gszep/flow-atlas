import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { evaluate } from "../bench/membership.mjs";

const acquisition = (id: string, split: string, events: number) => ({
	source: id.repeat(64),
	donor: id,
	specimen: id,
	family: id,
	split,
	events,
});
const a = acquisition("a", "test", 4);
const b = acquisition("b", "test", 1);
const dev = acquisition("c", "development", 8);
const m = {
	schema: "flowatlas-membership-v1",
	populations: ["rare", "empty", "miss", "extra"],
	acquisitions: [a, b, dev],
};
let root: string, ref: string, pred: string;
async function labels(dir: string, sample: typeof a, rows: string[], names = m.populations) {
	await writeFile(
		join(dir, `${sample.source}.tsv`),
		[[m.schema, sample.source, ...names].join("\t"), ...rows, ""].join("\n"),
	);
}
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "agreement-"));
	ref = join(root, "ref");
	pred = join(root, "pred");
	await Promise.all([mkdir(ref), mkdir(pred)]);
	await Promise.all([
		labels(ref, a, ["0\t1010", "1\t0000", "2\t0000", "3\t0000"]),
		labels(pred, a, ["0\t0000", "1\t1001", "2\t0000", "3\t0000"]),
		labels(ref, b, ["0\t1000"]),
		labels(pred, b, ["0\t1000"]),
	]);
});
afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

it("distinguishes equal counts from equal membership and excludes empty/empty donors from macro F1", async () => {
	const report = await evaluate(m, ref, pred);
	expect(report).toMatchObject({
		acquisitions: 2,
		donors: 2,
		populations: [
			{ tp: 1, fp: 1, fn: 1, tn: 2, f1: 0.5, donorMacroF1: 0.5 },
			{
				referencePositive: 0,
				predictedPositive: 0,
				precision: null,
				recall: null,
				f1: null,
				donorMacroF1: null,
				scorableDonors: 0,
			},
			{ referencePositive: 1, recall: 0, precision: null, f1: 0, scorableDonors: 1 },
			{ predictedPositive: 1, recall: null, precision: 0, f1: 0 },
		],
	});
	expect(JSON.stringify(report)).not.toContain(a.source);
});
it.each(["donor", "specimen", "family"] as const)(
	"rejects shared %s across partitions before scoring",
	async (key) => {
		await expect(
			evaluate({ ...m, acquisitions: [a, { ...dev, [key]: a[key] }] }, ref, pred),
		).rejects.toThrow("holdout");
	},
);
it("weights donors rather than acquisitions or events in the macro score", async () => {
	const c = { ...acquisition("d", "test", 4), donor: a.donor };
	const rows = ["0\t1000", "1\t1000", "2\t1000", "3\t1000"];
	await Promise.all([labels(ref, c, rows), labels(pred, c, rows)]);
	const { populations } = await evaluate({ ...m, acquisitions: [...m.acquisitions, c] }, ref, pred);
	expect(populations[0].f1).toBeCloseTo(10 / 12);
	expect(populations[0].donorMacroF1).toBeCloseTo((8 / 10 + 1) / 2);
});
it.each([
	["missing", ["0\t1010"]],
	["duplicate", ["0\t1010", "0\t0000"]],
	["reordered", ["1\t0000", "0\t1010"]],
	["unknown", ["0\t?010"]],
	["trailing", ["0\t1010", "1\t0000", "2\t0000", "3\t0000", "4\t0000"]],
] as const)("rejects %s events instead of silently intersecting", async (_, rows) => {
	await labels(pred, a, [...rows]);
	await expect(evaluate(m, ref, pred)).rejects.toThrow(/membership/);
});
it("rejects label dictionary drift and accidental self-comparison", async () => {
	await labels(pred, a, [], [...m.populations].reverse());
	await expect(evaluate(m, ref, pred)).rejects.toThrow("header");
	await expect(evaluate(m, ref, ref)).rejects.toThrow("distinct");
});
it("runs the documented offline CLI and emits only the aggregate report", async () => {
	const manifest = join(root, "manifest.json");
	await writeFile(manifest, JSON.stringify(m));
	const stdout = execFileSync(
		process.execPath,
		[fileURLToPath(new URL("../bench/membership.mjs", import.meta.url)), manifest, ref, pred],
		{ encoding: "utf8" },
	);
	expect(JSON.parse(stdout)).toEqual(await evaluate(m, ref, pred));
});
