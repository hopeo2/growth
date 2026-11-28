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
				title="Instagram verification code"
				description="Instagram wants to confirm this login before continuing."
			/>
			<CardBody className="space-y-3">
				<Alert tone="info">
					Check the email (or authenticator app) linked to @{username} and enter
					the code Instagram sent. The worker is waiting for it and will
					continue the login automatically.
				</Alert>
				{delivered ? (
					<Alert tone="success">
						Code sent to the worker. This page will update on its own in a few
						seconds.
					</Alert>
				) : null}
				{error ? <Alert>{error}</Alert> : null}
				<form onSubmit={handleSubmit} className="flex items-end gap-3">
					<Field label="Verification code" className="flex-1">
						<Input
							inputMode="numeric"
							autoComplete="one-time-code"
							autoFocus
							required
							value={code}
							onChange={(event) => setCode(event.target.value)}
							placeholder="e.g. 123456"
						/>
					</Field>
					<Button type="submit" loading={pending}>
						Submit code
					</Button>
				</form>
				<p className="text-xs text-zinc-500">
					The code is used once and then discarded. If it expires, the worker
					will ask for a new one.
				</p>
			</CardBody>
		</Card>
	);
}
