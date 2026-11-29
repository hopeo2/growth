import { useServerFn } from "@tanstack/react-start";

import { Alert, Button, Card, CardBody, CardHeader } from "@/components/ui";
import { cancelJobFn, enqueueJobFn } from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

/**
 * Instagram sometimes answers a login with a check a headless worker cannot
 * complete, such as a reCAPTCHA. The worker parks the job instead of failing,
 * and this card explains what happened and how to get past it.
 */
export function SecurityCheckCard({
	accountId,
	jobId,
	message,
}: {
	accountId: string;
	jobId: string;
	message: string | null;
}) {
	const cancelJob = useServerFn(cancelJobFn);
	const enqueueJob = useServerFn(enqueueJobFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();

	async function retry() {
		await run(async () => {
			await cancelJob({ data: { jobId } });
			await enqueueJob({ data: { accountId, type: "login_check" } });
		});
	}

	return (
		<Card>
			<CardHeader
				title={t({
					fa: "بررسی امنیتی اینستاگرام",
					en: "Instagram security check",
				})}
				description={t({
					fa: "ورکر متوقف شد چون اینستاگرام به حضور انسان نیاز دارد.",
					en: "The worker stopped because Instagram needs a human here.",
				})}
			/>
			<CardBody className="space-y-3">
				<Alert tone="warning">
					{message ??
						t({
							fa: "اینستاگرام یک بررسی امنیتی نشان داده که ورکر نمی‌تواند آن را حل کند.",
							en: "Instagram is showing a security check that the worker cannot solve.",
						})}
				</Alert>
				{error ? <Alert>{error}</Alert> : null}
				<p className="text-sm text-zinc-600">
					{t({
						fa: "این معمولاً به‌خاطر شبکه پرچم‌گذاری‌شده رخ می‌دهد. یک پروکسی مسکونی در پایین اضافه کنید و دوباره بررسی ورود را اجرا کنید. یک بار ورود به اینستاگرام از یک مرورگر عادی هم می‌تواند این چالش را برای این حساب برطرف کند.",
						en: "This is usually triggered by a flagged network. Add a residential proxy below, then run the login check again. Signing in to Instagram once from a normal browser can also clear the challenge for this account.",
					})}
				</p>
				<div className="flex flex-wrap gap-2">
					<Button loading={pending} onClick={retry}>
						{t({
							fa: "اجرای دوباره بررسی ورود",
							en: "Run login check again",
						})}
					</Button>
					<Button
						variant="outline"
						loading={pending}
						onClick={() => run(() => cancelJob({ data: { jobId } }))}
					>
						{t({ fa: "لغو این کار", en: "Cancel this job" })}
					</Button>
				</div>
			</CardBody>
		</Card>
	);
}
