import { useServerFn } from "@tanstack/react-start";

import { Button } from "@/components/ui";
import { enqueueJobFn } from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

export function RunJobButton({
	accountId,
	type = "growth_run",
	label,
	variant = "primary",
	size = "md",
	onDone,
}: {
	accountId: string;
	type?: "growth_run" | "account_sync" | "login_check";
	label?: string;
	variant?: "primary" | "outline" | "secondary" | "ghost";
	size?: "sm" | "md" | "lg";
	onDone?: () => void;
}) {
	const enqueueJob = useServerFn(enqueueJobFn);
	const { pending, run } = useMutationAction();
	const { t } = useI18n();

	return (
		<Button
			variant={variant}
			size={size}
			loading={pending}
			onClick={async () => {
				const ok = await run(() => enqueueJob({ data: { accountId, type } }));
				if (ok) onDone?.();
			}}
		>
			{label ?? t({ fa: "اجرای فوری", en: "Run now" })}
		</Button>
	);
}
