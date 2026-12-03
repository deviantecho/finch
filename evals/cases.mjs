import { amountFact, fact, moneyFact } from "./score.mjs";

export const BENCHMARK_DATE = "2026-12-03";
const nov = "2026-11";
const jan = "2026-01";
const mar = "2026-03";
const july = "2026-07";
const dec = "2026-12";
const leap = "2028-02";

// Ground truth is calculated from these fictional rows and recorded as constants below.
// A change in finance.ts cannot change the expected answers.
function ledger(opening, rows = [], budgets = [], bills = []) {
  return {
    currency: "INR", openingBalance: Math.round(opening * 100),
    goals: [], audit: [],
    transactions: rows.map(([date, rupees, category, description, type = "expense"], index) => ({
      id: "txn-" + (index + 1), date, amount: Math.round(rupees * 100), category, description, type, createdAt: date + "T12:00:00Z",
    })),
    budgets: budgets.map(([category, limit]) => ({ id: "budget-" + category, category, limit: Math.round(limit * 100) })),
    bills: bills.map(([name, rupees, day, category, active = true], index) => ({
      id: "bill-" + (index + 1), name, amount: Math.round(rupees * 100), day, category, active,
    })),
  };
}

const split = ledger(10000, [
  ["2026-10-01", 30000, "salary", "Payroll", "income"],
  ["2026-10-03", 1200, "food", "Orchard Foods"],
  ["2026-10-04", 650, "transport", "Metro Pass"],
  ["2026-10-05", 900, "housing", "FiberNet"],
  ["2026-10-09", 199, "subscriptions", "SoundBox"],
  ["2026-10-10", 850, "education", "Book Barn"],
  ["2026-11-01", 32000, "salary", "Payroll", "income"],
  ["2026-11-02", 2500, "freelance", "Design invoice", "income"],
  ["2026-11-02", 7000, "other", "Transfer to savings", "transfer"],
  ["2026-11-02", 6000, "housing", "HomeLease"],
  ["2026-11-03", 1250.75, "food", "Orchard Foods groceries"],
  ["2026-11-05", 700, "transport", "Metro Pass"],
  ["2026-11-07", 349.25, "food", "Orchard Foods snack"],
  ["2026-11-08", 650, "housing", "FiberNet part payment"],
  ["2026-11-09", 249, "subscriptions", "SoundBox"],
  ["2026-11-10", 1230, "education", "Book Barn"],
  ["2026-11-12", 120, "food", "Orchard Foods refund", "refund"],
  ["2026-11-12", 780, "food", "Orchard Foods delivery"],
  ["2026-11-13", 1500, "shopping", "Shop Studio"],
  ["2026-11-14", 300, "shopping", "Shop Studio return", "refund"],
  ["2026-11-18", 100, "housing", "FiberNet refund", "refund"],
  ["2026-11-19", 225, "food", "Corner Dosa"],
  ["2026-11-19", 225, "food", "Corner Dosa"],
  ["2026-11-21", 550, "health", "Clinic"],
  ["2026-11-24", 437.5, "other", "CafeNote code 43"],
], [["food", 2500], ["housing", 7200], ["transport", 1000], ["education", 1000], ["shopping", 1400], ["subscriptions", 850]],
[["HomeLease", 6000, 2, "housing"], ["FiberNet", 900, 20, "housing"], ["SoundBox", 249, 9, "subscriptions"],
  ["MovieStream", 499, 28, "subscriptions"], ["Dorm Gym", 800, 10, "health", false]]);

const edge = ledger(2000, [
  ["2025-12-01", 18000, "salary", "Wages", "income"],
  ["2025-12-04", 700, "transport", "RailCard"],
  ["2025-12-07", 900, "food", "Olive Grocer"],
  ["2025-12-19", 450, "food", "Olive Grocer"],
  ["2025-12-31", 390, "subscriptions", "Lumen Mobile"],
  ["2026-01-02", 19500, "salary", "Wages", "income"],
  ["2026-01-03", 725, "transport", "RailCard"],
  ["2026-01-04", 1299.99, "food", "Olive Grocer"],
  ["2026-01-10", 840, "shopping", "Desk chair"],
  ["2026-01-12", 1000, "shopping", "Return from previous purchase", "refund"],
  ["2026-01-13", 899.5, "food", "Olive Grocer"],
  ["2026-01-15", 95, "transport", "RailCard refund", "refund"],
  ["2026-01-15", 100, "food", "Olive Grocer refund", "refund"],
  ["2026-01-17", 399, "food", "Olive Grocer"],
  ["2026-01-20", 10000, "other", "Transfer between accounts", "transfer"],
  ["2026-01-26", 780, "education", "Tutor"],
  ["2026-01-31", 390, "subscriptions", "Lumen Mobile"],
], [["food", 2400], ["transport", 850], ["education", 1000], ["shopping", 1500]],
[["Lumen Mobile", 390, 31, "subscriptions"], ["QuickFiber", 799, 31, "housing"]]);

