import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import {
	Alert,
	Button,
	Card,
	CardBody,
	CardHeader,
	Input,
} from "@/components/ui";
import {
	cancelJobFn,
	getBrowserFrameFn,
	sendBrowserInputFn,
} from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

type Frame = {
	image: string;
	width: number;
	height: number;
	updatedAt: number;
};

type BrowserEvent =
	| { type: "click"; x: number; y: number }
	| { type: "text"; text: string }
	| {
			type: "key";
			key:
				| "Enter"
				| "Tab"
				| "Backspace"
				| "Escape"
				| "ArrowUp"
				| "ArrowDown"
				| "ArrowLeft"
				| "ArrowRight";
	  }
	| { type: "scroll"; dy: number };

/**
 * Shown while the worker is waiting in a visible Firefox window for the user
 * to complete an Instagram human check.
 *
 * The window lives on the worker machine, so the account page streams its
 * viewport and forwards the user's clicks and keystrokes. The worker applies
 * them to the real browser, then verifies the Instagram session before it
 * reports success. There is no "I confirm" shortcut: only the worker can prove
 * that the check actually produced a usable session.
 */
export function VerificationProgressCard({
	jobId,
	reason,
	message,
	username,
}: {
	jobId: string;
	reason: string;
	message: string | null;
	username: string;
}) {
	const cancelJob = useServerFn(cancelJobFn);
	const getFrame = useServerFn(getBrowserFrameFn);
	const sendInput = useServerFn(sendBrowserInputFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();
	const [frame, setFrame] = useState<Frame | null>(null);
	const [text, setText] = useState("");
	const [showFallback, setShowFallback] = useState(false);

	const checkLabel =
		reason === "recaptcha"
			? t({ fa: "کپچا", en: "reCAPTCHA" })
			: reason === "suspended"
				? t({
						fa: "مرحله «Confirm you're human»",
						en: "the “Confirm you're human” step",
					})
				: t({ fa: "بررسی امنیتی", en: "security check" });

	useEffect(() => {
		let cancelled = false;
		let timer: number | undefined;

		const poll = async () => {
			try {
				const next = (await getFrame({
					data: { jobId },
				})) as Frame | null;
				if (!cancelled && next) setFrame(next);
			} catch {
				// Keep the last frame; the worker may just be navigating.
			}
			if (!cancelled) timer = window.setTimeout(poll, 800);
		};

		void poll();
		return () => {
			cancelled = true;
			if (timer !== undefined) window.clearTimeout(timer);
		};
	}, [getFrame, jobId]);

	useEffect(() => {
		const timer = window.setTimeout(() => setShowFallback(true), 8000);
		return () => window.clearTimeout(timer);
	}, []);

	function send(events: BrowserEvent[]) {
		void sendInput({ data: { jobId, events } }).catch(() => {});
	}

	function handleClick(event: React.MouseEvent<HTMLElement>) {
		if (!frame) return;
		const rect = event.currentTarget.getBoundingClientRect();
		const x = (event.clientX - rect.left) / rect.width;
		const y = (event.clientY - rect.top) / rect.height;
		send([{ type: "click", x, y }]);
	}

	function sendText() {
		const value = text.trim();
		if (!value) return;
		send([{ type: "text", text: value }]);
		setText("");
	}

	return (
		<Card>
			<CardHeader
				title={t({
					fa: "در حال انجام تأیید اینستاگرام",
					en: "Instagram verification in progress",
				})}
				description={t({
					fa: "این پنجره مرورگر واقعی ورکر است؛ همان‌جا بررسی را کامل کنید.",
					en: "This is the worker's real browser; complete the check directly in it.",
				})}
			/>
			<CardBody>
				<Stack spacing={2}>
					<Alert tone="info">
						{message ??
							t(
								{
									fa: "اینستاگرام برای @{username} یک {check} نشان داده است. تصویر زیر پنجره ورکر است؛ روی آن کلیک کنید و بررسی را کامل کنید.",
									en: "Instagram is showing {check} for @{username}. The image below is the worker's browser; click it to complete the check.",
								},
								{ username, check: checkLabel },
							)}
					</Alert>

					{frame ? (
						<>
							<Alert tone="warning">
								{t({
									fa: "فقط روی تصویر کلیک کنید؛ کلیک‌ها مستقیماً به مرورگر ورکر ارسال می‌شوند.",
									en: "Click directly on the image; your clicks are sent to the worker's browser.",
								})}
							</Alert>

							<Box
								sx={{
									border: "1px solid",
									borderColor: "divider",
									borderRadius: 2,
									overflow: "hidden",
									backgroundColor: "#000",
									lineHeight: 0,
								}}
							>
								<Box
									component="img"
									src={frame.image}
									alt={t({
										fa: "پنجره مرورگر ورکر",
										en: "Worker browser window",
									})}
									onClick={handleClick}
									draggable={false}
									sx={{
										display: "block",
										width: "100%",
										height: "auto",
										cursor: "crosshair",
										userSelect: "none",
									}}
								/>
							</Box>

							<Stack
								direction="row"
								spacing={1}
								sx={{ flexWrap: "wrap", gap: 1, alignItems: "center" }}
							>
								<Box sx={{ flex: "1 1 220px", minWidth: 180 }}>
									<Input
										value={text}
										onChange={(event) => setText(event.target.value)}
										placeholder={t({
											fa: "متن را اینجا بنویسید…",
											en: "Type text here…",
										})}
										aria-label={t({
											fa: "متن برای ارسال به مرورگر ورکر",
											en: "Text to send to the worker browser",
										})}
									/>
								</Box>
								<Button variant="secondary" size="sm" onClick={sendText}>
									{t({ fa: "ارسال متن", en: "Type" })}
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => send([{ type: "key", key: "Enter" }])}
								>
									Enter
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => send([{ type: "key", key: "Tab" }])}
								>
									Tab
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => send([{ type: "key", key: "Backspace" }])}
								>
									⌫
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => send([{ type: "scroll", dy: -500 }])}
								>
									↑
								</Button>
								<Button
									variant="outline"
									size="sm"
									onClick={() => send([{ type: "scroll", dy: 500 }])}
								>
									↓
								</Button>
							</Stack>

							<Typography variant="caption" color="text.secondary">
								{t({
									fa: "برای نوشتن، اول روی کادر متن در تصویر کلیک کنید، سپس متن را اینجا بنویسید و «ارسال متن» را بزنید. پس از تکمیل بررسی، ورکر خودکار نشست را تأیید می‌کند و ادامه می‌دهد.",
									en: "To type, first click the text field in the image, then type here and press “Type”. After the check is complete, the worker verifies the session and continues automatically.",
								})}
							</Typography>
						</>
					) : (
						<Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
							<CircularProgress size={24} thickness={5} />
							<Box>
								<Typography variant="body2" sx={{ fontWeight: 600 }}>
									{showFallback
										? t({
												fa: "نمای زنده در دسترس نیست",
												en: "Live view is not available",
											})
										: t({
												fa: "در حال اتصال به مرورگر ورکر…",
												en: "Connecting to the worker's browser…",
											})}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{showFallback
										? t({
												fa: "این ورکر نمای زنده را فعال نکرده است. بررسی باید در دستگاه ورکر کامل شود.",
												en: "This worker did not enable the live view. The check must be completed on the worker machine.",
											})
										: t({
												fa: "پس از تکمیل، ورکر به‌صورت خودکار وارد می‌شود و کار را ادامه می‌دهد.",
												en: "Once it is done, the worker signs in and continues the job on its own.",
											})}
								</Typography>
							</Box>
						</Stack>
					)}

					{error ? <Alert>{error}</Alert> : null}

					<Box>
						<Button
							variant="outline"
							loading={pending}
							onClick={() => run(() => cancelJob({ data: { jobId } }))}
						>
							{t({ fa: "لغو این کار", en: "Cancel this job" })}
						</Button>
					</Box>
				</Stack>
			</CardBody>
		</Card>
	);
}
