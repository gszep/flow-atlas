/** Draw the last half-second of microphone samples, oldest at the left.
 * One vertical stack of dots per time bin; silence stays on the center line. */
export function drawVoiceWaveform(canvas: HTMLCanvasElement, samples?: Float32Array) {
	const width = canvas.clientWidth,
		height = canvas.clientHeight;
	if (!width || !height) return;
	const ratio = Math.min(window.devicePixelRatio || 1, 3);
	const w = Math.round(width * ratio),
		h = Math.round(height * ratio);
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
	ctx.clearRect(0, 0, width, height);
	const pitch = 3.5,
		columns = Math.max(1, Math.floor(width / pitch));
	const rows = Math.floor((height / 2 - 1.4) / pitch);
	const levels = new Uint8Array(columns);
	for (let col = 0; col < columns; col++) {
		let energy = 0;
		if (samples) {
			const start = Math.floor((col * samples.length) / columns),
				end = Math.floor(((col + 1) * samples.length) / columns);
			for (let i = start; i < end; i++) energy += (samples[i] ?? 0) ** 2;
			energy = Math.sqrt(energy / Math.max(1, end - start));
		}
		levels[col] = Math.round(rows * Math.min(1, Math.sqrt(2 * energy)));
	}
	ctx.fillStyle = "#c0c0c5";
	for (let j = -rows; j <= rows; j++) {
		ctx.globalAlpha = 0.94 - (0.63 * Math.abs(j)) / Math.max(1, rows);
		ctx.beginPath();
		const y = height / 2 + j * pitch;
		for (let col = 0; col < columns; col++) {
			if ((levels[col] ?? 0) < Math.abs(j)) continue;
			const x = width / 2 + (col - (columns - 1) / 2) * pitch;
			ctx.moveTo(x + 1, y);
			ctx.arc(x, y, 1, 0, 2 * Math.PI);
		}
		ctx.fill();
	}
	ctx.globalAlpha = 1;
}
