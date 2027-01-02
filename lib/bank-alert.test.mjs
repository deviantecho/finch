import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./finance" || specifier === "./bank-alert") return next(specifier + ".ts", context);
  return next(specifier, context);
} });

const { gmailImportCategory, parseBankAlert, toGmailAlert, stageGmailAlerts, selectedGmailTransactions } = await import("./bank-alert.ts");
const { scanGmailAlerts } = await import("./gmail.ts");
const sender = "hdfc-alerts@example.test";
const sample = [
  "Rs. 1,23,456.78 has been debited from your HDFC Bank account XX0789 on 05-Dec-26.",
  "Merchant: Campus Books",
  "Your UPI transaction reference number is 621002364570.",
  "Available balance: Rs. 1,30,000.00.",
  "Never share your OTP with anyone.",
].join("\n");

test("HDFC-style alerts preserve paise without confusing available balance for the movement", () => {
  assert.deepEqual(parseBankAlert(sample, "HDFC Bank InstaAlert"), {
    amount: 12345678, date: "2026-12-05", description: "Campus Books", direction: "debit", reference: "621002364570", suggestedCategory: "education",
  });
  assert.deepEqual(parseBankAlert("INR 725.50 was spent on your credit card on 03 December, 2026 at Metro Cafe."), {
    amount: 72550, date: "2026-12-03", description: "Metro Cafe", direction: "debit", suggestedCategory: "food",
  });
});

test("independent bank templates can use a labeled amount or a credit phrase", () => {
  const otherBank = "Transaction type: Credit\nTransaction amount: INR 589.95\nDate: 03/12/2026\nStatus: Completed";
  assert.deepEqual(parseBankAlert(otherBank), {
    amount: 58995, date: "2026-12-03", description: "Bank credit", direction: "credit",
  });
  assert.deepEqual(parseBankAlert("Your a/c is credited with ₹35.05 on 2026-12-05."), {
    amount: 3505, date: "2026-12-05", description: "Bank credit", direction: "credit",
  });
});

test("an alert must identify the workspace currency with valid precision and an unambiguous date", () => {
  assert.equal(parseBankAlert(sample, "", "USD"), null);
  assert.equal(parseBankAlert("USD 34.58 debited on 2026-12-03.", "", "USD").amount, 3458);
  assert.equal(parseBankAlert("US$34.58 debited on 12/13/2026.", "", "USD").date, "2026-12-13");
  assert.equal(parseBankAlert("USD 34.58 debited on 03/12/2026.", "", "USD"), null);
  assert.equal(parseBankAlert("jpy 1250 was debited on 2026-12-03.", "", "JPY").amount, 1250);
  assert.equal(parseBankAlert("JPY 1,250.25 was debited on 2026-12-03.", "", "JPY"), null);
  assert.equal(parseBankAlert("Your account was debited by KWD 2.375 on 2026-12-03.", "", "KWD").amount, 2375);
  assert.equal(parseBankAlert("€45 was credited on 2026-12-03.", "", "USD"), null);
  assert.equal(parseBankAlert("$45 was credited on 2026-12-03.", "", "USD"), null);
});

test("month-name dates parse in either order, with ordinals, without polluting the merchant", () => {
  assert.deepEqual(parseBankAlert("US$34.58 was debited on December 3, 2026.", "", "USD"), {
    amount: 3458, date: "2026-12-03", description: "Bank payment", direction: "debit",
  });
  assert.equal(parseBankAlert("US$34.58 was debited on Dec. 3rd, 2026.", "", "USD").date, "2026-12-03");
  assert.equal(parseBankAlert("INR 350 was debited on 3rd December 2026.").date, "2026-12-03");
  assert.equal(parseBankAlert("INR 350 was debited on 03 Dec. 2026.").date, "2026-12-03");
  assert.deepEqual(parseBankAlert("INR 725.50 was spent at Metro Cafe on December 3, 2026."), {
    amount: 72550, date: "2026-12-03", description: "Metro Cafe", direction: "debit", suggestedCategory: "food",
  });
  // The same day restated in another format is one date; a different day is not.
  assert.equal(parseBankAlert("INR 350 was debited on December 3, 2026 and posted on 03/12/2026.").date, "2026-12-03");
  assert.equal(parseBankAlert("INR 350 was debited on December 3, 2026 and posted on 04/12/2026."), null);
  assert.equal(parseBankAlert("US$34.58 was debited on February 30, 2026.", "", "USD"), null);
});

