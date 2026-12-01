import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardHeader,
	DataTable,
	PageHeader,
	PageStack,
} from "@/components/ui";
import {
	applyAccountActionFn,
	listAllAccountsFn,
} from "@/functions/admin.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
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
	const { timeZone } = useTimeZone();

	return (
		<PageStack>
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
				<DataTable
					rows={accounts}
					getRowKey={(account) => account.id}
					columns={[
						{
							key: "account",
							header: t({ fa: "حساب", en: "Account" }),
							render: (account) => (
								<Stack spacing={0.5} sx={{ maxWidth: 280 }}>
									<Typography
										variant="body2"
										dir="ltr"
										sx={{ fontWeight: 600 }}
									>
										@{account.username}
									</Typography>
									{account.lastError ? (
										<Typography
											variant="caption"
											component="pre"
											sx={{
												color: "error.main",
												whiteSpace: "pre-wrap",
												wordBreak: "break-word",
												fontFamily: "monospace",
											}}
										>
											{account.lastError}
										</Typography>
									) : null}
								</Stack>
							),
						},
						{
							key: "owner",
							header: t({ fa: "مالک", en: "Owner" }),
							render: (account) => (
								<Typography variant="body2" color="text.secondary">
									{account.ownerEmail ?? "—"}
								</Typography>
							),
						},
						{
							key: "status",
							header: t({ fa: "وضعیت", en: "Status" }),
							render: (account) => (
								<Badge variant={account.status}>
									{t(statusText(account.status))}
								</Badge>
							),
						},
						{
							key: "followers",
							header: t({ fa: "دنبال‌کننده", en: "Followers" }),
							render: (account) => formatNumber(account.followers),
						},
						{
							key: "lastRun",
							header: t({ fa: "آخرین اجرا", en: "Last run" }),
							render: (account) => (
								<Typography variant="body2" color="text.secondary">
									{formatDateTime(account.lastRunAt, lang, timeZone)}
								</Typography>
							),
						},
						{
							key: "actions",
							header: t({ fa: "اقدامات", en: "Actions" }),
							align: "right",
							render: (account) => (
								<Stack
									direction="row"
									spacing={1}
									sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}
								>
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
								</Stack>
							),
						},
					]}
				/>
			</Card>
		</PageStack>
	);
}
