import { eslintCompatPlugin } from "@oxlint/plugins";

import { bans } from "./rules/bans.ts";
import { derivedReportsRule } from "./rules/derived-reports.ts";
import { noHandOptionRule } from "./rules/no-hand-option.ts";
import { noHandTypedCallbackRule } from "./rules/no-hand-typed-callback.ts";
import { noIdTextRule } from "./rules/no-id-text.ts";
import { noTagChainRule } from "./rules/no-tag-chain.ts";
import { noUndeclaredScheduleRule } from "./rules/no-undeclared-schedule.ts";
import { noEventNameFilterRule } from "./rules/no-event-name-filter.ts";
import { noRawEventRule } from "./rules/no-raw-event.ts";
import { noSpecIdsRule } from "./rules/no-spec-ids.ts";
import { noBareExportRule } from "./rules/no-bare-export.ts";
import { ownersOnlyRule } from "./rules/owners-only.ts";
import { pairedRefusalsRule } from "./rules/paired-refusals.ts";
import { rulesArgumentRule } from "./rules/rules-argument.ts";
import { timersDecidedRule } from "./rules/timers-decided.ts";

const flowStateLintPlugin = eslintCompatPlugin({
  meta: { name: "flow-state" },
  rules: {
    "no-bare-export": noBareExportRule,
    "no-spec-ids": noSpecIdsRule,
    "derived-reports": derivedReportsRule,
    "no-raw-event": noRawEventRule,
    "no-event-name-filter": noEventNameFilterRule,
    "no-hand-option": noHandOptionRule,
    "no-hand-typed-callback": noHandTypedCallbackRule,
    "no-id-text": noIdTextRule,
    "no-tag-chain": noTagChainRule,
    "no-undeclared-schedule": noUndeclaredScheduleRule,
    "owners-only": ownersOnlyRule,
    "paired-refusals": pairedRefusalsRule,
    "rules-argument": rulesArgumentRule,
    "timers-decided": timersDecidedRule,
    ...bans,
  },
});

export default flowStateLintPlugin;
