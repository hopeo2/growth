/**
 * Live view of the worker's Firefox window during an Instagram human check.
 *
 * The worker owns a real browser session on its own machine, so the dashboard
 * cannot simply "confirm" the check: it has to let the user interact with that
 * browser. The worker posts a screenshot of its viewport plus the page size,
 * and the account page renders it and sends clicks/keystrokes back. The worker
 * applies them with real OS input (xdotool) or Selenium, then checks whether
 * the session is genuinely signed in.
 *
 * Frames and queued input are intentionally kept in memory: they are only
 * useful while the job is running, can be large, and must not be written to
 * Postgres on every poll.
 */

export type BrowserFrame = {
	/** `data:image/jpeg;base64,...` or `data:image/png;base64,...`. */
	image: string;
	width: number;
	height: number;
	pageUrl: string | null;
	updatedAt: number;
};

export type BrowserInput =
	| { type: "click"; x: number; y: number }
	| { type: "text"; text: string }
	| { type: "key"; key: string }
	| { type: "scroll"; dy: number };

const FRAME_TTL_MS = 15_000;
const MAX_QUEUED_EVENTS = 40;

const frames = new Map<string, BrowserFrame>();
const inputQueues = new Map<string, BrowserInput[]>();

export function setBrowserFrame(
	jobId: string,
	frame: Omit<BrowserFrame, "updatedAt">,
): void {
	frames.set(jobId, { ...frame, updatedAt: Date.now() });
}

/** Latest frame for a job, or null when the worker is not streaming. */
export function getBrowserFrame(jobId: string): BrowserFrame | null {
	const frame = frames.get(jobId);
	if (!frame) return null;
	if (Date.now() - frame.updatedAt > FRAME_TTL_MS) {
		frames.delete(jobId);
		return null;
	}
	return frame;
}

export function hasBrowserFrame(jobId: string): boolean {
	return getBrowserFrame(jobId) !== null;
}

export function queueBrowserInput(jobId: string, events: BrowserInput[]): void {
	if (events.length === 0) return;
	const queue = inputQueues.get(jobId) ?? [];
	queue.push(...events);
	// A user who clicks very fast must not make the worker apply stale input
	// for minutes. Drop the oldest events and keep the freshest ones.
	if (queue.length > MAX_QUEUED_EVENTS) {
		queue.splice(0, queue.length - MAX_QUEUED_EVENTS);
	}
	inputQueues.set(jobId, queue);
}

/** Read and clear the pending input for a job (called by the worker). */
export function takeBrowserInput(jobId: string): BrowserInput[] {
	const queue = inputQueues.get(jobId);
	if (!queue || queue.length === 0) return [];
	inputQueues.delete(jobId);
	return queue;
}

/** Forget a job's live view and input. Safe to call for unknown jobs. */
export function closeBrowserView(jobId: string): void {
	frames.delete(jobId);
	inputQueues.delete(jobId);
}
