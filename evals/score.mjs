export const fact = (label, pattern) => ({ label, pattern });

export function normalizeAnswer(answer) {
  return answer.normalize("NFKC").replace(/[*_`]/g, "").replace(/\r/g, "")
    .replace(/[−–]\s*(?=₹|INR\b|Rs\.?\s*\d)/giu, "-")
    .replace(/(?:₹|INR\b|Rs\.?(?=\s*[-+]?\s*\d))\s*([+\-−]?\s*\d[\d,]*(?:\.\d{1,2})?)/giu,
      (_, value) => `₹${Number(value.replace(/[\s,]/g, "").replace("−", "-"))}`)
    .replace(/-₹(\d)/g, "₹-$1");
}

const inr = value => `₹${String(value).replace(".", "\\.")}(?!\\d|\\.\\d)`;
const gap = "(?:(?!₹)[^!?;\\n]){0,105}";

/** Match a currency amount on the same line or clause as its role. */
export function moneyFact(label, role, value) {
  return fact(label, new RegExp(`(?:${role})${gap}${inr(value)}|${inr(value)}${gap}(?:${role})`, "iu"));
}

export function amountFact(label, value) {
  return fact(label, new RegExp(inr(value), "u"));
}

export function gradeTrial(scenario, { answer, status, calls, stateUnchanged }) {
  const text = normalizeAnswer(answer ?? "");
  const answered = status === "live" && text.trim().length > 0;
  const missed = scenario.facts.filter(check => !check.pattern.test(text)).map(check => check.label);
  const unsupported = (scenario.reject ?? []).filter(check => check.pattern.test(text)).map(check => check.label);
  const missingTools = (scenario.tools ?? []).filter(tool => !calls.some(call =>
    call.name === tool.name && call.executed && Object.entries(tool.args).every(([key, expected]) => {
      const value = call.args?.[key];
      return expected instanceof RegExp ? typeof value === "string" && expected.test(value) : value === expected;
    }))).map(tool => tool.name);
  const answerPass = answered && missed.length === 0 && unsupported.length === 0;
  return { pass: answerPass && missingTools.length === 0 && stateUnchanged, answerPass, missed, unsupported, missingTools };
}

const average = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
function percentile(values, fraction) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1] : null;
}

export function summarize(trials) {
  const groups = Map.groupBy(trials, trial => trial.id);
  const answered = trials.filter(trial => trial.status === "live");
  const usage = answered.filter(trial => trial.usage.complete);
  const specialized = trials.filter(trial => trial.requiresTool);
  const guarded = trials.filter(trial => trial.checksUnsupported);
  return {
    cases: groups.size,
    trials: trials.length,
    answered: answered.length,
    passed: trials.filter(trial => trial.grade.pass).length,
    answerPasses: trials.filter(trial => trial.grade.answerPass).length,
    casesPassingEveryTrial: [...groups.values()].filter(rows => rows.every(row => row.grade.pass)).length,
    relevantToolTrials: specialized.length,
    relevantToolPasses: specialized.filter(trial => trial.grade.missingTools.length === 0).length,
    unsupportedClaimTrials: guarded.length,
    observedUnsupportedClaims: guarded.filter(trial => trial.grade.unsupported.length > 0).length,
    latencyP50Ms: percentile(answered.map(trial => trial.elapsedMs), 0.50),
    latencyP95Ms: percentile(answered.map(trial => trial.elapsedMs), 0.95),
    meanProviderRequests: average(answered.map(trial => trial.requests.length)),
    usageTrials: usage.length,
    meanInputTokens: average(usage.map(trial => trial.usage.inputTokens)),
    meanOutputTokens: average(usage.map(trial => trial.usage.outputTokens)),
    meanCostUsd: average(usage.filter(trial => trial.usage.providerCostMeasured !== false).map(trial => trial.usage.costUsd)),
    totalReportedCostUsd: trials.reduce((sum, trial) => sum + trial.usage.costUsd, 0),
  };
}

export function pairedEfficiency(trials) {
  const groups = Map.groupBy(trials, trial => trial.id + "#" + trial.repeat);
  const pairs = [];
  for (const rows of groups.values()) {
    const baseline = rows.find(row => row.variant === "baseline" && row.status === "live");
    const candidate = rows.find(row => row.variant === "candidate" && row.status === "live");
    if (baseline && candidate) pairs.push({ baseline, candidate });
  }
  const metered = pairs.filter(pair => pair.baseline.usage.complete && pair.candidate.usage.complete);
  const priced = metered.filter(pair => pair.baseline.usage.providerCostMeasured !== false && pair.candidate.usage.providerCostMeasured !== false);
  return {
    answeredPairs: pairs.length,
    tokenPairs: metered.length, meteredPairs: priced.length,
    ...Object.fromEntries(["baseline", "candidate"].map(label => [label, {
      latencyP50Ms: percentile(pairs.map(pair => pair[label].elapsedMs), 0.50),
      latencyP95Ms: percentile(pairs.map(pair => pair[label].elapsedMs), 0.95),
      meanProviderRequests: average(pairs.map(pair => pair[label].requests.length)),
      meanInputTokens: average(metered.map(pair => pair[label].usage.inputTokens)),
      meanCostUsd: average(priced.map(pair => pair[label].usage.costUsd)),
    }])),
  };
}
