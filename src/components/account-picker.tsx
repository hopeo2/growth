import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

import { Select } from "@/components/ui";
import { useI18n } from "@/lib/i18n-react";
import type { AccountSummary } from "@/server/accounts.server";

export function AccountPicker({
	accounts,
	value,
	onChange,
}: {
	accounts: AccountSummary[];
	value: string | undefined;
	onChange: (accountId: string) => void;
}) {
	const { t } = useI18n();
	if (accounts.length === 0) return null;
	return (
		<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
			<Typography
				variant="caption"
				color="text.secondary"
				sx={{ fontWeight: 650 }}
			>
				{t({ fa: "حساب", en: "Account" })}
			</Typography>
			<Select
				value={value ?? accounts[0]?.id}
				onChange={(event) => onChange(event.target.value)}
				dir="ltr"
				sx={{ minWidth: 190 }}
			>
				{accounts.map((account) => (
					<option key={account.id} value={account.id}>
						@{account.username}
					</option>
				))}
			</Select>
		</Stack>
	);
}