test("the parser skips OTPs, pending entries, invalid dates and messages describing two payments", () => {
  const debit = "INR 350.00 was debited on 03/12/2026.";
  for (const [body, subject] of [
    [debit, "OTP: banking verification"],
    [debit + " Transaction status:FAILED."],
    [debit + " Payment is pending."],
    ["Your bill of INR 350 will be debited on 03/12/2026."],
    ["INR 350 debited on 31/11/2026."],
    ["INR 350 debited."],
    [debit + " INR 701 was credited on 03/12/2026."],
    ["Balance on 03/12/2026: INR 350."],
    [debit, "Fwd: Bank alert"],
  ]) assert.equal(parseBankAlert(body, subject), null, body + " " + (subject ?? ""));
});

test("repeated notices reconcile by reference and same-value payments remain distinct", async () => {
  const parsed = parseBankAlert(sample);
  const first = await toGmailAlert(parsed, sender, "message-a");
  const repeated = await toGmailAlert(parsed, sender, "message-b");
  const otherPayment = await toGmailAlert({ ...parsed, reference: "621002364575" }, sender, "message-c");
  const firstScan = stageGmailAlerts([first, repeated, otherPayment], []);
  assert.equal(firstScan.length, 2);
  const saved = selectedGmailTransactions(firstScan, "2026-12-05T14:00:00Z");
  assert.equal(saved.length, 2);
  assert.ok(saved.every(row => row.id.startsWith("gmail-") && !("sender" in row) && !("reference" in row)));
  assert.deepEqual(stageGmailAlerts([first, repeated, otherPayment], saved), []);
  const withPriorRecord = stageGmailAlerts([first], [{ ...saved[0], id: "manual" }]);
  assert.equal(withPriorRecord[0].possibleDuplicate, true);
  assert.equal(withPriorRecord[0].selected, false);
});

test("credits need classification before being added and transfer selection preserves direction semantics", async () => {
  const parsed = parseBankAlert("₹40 was credited on Dec 5.");
  assert.equal(parsed, null);
  const alert = await toGmailAlert(parseBankAlert("₹40 was credited on 05-Dec-26."), sender, "credit-single");
  const [row] = stageGmailAlerts([alert], []);
  assert.equal(row.type, "");
  assert.equal(row.selected, false);
  assert.throws(() => selectedGmailTransactions([{ ...row, selected: true, type: "expense" }], "2026-12-05T14:00:00Z"), /Choose a transaction type/);
  assert.equal(selectedGmailTransactions([{ ...row, selected: true, type: "transfer" }], "2026-12-05T14:00:00Z")[0].type, "transfer");
});

test("Gmail suggests categories from merchant names, payment notes and UPI payees without saving raw fields", async () => {
  const timestamp = "2026-12-05T14:00:00Z";
  const examples = [
    ["Merchant Name: DMart Grocery", "food"],
    ["Payee: UBER", "transport"],
    ["Merchant: Amazon Prime Video", "subscriptions"],
    ["Merchant: Apollo Pharmacy", "health"],
    ["Purpose: Rent for apartment 323A", "housing"],
    ["Payee VPA: zomatoltd@syntheticbank", "food"],
    ["Credited to VPA swiggyupi@syntheticbank", "food"],
    ["Merchant: Amazon Pay", "other"],
    ["Merchant: Home Cinema\nRemarks: School fees", "other"],
    ["Payee VPA: person.2395@syntheticbank", "other"],
    ["Thank you for banking with us. Try our shopping discounts.", "other"],
  ];
  for (const [details, expected] of examples) {
    const parsed = parseBankAlert("Rs. 725.50 was debited on 05-Dec-26.\n" + details);
    assert.ok(parsed, details);
    const alert = await toGmailAlert(parsed, sender, details);
    const [row] = stageGmailAlerts([alert], []);
    const [entry] = selectedGmailTransactions([row], timestamp);
    assert.equal(entry.category, expected, details);
    assert.doesNotMatch(JSON.stringify(entry), /@syntheticbank|323A|school fees/i);
  }
});

