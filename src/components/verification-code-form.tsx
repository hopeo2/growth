import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import {
	Alert,
	Button,
	Card,
	CardBody,
	CardHeader,
	Field,
	Input,
} from "@/components/ui";
import { submitVerificationCodeFn } from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

/**
 * Instagram sometimes asks for a code sent to the account's email (or an
 * authenticator app) before it accepts a login. The worker is blocked waiting
 * for that code, so the user types it here and the worker picks it up on its
 * next poll.
 */
export function VerificationCodeForm({
	accountId,
	jobId,
	username,
}: {
	accountId: string;
	jobId: string;
	username: string;
}) {
	const submit = useServerFn(submitVerificationCodeFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();
	const [code, setCode] = useState("");
	const [delivered, setDelivered] = useState(false);

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		const ok = await run(() => submit({ data: { accountId, jobId, code } }));
		if (ok) {
			setCode("");
			setDelivered(true);
		}
	}

	return (
		<Card>
			<CardHeader
				title={t({
					fa: "کد تأیید اینستاگرام",
					en: "Instagram verification code",
				})}
				description={t({
					fa: "اینستاگرام برای ادامه، این ورود را تأیید می‌کند.",
					en: "Instagram wants to confirm this login before continuing.",
				})}
			/>
			<CardBody>
				<Stack spacing={2}>
					<Alert tone="info">
						{t(
							{
								fa: "ایمیل (یا برنامه احراز هویت) متصل به @{username} را بررسی کنید و کدی که اینستاگرام فرستاده وارد کنید. ورکر منتظر است و ورود را خودکار ادامه می‌دهد.",
								en: "Check the email (or authenticator app) linked to @{username} and enter the code Instagram sent. The worker is waiting for it and will continue the login automatically.",
							},
							{ username },
						)}
					</Alert>
					{delivered ? (
						<Alert tone="success">
							{t({
								fa: "کد به ورکر ارسال شد. این صفحه چند ثانیه دیگر به‌روزرسانی می‌شود.",
								en: "Code sent to the worker. This page will update on its own in a few seconds.",
							})}
						</Alert>
					) : null}
					{error ? <Alert>{error}</Alert> : null}
					<form onSubmit={handleSubmit}>
						<Stack
							direction={{ xs: "column", sm: "row" }}
							spacing={2}
							sx={{ alignItems: { sm: "flex-end" } }}
						>
							<Box sx={{ flex: 1, minWidth: 160 }}>
								<Field label={t({ fa: "کد تأیید", en: "Verification code" })}>
									<Input
										inputMode="numeric"
										autoComplete="one-time-code"
										dir="ltr"
										autoFocus
										required
										value={code}
										onChange={(event) => setCode(event.target.value)}
										placeholder={t({ fa: "مثلاً 123456", en: "e.g. 123456" })}
									/>
								</Field>
							</Box>
							<Button type="submit" loading={pending}>
								{t({ fa: "ارسال کد", en: "Submit code" })}
							</Button>
						</Stack>
					</form>
					<Typography variant="caption" color="text.secondary">
						{t({
							fa: "کد فقط یک بار استفاده و سپس حذف می‌شود. اگر منقضی شود، ورکر کد جدید می‌خواهد.",
							en: "The code is used once and then discarded. If it expires, the worker will ask for a new one.",
						})}
					</Typography>
				</Stack>
			</CardBody>
		</Card>
	);
}