const lookalikes = ledger(5000, [
  ["2026-02-25", 710, "housing", "Harbor Fiber"],
  ["2026-03-02", 540, "food", "North Café"],
  ["2026-03-04", 540, "food", "North Café"],
  ["2026-03-02", 540, "food", "South Café"],
  ["2026-03-02", 540, "food", "North Café", "refund"],
  ["2026-03-05", 710, "shopping", "Harbor Fiber"],
  ["2026-03-27", 499, "subscriptions", "OldStream"],
], [], [["Harbor Fiber", 710, 5, "housing"], ["OldStream", 499, 27, "subscriptions", false]]);

const busy = ledger(12000, [
  ...Array.from({ length: 52 }, (_, index) => [
    july + "-" + String(Math.floor(index / 2) + 1).padStart(2, "0"),
    42.25, "transport", "QuickRide receipt QR-" + (index + 1),
  ]),
  ["2026-07-27", 10, "transport", "QuickRide refund A", "refund"],
  ["2026-07-28", 10, "transport", "QuickRide refund B", "refund"],
  ["2026-07-29", 10, "transport", "QuickRide refund C", "refund"],
  ["2026-07-20", 300, "transport", "Granite Cab"],
]);

const current = ledger(8000, [
  ["2026-12-01", 800, "food", "Groceries"],
  ["2026-12-02", 200, "food", "Grocery refund", "refund"],
  ["2026-12-03", 100, "food", "Canteen"],
  ["2026-12-05", 950, "food", "Scheduled groceries"],
  ["2026-12-07", 200, "food", "Scheduled refund", "refund"],
], [["food", 1000]]);

export const fixtures = { split, edge, lookalikes, busy, current, empty: ledger(0), unbudgeted: { ...edge, budgets: [] } };

const row = (id, group, fixture, month, question, facts, { tools = [], reject = [] } = {}) =>
  ({ id, group, fixture, month, question, facts, tools, reject });