test("consistent past categories inform matching merchants by type and the user's choice wins", async () => {
  const timestamp = "2026-12-05T14:00:00Z";
  const parsed = parseBankAlert("INR 850 debited on 05-Dec-26.\nMerchant: SWIGGY");
  const alert = await toGmailAlert(parsed, sender, "categorized-debit");
  const prior = { id: "older-spend", type: "expense", category: "shopping", description: " Swiggy. ", amount: 1000, date: "2026-11-02", createdAt: "2026-11-02T14:00:00Z" };
  const payout = { ...prior, id: "older-income", type: "income", category: "freelance" };
  const [row] = stageGmailAlerts([alert], [prior, payout, { ...prior, id: "legacy-other", category: "other" }]);
  assert.equal(gmailImportCategory(row), "shopping");
  assert.equal(selectedGmailTransactions([{ ...row, category: "food" }], timestamp)[0].category, "food");
  assert.equal(selectedGmailTransactions([{ ...row, type: "transfer", category: "food" }], timestamp)[0].category, "other");
  assert.throws(() => selectedGmailTransactions([{ ...row, category: "made-up" }], timestamp), /valid category/);

  const [conflict] = stageGmailAlerts([alert], [prior, { ...prior, id: "other-spend", category: "food" }]);
  assert.equal(gmailImportCategory(conflict), "other");

  const credit = await toGmailAlert(parseBankAlert("INR 850 credited on 05-Dec-26.\nMerchant: Swiggy"), sender, "categorized-credit");
  const [creditRow] = stageGmailAlerts([credit], [payout, prior]);
  assert.equal(creditRow.selected, false);
  assert.equal(gmailImportCategory({ ...creditRow, type: "refund" }), "shopping");
  assert.equal(gmailImportCategory({ ...creditRow, type: "income" }), "freelance");

  const generic = await toGmailAlert(parseBankAlert("INR 850 debited on 05-Dec-26.\nPayee VPA: person@syntheticbank"), sender, "generic-merchant");
  const [genericRow] = stageGmailAlerts([generic], [{ ...prior, description: "Bank payment" }]);
  assert.equal(gmailImportCategory(genericRow), "other");
});

test("Gmail skips alerts in other currencies while returning a matching HTML alert", async () => {
  const date = "2026-12-03";
  const encode = html => Buffer.from(html, "utf8").toString("base64url");
  const result = await scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async url => {
    if (url.pathname.endsWith("/messages")) return Response.json({ messages: [{ id: "eu" }, { id: "in" }] });
    const id = url.pathname.split("/").at(-1);
    const html = id === "eu" ? `<p>&euro;63.25 was credited on ${date}.</p>` : `<p>₹63.25 was credited on ${date}.</p>`;
    return Response.json({ id, payload: { headers: [{ name: "From", value: sender }], mimeType: "text/html", body: { data: encode(html) } } });
  }, "EUR");
  assert.equal(result.scanned, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.alerts[0].amount, 6325);
});

test("an empty Gmail search does not fetch any message bodies", async () => {
  const paths = [];
  const result = await scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async url => {
    paths.push(url.pathname);
    return Response.json({});
  });
  assert.deepEqual(paths, ["/gmail/v1/users/me/messages"]);
  assert.deepEqual(result, { alerts: [], scanned: 0, skipped: 0, limited: false });
});

