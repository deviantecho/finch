import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./finance" || specifier === "./bank-alert") return next(specifier + ".ts", context);
  return next(specifier, context);
} });

const { parseBankAlert, toGmailAlert, stageGmailAlerts, selectedGmailTransactions } = await import("./bank-alert.ts");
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
    amount: 12345678, date: "2026-12-05", description: "Campus Books", direction: "debit", reference: "621002364570",
  });
  assert.equal(parseBankAlert("INR 725.50 was spent on your credit card on 03 December, 2026 at Metro Cafe.").description, "Metro Cafe");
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

test("without the user label Finch does not list messages or fetch any bodies", async () => {
  const paths = [];
  await assert.rejects(scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async url => {
    paths.push(url.pathname);
    return Response.json({ labels: [{ id: "other", name: "Other", type: "user" }] });
  }), /Create a Gmail label named Finch/);
  assert.deepEqual(paths, ["/gmail/v1/users/me/labels"]);
});

test("Gmail scanning uses the label and IST month boundary and reads email safely", async () => {
  const paths = [];
  const encode = text => Buffer.from(text, "utf8").toString("base64url");
  const headers = [{ name: "From", value: "HDFC Alerts <" + sender + ">" }, { name: "Subject", value: "InstaAlert" }];
  const data = {
    first: { labelIds: ["Label_14"], payload: { headers, mimeType: "multipart/alternative", parts: [
      { mimeType: "text/html", body: { data: encode("<p>₹900 debited on 05-Dec-26.</p>") } },
      { mimeType: "text/plain", body: { data: encode(sample) } },
    ] } },
    html: { labelIds: ["Label_14"], payload: { headers, mimeType: "text/html", body: { data: encode(
      "<style>INR 90 debited on 05-Dec-26.</style><p>&#8377;63.25 was credited on 05-Dec-26.</p><img src='https://example.invalid/tracker'>",
    ) } } },
    moved: { labelIds: ["Other"], payload: { headers, mimeType: "text/plain", body: { data: encode(sample) } } },
    attachment: { labelIds: ["Label_14"], payload: { headers, mimeType: "multipart/mixed", parts: [
      { mimeType: "text/plain", filename: "notice.txt", body: { data: encode(sample) } },
    ] } },
  };
  const result = await scanGmailAlerts("synthetic-token", "2026-12", new AbortController().signal, async (url, options) => {
    assert.equal(url.origin, "https://gmail.googleapis.com");
    assert.equal(options.headers.Authorization, "Bearer synthetic-token");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    paths.push(url.pathname);
    if (url.pathname.endsWith("/labels")) return Response.json({ labels: [{ id: "Label_14", name: "Finch", type: "user" }] });
    if (url.pathname.endsWith("/messages")) {
      assert.equal(url.searchParams.get("labelIds"), "Label_14");
      assert.equal(url.searchParams.get("q"), "after:1796063399 before:1798741800");
      assert.equal(url.searchParams.get("includeSpamTrash"), "false");
      return Response.json({ messages: Object.keys(data).map(id => ({ id })), nextPageToken: "more" });
    }
    const id = url.pathname.split("/").at(-1);
    return Response.json({ id, ...data[id] });
  });
  assert.equal(paths.length, 6);
  assert.equal(result.scanned, 4);
  assert.equal(result.skipped, 2);
  assert.equal(result.limited, true);
  assert.deepEqual(result.alerts.map(alert => [alert.amount, alert.direction]), [[12345678, "debit"], [6325, "credit"]]);
  assert.ok(result.alerts.every(alert => alert.sender === sender && !("reference" in alert)));
});
