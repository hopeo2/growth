import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AccountPicker } from "@/components/account-picker";
import {
	Badge,
	Card,
	CardHeader,
	DataTable,
	EmptyState,
	PageHeader,
	PageStack,
	Select,
} from "@/components/ui";
import { listAccountsFn } from "@/functions/accounts.functions";
import { listActivityLogsFn } from "@/functions/logs.functions";
import { actionText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { formatDateTime } from "@/lib/utils";

const ACTIONS = [
	"like",
	"follow",
	"unfollow",
	"comment",
	"story",
	"dm",
	"login",
	"info",
	"warning",
	"error",
] as const;

type LogAction = (typeof ACTIONS)[number];

export const Route = createFileRoute("/_authenticated/logs")({
	validateSearch: (
		search: Record<string, unknown>,
	): { account?: string; action?: LogAction } => ({
		account: typeof search.account === "string" ? search.account : undefined,
		action:
			typeof search.action === "string" &&
			(ACTIONS as readonly string[]).includes(search.action)
				? (search.action as LogAction)
				: undefined,
	}),
	loaderDeps: ({ search }) => ({
		account: search.account,
		action: search.action,
	}),
	loader: async ({ deps }) => {
		const [accounts, logs] = await Promise.all([
			listAccountsFn(),
			listActivityLogsFn({
				data: {
					accountId: deps.account,
					actions: deps.action ? [deps.action] : undefined,
					limit: 200,
				},
			}),
		]);
		return { accounts, logs };
	},
	component: LogsPage,
});

function LogsPage() {
	const { accounts, logs } = Route.useLoaderData();
	const navigate = useNavigate();
	const search = Route.useSearch();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();

	return (
		<PageStack>
			<PageHeader
				title={t("nav.logs")}
				description={t({
					fa: "هر اقدامی که ورکرهای خودکارسازی انجام داده‌اند.",
					en: "Every action the automation workers performed.",
				})}
				action={
					<Stack
						direction="row"
						spacing={1.5}
						sx={{ alignItems: "center", flexWrap: "wrap" }}
					>
						<Box sx={{ minWidth: 160 }}>
							<Select
								value={search.action ?? "all"}
								onChange={(event) =>
									navigate({
										to: "/logs",
										search: {
											account: search.account,
											action:
												event.target.value === "all"
													? undefined
													: (event.target.value as LogAction),
										},
									})
								}
							>
								<option value="all">
									{t({ fa: "همه اقدامات", en: "All actions" })}
								</option>
								{ACTIONS.map((action) => (
									<option key={action} value={action}>
										{t(actionText(action))}
									</option>
								))}
							</Select>
						</Box>
						<AccountPicker
							accounts={accounts}
							value={search.account}
							onChange={(account) =>
								navigate({
									to: "/logs",
									search: { account, action: search.action },
								})
							}
						/>
					</Stack>
				}
			/>

			<Card>
				<CardHeader
					title={t(
						{ fa: "{count} رکورد", en: "{count} entries" },
						{ count: logs.length },
					)}
				/>
				<DataTable
					rows={logs}
					getRowKey={(log) => log.id}
					empty={
						<EmptyState
							title={t({
								fa: "فعالیتی مطابق فیلترها نیست",
								en: "No matching activity",
							})}
							description={t({
								fa: "یک کار رشد اجرا کنید یا فیلترهای بالا را تغییر دهید.",
								en: "Run a growth job or adjust the filters above.",
							})}
						/>
					}
					columns={[
						{
							key: "time",
							header: t({ fa: "زمان", en: "Time" }),
							render: (log) => (
								<Typography
									variant="body2"
									color="text.secondary"
									sx={{ whiteSpace: "nowrap" }}
								>
									{formatDateTime(log.createdAt, lang, timeZone)}
								</Typography>
							),
						},
						{
							key: "action",
							header: t({ fa: "اقدام", en: "Action" }),
							render: (log) => (
								<Badge variant={log.action}>{t(actionText(log.action))}</Badge>
							),
						},
						{
							key: "target",
							header: t({ fa: "هدف", en: "Target" }),
							render: (log) => (
								<Typography variant="body2" dir="auto">
									{log.target ?? "—"}
								</Typography>
							),
						},
						{
							key: "message",
							header: t({ fa: "جزئیات", en: "Details" }),
							render: (log) => (
								<Typography
									variant="body2"
									color="text.secondary"
									sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
								>
									{log.message ?? "—"}
								</Typography>
							),
						},
					]}
				/>
			</Card>
		</PageStack>
	);
}
