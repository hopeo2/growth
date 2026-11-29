import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardHeader,
	PageHeader,
} from "@/components/ui";
import {
	applyAccountActionFn,
	listAllAccountsFn,
} from "@/functions/admin.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime, formatNumber } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/accounts")({
	loader: () => listAllAccountsFn(),
	component: AdminAccountsPage,
});

function AdminAccountsPage() {
	const accounts = Route.useLoaderData();
	const applyAction = useServerFn(applyAccountActionFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();

	return (
		<div className="space-y-6">
			<PageHeader
				title={t("nav.accounts")}
				description={t({
					fa: "همه حساب‌های اینستاگرام روی پلتفرم.",
					en: "Every Instagram account on the platform.",
				})}
			/>

			{error ? <Alert>{error}</Alert> : null}

			<Card>
				<CardHeader
					title={t(
						{ fa: "{count} حساب", en: "{count} account(s)" },
						{ count: accounts.length },
					)}
				/>
				<div className="overflow-x-auto">
					<table className="w-full text-sm">
						<thead>
							<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
								<th className="px-5 py-3 font-medium">
									{t({ fa: "حساب", en: "Account" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "مالک", en: "Owner" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "وضعیت", en: "Status" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "دنبال‌کننده", en: "Followers" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "آخرین اجرا", en: "Last run" })}
								</th>
								<th className="px-5 py-3 text-end font-medium">
									{t({ fa: "اقدامات", en: "Actions" })}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-zinc-100">
							{accounts.map((account) => (
								<tr key={account.id}>
									<td className="px-5 py-3">
										<p className="font-medium text-zinc-800" dir="ltr">
											@{account.username}
										</p>
										{account.lastError ? (
											<p className="max-w-xs truncate text-xs text-red-600">
												{account.lastError}
											</p>
										) : null}
									</td>
									<td className="px-5 py-3 text-zinc-600">
										{account.ownerEmail ?? "—"}
									</td>
									<td className="px-5 py-3">
										<Badge variant={account.status}>
											{t(statusText(account.status))}
										</Badge>
									</td>
									<td className="px-5 py-3 text-zinc-600">
										{formatNumber(account.followers)}
									</td>
									<td className="px-5 py-3 text-zinc-500">
										{formatDateTime(account.lastRunAt, lang)}
									</td>
									<td className="px-5 py-3">
										<div className="flex flex-wrap justify-end gap-2">
											{account.status === "paused" ? (
												<Button
													size="sm"
													variant="outline"
													disabled={pending}
													onClick={() =>
														run(() =>
															applyAction({
																data: {
																	accountId: account.id,
																	action: "activate",
																},
															}),
														)
													}
												>
													{t({ fa: "فعال‌سازی", en: "Activate" })}
												</Button>
											) : (
												<Button
													size="sm"
													variant="outline"
													disabled={pending}
													onClick={() =>
														run(() =>
															applyAction({
																data: {
																	accountId: account.id,
																	action: "pause",
																},
															}),
														)
													}
												>
													{t({ fa: "توقف", en: "Pause" })}
												</Button>
											)}
											<Button
												size="sm"
												variant="ghost"
												disabled={pending}
												onClick={() =>
													run(() =>
														applyAction({
															data: {
																accountId: account.id,
																action: "reset_error",
															},
														}),
													)
												}
											>
												{t({ fa: "پاک‌کردن خطا", en: "Reset error" })}
											</Button>
										</div>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</Card>
		</div>
	);
}
