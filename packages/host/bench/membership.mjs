// Offline scoring only. No FCS parser, gate execution, network or workspace writes.
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

function requireInput(condition, message) {
	if (!condition) throw new Error(message);
}
const token = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(s);

function validate(m) {
	requireInput(m?.schema === "flowatlas-membership-v1", "Unsupported manifest");
	requireInput(
		Array.isArray(m.populations) &&
			m.populations.length > 0 &&
			m.populations.length <= 256 &&
			m.populations.every(token) &&
			new Set(m.populations).size === m.populations.length,
		"Invalid population dictionary",
	);
	requireInput(Array.isArray(m.acquisitions), "Missing acquisition inventory");
	const hashes = new Set();
	const partitions = new Map();
	const splits = new Set();
	for (const a of m.acquisitions) {
		requireInput(
			a &&
				typeof a.source === "string" &&
				/^[a-f0-9]{64}$/.test(a.source) &&
				!hashes.has(a.source) &&
				Number.isSafeInteger(a.events) &&
				a.events > 0 &&
				["development", "test"].includes(a.split),
			"Invalid or duplicate acquisition",
		);
		hashes.add(a.source);
		splits.add(a.split);
		for (const field of ["donor", "specimen", "family"]) {
			requireInput(token(a[field]), "Missing grouping key");
			const key = `${field}:${a[field]}`;
			requireInput(
				!partitions.has(key) || partitions.get(key) === a.split,
				"Related acquisitions cross the holdout boundary",
			);
			partitions.set(key, a.split);
		}
	}
	requireInput(splits.size === 2, "Both development and test inventory required");
}

async function* lines(path) {
	const stream = createReadStream(path, { encoding: "utf8" });
	const reader = createInterface({ input: stream, crlfDelay: Infinity });
	try {
		yield* reader;
	} finally {
		reader.close();
		stream.destroy();
	}
}

const counts = () => ({ tp: 0, fp: 0, fn: 0, tn: 0 });
const ratio = (n, d) => (d ? n / d : null);
const f1 = ({ tp, fp, fn }) => ratio(2 * tp, 2 * tp + fp + fn);

export async function evaluate(m, referenceRoot, predictionRoot) {
	validate(m);
	const totals = m.populations.map(counts);
	const donors = new Map();
	let acquisitions = 0;
	for (const a of m.acquisitions.filter((x) => x.split === "test")) {
		const name = `${a.source}.tsv`;
		const paths = [referenceRoot, predictionRoot].map((dir) => join(dir, name));
		const [r, p] = await Promise.all(paths.map((path) => stat(path, { bigint: true })));
		requireInput(
			r.isFile() && p.isFile() && (r.dev !== p.dev || r.ino !== p.ino),
			"Expected distinct regular label files",
		);
		const readers = paths.map(lines);
		const next = () => Promise.all(readers.map((r) => r.next()));
		if (!donors.has(a.donor)) donors.set(a.donor, m.populations.map(counts));
		const donor = donors.get(a.donor);
		try {
			const header = [m.schema, a.source, ...m.populations].join("\t");
			requireInput(
				(await next()).every((x) => x.value === header),
				"Label header mismatch",
			);
			for (let i = 0; i < a.events; i++) {
				const bits = (await next()).map(({ value }) => {
					const [id, mask, extra] = value?.split("\t") ?? [];
					requireInput(
						id === String(i) &&
							mask?.length === m.populations.length &&
							!/[^01]/.test(mask) &&
							extra === undefined,
						"Missing, reordered or invalid membership row",
					);
					return mask;
				});
				for (let p = 0; p < totals.length; p++) {
					const k =
						bits[0][p] === "1"
							? bits[1][p] === "1"
								? "tp"
								: "fn"
							: bits[1][p] === "1"
								? "fp"
								: "tn";
					totals[p][k]++;
					donor[p][k]++;
				}
			}
			requireInput(
				(await next()).every((x) => x.done),
				"Trailing membership rows",
			);
		} finally {
			await Promise.all(readers.map((r) => r.return()));
		}
		acquisitions++;
	}
	return {
		schema: "flowatlas-agreement-v1",
		acquisitions,
		donors: donors.size,
		populations: totals.map((c, index) => {
			const { tp, fp, fn, tn } = c;
			const scores = [...donors.values()].map((v) => f1(v[index])).filter((x) => x !== null);
			return {
				index,
				...c,
				referencePositive: tp + fn,
				predictedPositive: tp + fp,
				prevalence: ratio(tp + fn, tp + fn + fp + tn),
				precision: ratio(tp, tp + fp),
				recall: ratio(tp, tp + fn),
				f1: f1(c),
				donorMacroF1: ratio(
					scores.reduce((a, b) => a + b, 0),
					scores.length,
				),
				scorableDonors: scores.length,
			};
		}),
	};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const [manifest, reference, prediction] = process.argv.slice(2);
		requireInput(process.argv.length === 5, "Expected manifest, reference and prediction");
		console.log(
			JSON.stringify(
				await evaluate(JSON.parse(await readFile(manifest, "utf8")), reference, prediction),
			),
		);
	} catch (e) {
		// Native IO and JSON parser errors can contain private paths or input values.
		const known = e?.constructor === Error && !e.code;
		console.error(known ? e.message : "Could not read private evaluation inputs");
		process.exitCode = 1;
	}
}