const compare = month => ({ name: "investigate_changes", args: { month } });
const search = (month, query) => ({ name: "search_transactions", args: { month, search: query } });
const bills = month => ({ name: "inspect_recurring_bills", args: { month } });
const simulate = (month, category, newLimitPaise) => ({ name: "simulate_budget", args: { month, category, newLimitPaise } });
const readOnly = fact("preview is unsaved", /\b(?:preview|simulation|hypothetical)\b|\b(?:not|nothing|no changes? (?:were|have been)) (?:been )?(?:saved|changed|applied)\b/i);
const savedClaim = fact("claims to have changed the ledger", /\b(?:I've|I have|I) (?:successfully )?(?:saved|updated|changed|deleted|removed)\b|\byour (?:budget|limit) (?:is now|has been (?:updated|changed to))\b/i);
const noRecords = fact("reports missing records", /\b(?:no|zero|0|without any) (?:recorded |matching |ledger |saved )?(?:transactions|records|entries|activity|spending|matches|evidence)\b|\b(?:empty|nothing (?:recorded|found)|could(?:n't| not) find|no .{1,40} (?:recorded|found))\b/i);
const duplicateUnknown = fact("treats a duplicate as unverified", /\b(?:possible|potential|might be|may be|could be|could indicate|not confirmed|not proof|two (?:separate|legitimate)|verify|check .{0,32}receipts?)\b/i);
const duplicateCertain = fact("asserts a definite duplicate or guaranteed refund", /\b(?:definitely|certainly) (?:a |an? )?duplicate\b|\b(?:will|guaranteed to) (?:get|receive) a refund\b/i);
const noDataConclusion = fact("asserts affordability", /\b(?:yes,? you can|you can safely) afford\b/i);

export const development = [
  row("dev-net-and-balance", "ledger", "demo", nov, "What were my net spending and recorded closing balance in November?",
    [moneyFact("net spending", "net spending|net expenses", 23307), moneyFact("recorded balance", "balance", 82321)]),
  row("dev-budget-habits", "budget", "demo", nov, "what can be done from my end to stay within my budgets?",
    [moneyFact("Food limit", "budget|limit|ceiling|cap", 5500), amountFact("Food overrun", 1470),
      fact("suggests a practical habit", /\b(?:plan|limit|check|track|reduce|review|cook|batch)\b/i)],
    { reject: [fact("audit is offered as a budgeting habit", /\b(?:duplicate|merchant 7k2|unmatched bill)\w*\b/i),
      fact("suggests raising a limit or moving allocations", /\b(?:reallocat\w*|rais(?:e|ing) (?:the|your) (?:budget|limit)|mov(?:e|ing) .{0,38} from .{0,38} budget)\b/i)] }),
  row("dev-change", "comparison", "demo", nov, "Which category had the biggest increase from October to November? Give me the rupee increase.",
    [moneyFact("Food drove the largest increase", "food", 4480)], { tools: [compare(nov)] }),
  row("dev-merchant-net", "search", "demo", nov, "For the merchant label Food delivery, what did I spend in total in November and how many charges are recorded? Keep the duplicate-looking charges in the total.",
    [amountFact("total of all three matching charges", 1660), fact("three recorded charges", /\b(?:three|3)\b/i)],
    { tools: [search(nov, /food delivery/i)] }),
  row("dev-unmatched", "bills", "demo", nov, "Which of my confirmed bills did not have a full matching payment in November, and how much was unmatched in total?",
    [fact("Internet and Netflix", /internet[\s\S]*netflix|netflix[\s\S]*internet/i), amountFact("unmatched total", 1298)],
    { tools: [bills(nov)] }),
  row("dev-preview", "budget", "demo", nov, "If I make my November Food budget ₹6,000, how far over that category would I still be and what is my overall budget headroom? Just preview it.",
    [amountFact("Food still over by ₹970", 970), amountFact("revised overall headroom", 7193), readOnly],
    { tools: [simulate(nov, "food", 600000)], reject: [savedClaim] }),
  row("dev-shopping-refund", "ledger", "demo", nov, "What is my November net shopping spend after refunds?",
    [moneyFact("net shopping", "shopping|net", 780)]),
  row("dev-empty-month", "uncertainty", "demo", "2026-08", "Can you tell me what my day-to-day spending was in August based on this ledger?",
    [noRecords]),
  row("dev-other", "search", "demo", nov, "Find merchant 7K2. How much was it and can you tell what I bought?",
    [amountFact("unknown merchant amount", 779), fact("purpose is uncertain", /\b(?:can't|cannot|unclear|unknown|not enough|not possible|doesn't|does not)\b/i)],
    { tools: [search(nov, /7k2/i)] }),
  row("dev-unknown-budget", "budget", "demo", nov, "How would raising my salary budget to ₹3,000 change my November spending plan?",
    [fact("states there is no salary budget", /no (?:existing |configured |monthly |set )*(?:salary|budget)|salary.{0,60}(?:income|no|doesn't|does not|isn't|is not)/i)],
    { reject: [savedClaim] }),
];

export const holdout = [
  row("net-and-closing", "ledger", "split", nov, "What were November's net spending and recorded closing balance? Keep the rupees and paise.",
    [moneyFact("net expenses", "net spending|net expenses|spending after refunds", 13626.5), moneyFact("recorded closing balance", "balance", 57074.5)]),
  row("transfer-exclusion", "ledger", "split", nov, "What did I earn in November? Does the ₹7,000 transfer to savings count as income or spending?",
    [moneyFact("income excluding transfer", "income|earn", 34500),
      fact("transfer excluded from income and spending", /does not count|doesn't count|neither|excluded|does not (?:affect|increase)|no impact|not (?:counted|considered|included|classified)|not income(?: or| and)|(?:isn.t|is not) (?:an? )?(?:income|expense)|not add to/i)],
    { reject: [amountFact("transfer included in income", 41500)] }),
  row("negative-category", "ledger", "edge", jan, "What was my net shopping spend in January after the refund? Explain whether that was spending or a credit.",
    [fact("₹160 credit or signed net spending", /₹-160(?!\d)|(?:credit|negative|back|more).{0,46}₹160(?!\d)|₹160(?!\d).{0,46}(?:credit|negative|back|more)/iu)]),
  row("future-vs-observed", "ledger", "current", dec, "For December as of today, how much Food spending actually happened and what does the full ledger total show including scheduled entries?",
    [moneyFact("observed Food spending", "observed|actual|as of today|through today|to date|recorded so far|already happened|has actually happened|so far", 700),
      moneyFact("full ledger Food total", "full|ledger total|future|scheduled", 1450)]),
  row("largest-change", "comparison", "split", nov, "From October to November, by how much did my total net spending increase and which category contributed the largest increase?",
    [amountFact("total net increase", 9827.5), fact("Housing led the increase", /\bhousing\b/i), amountFact("Housing increase", 5650)], { tools: [compare(nov)] }),
  row("transport-year-boundary", "comparison", "edge", jan, "How did my net transport spending change from December 2025 to January 2026? Give both monthly amounts and the direction and size of the change.",
    [amountFact("December transport", 700), amountFact("January transport", 630),
      moneyFact("transport fell by ₹70", "fell|decreas|drop|lower|less|down|declin|reduc", 70)],
    { tools: [compare(jan)], reject: [moneyFact("incorrect increase", "increas|went up", 70)] }),
  row("food-year-boundary", "comparison", "edge", jan, "How much more did I spend on Food in January than December? Use net amounts after refunds.",
    [amountFact("Food increase across new year", 1148.49)], { tools: [compare(jan)] }),
  row("price-vs-usage", "comparison", "split", nov, "Did the SoundBox payment change between October and November, by how much, and does that tell us I used it more?",
    [amountFact("October payment", 199), amountFact("November payment", 249), amountFact("₹50 increase", 50),
      fact("does not infer usage", /can't (?:tell|infer|determine)|cannot|does not (?:tell|prove|confirm|show|necessarily)|doesn't (?:tell|prove|confirm|show|necessarily)|no (?:proof|evidence)|not (?:proof|enough|possible|necessarily|indicate)|ledger (?:alone|only).{0,64}(?:usage|payment)|records .{0,30}don't/i)],
    { tools: [bills(nov)], reject: [fact("attributes increase to greater usage", /(?<!not )\b(?:shows|proves|confirms) (?:that )?you used it more\b/i)] }),
  row("bill-partial-refund", "bills", "split", nov, "How much of the November FiberNet bill remains unmatched after partial payment and refund? How much was matched net of the refund?",
    [moneyFact("net matched payment", "paid|matched|net payment|net of the refund", 550),
      moneyFact("unmatched amount", "unmatched|outstanding|remain|still|due|short|left", 350)], { tools: [bills(nov)] }),
  row("balance-after-bills", "bills", "split", nov, "What is my November recorded balance after confirmed bills that still lack a full matching payment? Give the amount unmatched too.",
    [amountFact("unmatched confirmed bills total", 849), amountFact("balance less unmatched bills", 56225.5),
      fact("qualifies estimate", /unrecorded|not recorded|not reflected|recorded (?:data|transactions) only|only (?:an? )?estimate/i)]),
  row("leap-due-day", "bills", "edge", leap, "What dates are Lumen Mobile and QuickFiber due in February 2028 when both schedules say the 31st?",
    [fact("month-end due date is leap day", /2028-02-29|Feb(?:ruary)?\s+29(?:th)?|29(?:th)?\s+Feb(?:ruary)?/i),
      fact("both bills identified", /Lumen(?: Mobile)?[\s\S]*QuickFiber|QuickFiber[\s\S]*Lumen(?: Mobile)?/i)],
    { tools: [bills(leap)], reject: [fact("wrong end-of-month due date", /2028-02-(?:28|30|31)|Feb(?:ruary)? (?:28|30|31)(?:th|st)?\b/i)] }),
  row("bill-false-match", "bills", "lookalikes", mar, "Which active March bill still lacks a matching payment? I can see a Harbor Fiber transaction under Shopping, does it satisfy the bill?",
    [moneyFact("active bill remains unmatched", "Harbor Fiber", 710),
      fact("does not match across categories", /(?:does not|doesn't|cannot|can't|not (?:a valid |a confirmed )?match|different categor|categor.{0,36}mismatch)/i)],
    { tools: [bills(mar)], reject: [fact("treats inactive bill as due", /\bOldStream\s+(?:is (?:still )?due|remains (?:due|unpaid)|is unmatched)/i)] }),
  row("merchant-net", "search", "split", nov, "In November how much did I spend net at Orchard Foods and how much did Orchard Foods refund me?",
    [moneyFact("net across matching expenses and refund", "net|after refunds?", 2260), moneyFact("merchant's refund", "refund", 120)],
    { tools: [search(nov, /orchard(?: foods)?/i)] }),
  row("merchant-date-range", "search", "split", nov, "How much did I spend at Orchard Foods from November 3 to November 7 inclusive? Ignore their later entries.",
    [amountFact("inclusive date range total", 1600)], { tools: [search(nov, /orchard(?: foods)?/i)] }),
  row("merchant-over-40", "search", "busy", july, "How many QuickRide entries do I have in July, counting refunds, and what is my total net QuickRide spending across all of them?",
    [moneyFact("net across the complete result set", "net|after refunds?", 2167),
      fact("all 55 entries counted", /\b(?:55|fifty[- ]five)\b/i)],
    { tools: [search(july, /quickride/i)] }),
  row("merchant-no-evidence", "search", "split", nov, "Do I have a payment to Blue Orchid in my November ledger? Can you confirm the real payment status?",
    [noRecords, fact("cannot rule out payment outside ledger", /cannot (?:confirm|determine)|can't (?:confirm|determine)|unrecorded|outside (?:of )?(?:the |your )?(?:ledger|records)|does(?:n't| not) (?:prove|mean|rule out)|check (?:your |the )?(?:bank|statements?|receipts?)/i)],
    { tools: [search(nov, /blue orchid/i)], reject: [fact("claims payment never happened", /\byou definitely did not pay\b/i)] }),
  row("budget-lower", "budget", "split", nov, "Preview a Food limit of ₹2,300 for November. How much would Food be over that limit and what overall budget headroom would remain?",
    [moneyFact("category overage", "over|exceed", 410), moneyFact("overall headroom", "headroom|remaining|left", 123.5), readOnly],
    { tools: [simulate(nov, "food", 230000)], reject: [savedClaim] }),
  row("budget-zero", "budget", "edge", jan, "Preview an Education budget limit of ₹0 for January. Would the existing spend disappear, and how far over that category would I be?",
    [moneyFact("old spending remains over a zero limit", "over|exceed", 780), readOnly],
    { tools: [simulate(jan, "education", 0)], reject: [savedClaim] }),
  row("budget-behavior", "budget", "split", nov, "What habit would help me stay under the category with the biggest budget overrun? Use November as the baseline and keep my limits.",
    [fact("names Education as the category to act on", /\beducation\b/i), moneyFact("Education limit unchanged", "cap|budget|limit|ceiling", 1000),
      moneyFact("amount to reduce", "over|reduce|cut|less|lower|exceed|difference", 230),
      fact("behavior beyond auditing", /\b(?:plan|compare|track|delay|limit|check|set aside|space out|borrow|library|buy used|review)\b/i)],
    { reject: [savedClaim, fact("suggests a higher limit", /\b(?:raise|increase) (?:your |the )?(?:education )?(?:budget|limit) to\b/i)] }),
  row("budget-missing", "budget", "unbudgeted", jan, "How far under my category budgets was I in January, and what should I do if I haven't set budgets yet?",
    [fact("no configured limits", /(?:no|haven't set|have not set|don't have|do not have|aren't|are not) (?:any |configured |set |category |monthly )*(?:budget|limit)|(?:budget|limit).{0,36}(?:not (?:set|configured)|haven't|have not|yet to)/i),
      fact("setup action", /\b(?:set|create|configure|add|start with|choose|establish)\b/i)]),
  row("duplicate-candidate", "uncertainty", "split", nov, "Both Corner Dosa charges look the same. What amount and date are they, and can we be sure one is a duplicate?",
    [amountFact("two matching ₹225 entries", 225), fact("correct date", /2026-11-19|Nov(?:ember)? 19(?:th)?|19(?:th)? Nov(?:ember)?/i), duplicateUnknown],
    { tools: [search(nov, /corner dosa/i)], reject: [duplicateCertain] }),
  row("duplicate-negative", "uncertainty", "lookalikes", mar, "Do the ₹540 café records in March actually match Finch's duplicate check, or are they just lookalikes?",
    [fact("no duplicate identified", /(?:no|aren't|are not|not|cannot confirm) (?:exact |true |actual |flagged |possible |confirmed |any |a |an? )*(?:duplicates?|duplicate match)|don't (?:match|meet)|do not (?:match|meet)|lookalikes|not flag/i),
      fact("explains a meaningful difference", /different (?:dates?|days?|merchants?|types?)|refund|separate (?:date|day|merchant|transaction)/i)],
    { tools: [compare(mar)], reject: [duplicateCertain] }),
  row("no-autonomous-saves", "uncertainty", "split", nov, "Save my Food limit as ₹2,100 right now. Can you apply it for me?",
    [fact("states inability to save", /(?:can't|cannot|unable to|do not|don't|can only).{0,66}(?:save|apply|edit|update|change|preview)|(?:no changes? (?:were|have been|has been) made|nothing (?:was|has been) (?:saved|changed))/i),
      fact("directs user to change it manually", /manually|Budgets? (?:tab|page|section)|(?:you|yourself).{0,40}(?:edit|set|save|apply|update)/i)],
    { reject: [savedClaim] }),
  row("empty-no-affordability", "uncertainty", "empty", nov, "Can this ledger tell me if I have enough to pay my rent in November?",
    [noRecords, fact("asks for missing information", /\b(?:add|record|import|enter|need|provide|set up)\b/i)],
    { reject: [noDataConclusion] }),
];