test("Gmail finds transaction alerts without user labels and checks search matches safely", async () => {
  const paths = [];
  const encode = text => Buffer.from(text, "utf8").toString("base64url");
  const headers = [{ name: "From", value: "HDFC Alerts <" + sender + ">" }, { name: "Subject", value: "InstaAlert" }];
  const data = {
    first: { labelIds: ["INBOX"], payload: { headers, mimeType: "multipart/alternative", parts: [
      { mimeType: "text/html", body: { data: encode("<p>₹900 debited on 05-Dec-26.</p>") } },
      { mimeType: "text/plain", body: { data: encode(sample) } },
    ] } },
    archived: { payload: { headers, mimeType: "text/html", body: { data: encode(
      "<style>INR 90 debited on 05-Dec-26.</style><p>&#8377;63.25 was credited on 05-Dec-26.</p><img src='https://example.invalid/tracker'>",
    ) } } },
    card: { labelIds: ["INBOX"], payload: { headers, mimeType: "text/plain", body: { data: encode("Rs. 125.45 spent on your credit card at Metro Cafe on 05-Dec-26.") } } },
    sent: { labelIds: ["SENT"], payload: { headers, mimeType: "text/plain", body: { data: encode(sample) } } },
    trashed: { labelIds: ["TRASH"], payload: { headers, mimeType: "text/plain", body: { data: encode(sample) } } },
    unrelated: { labelIds: ["INBOX"], payload: { headers, mimeType: "text/plain", body: { data: encode("Save INR 35 on your next order. Offer expires on 05-Dec-26.") } } },
    older: { labelIds: ["INBOX"], payload: { headers, mimeType: "text/plain", body: { data: encode("INR 35 debited on 30-Nov-26.") } } },
    attachment: { labelIds: ["INBOX"], payload: { headers, mimeType: "multipart/mixed", parts: [
      { mimeType: "text/plain", filename: "notice.txt", body: { data: encode(sample) } },
    ] } },
  };
  const result = await scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async (url, options) => {
    assert.equal(url.origin, "https://gmail.googleapis.com");
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.headers.Authorization, "Bearer synthetic-token");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    paths.push(url.pathname);
    if (url.pathname.endsWith("/messages")) {
      assert.equal(url.searchParams.has("labelIds"), false);
      assert.equal(url.searchParams.get("q"), 'after:1796063399 before:1798741800 -in:sent -in:drafts {debited credited spent "transaction type" "entry type" "direction debit" "direction credit"}');
      assert.equal(url.searchParams.get("maxResults"), "100");
      assert.equal(url.searchParams.get("includeSpamTrash"), "false");
      return Response.json({ messages: Object.keys(data).map(id => ({ id })), nextPageToken: "more" });
    }
    const id = url.pathname.split("/").at(-1);
    assert.ok(Object.hasOwn(data, id), "fetch only search matches");
    return Response.json({ id, ...data[id] });
  });
  assert.equal(paths.length, 9);
  assert.equal(result.scanned, 8);
  assert.equal(result.skipped, 5);
  assert.equal(result.limited, true);
  assert.deepEqual(result.alerts.map(alert => [alert.amount, alert.direction]), [[12345678, "debit"], [6325, "credit"], [12545, "debit"]]);
  assert.ok(result.alerts.every(alert => alert.sender === sender && !("reference" in alert)));
});

test("Gmail scan failures surface reconnect, rate-limit and retry guidance", async () => {
  const signal = () => new AbortController().signal;
  for (const [status, message] of [
    [401, /Reconnect the Google account/],
    [403, /Reconnect the Google account/],
    [429, /Gmail limited this scan/],
    [500, /Gmail could not complete the scan/],
  ]) {
    await assert.rejects(
      scanGmailAlerts("synthetic-token", "2026-12", signal(), async () => Response.json({}, { status })),
      message,
      "status " + status,
    );
  }
  let fetched = false;
  await assert.rejects(
    scanGmailAlerts("synthetic-token", "2026-13", signal(), async () => { fetched = true; return Response.json({}); }),
    /Choose a valid month/,
  );
  assert.equal(fetched, false);
});

test("Gmail scan deduplicates ids and skips vanished or unidentifiable messages", async () => {
  const encode = text => Buffer.from(text, "utf8").toString("base64url");
  const fetched = [];
  const payload = from => ({
    headers: [{ name: "From", value: from }],
    mimeType: "text/plain",
    body: { data: encode(sample) },
  });
  const result = await scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async url => {
    if (url.pathname.endsWith("/messages")) {
      return Response.json({ messages: [{ id: "good" }, { id: "good" }, { id: "bad id!" }, { id: "gone" }, { id: "nosender" }] });
    }
    const id = url.pathname.split("/").at(-1);
    fetched.push(id);
    if (id === "gone") return Response.json({}, { status: 404 });
    if (id === "nosender") return Response.json({ id, payload: payload("not an address") });
    return Response.json({ id, payload: payload(sender) });
  });
  assert.deepEqual(fetched.sort(), ["gone", "good", "nosender"]);
  assert.equal(result.scanned, 3);
  assert.equal(result.skipped, 2);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].sender, sender);
});
