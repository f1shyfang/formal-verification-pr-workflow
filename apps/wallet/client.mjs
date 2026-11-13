import { workflowProgress } from "./progress.mjs";
import { money, purchaseInputs } from "./money.mjs";
const $ = (id) => document.getElementById(id);
const live = new URLSearchParams(location.search).has("live");
let seenRun, seenLatest, evidenceSignature;
let inspectedStep = null,
  inspectorSignature,
  latestRun = null,
  liveRevisions = [];
let actionToken,
  activeRun = "none",
  submitting = false;
let revisions = [],
  selected,
  calculate,
  previewed = false,
  selection = 0;
function show(name) {
  if (!selected && name !== "application") return;
  for (const n of ["application", "review", "decision"])
    $(n).hidden = n !== name;
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.tab === name)),
    );
}
function preview() {
  if (!calculate) return;
  try {
    const [b, a] = purchaseInputs($("starting").value, $("amount").value);
    const actual = calculate(b, a);
    previewed = true;
    $("inputError").hidden = true;
    $("receipt").hidden = false;
    $("balance").textContent = money(actual);
    for (const [id, value] of Object.entries({
      receiptStart: b,
      receiptAmount: a,
      receiptActual: actual,
      receiptExpected: b - a,
    }))
      $(id).textContent = money(value);
    $("receiptStatus").textContent =
      actual === b - a
        ? "Matches the purchase rule for this input"
        : "Does not match the purchase rule";
    $("receiptStatus").className =
      "badge " + (actual === b - a ? "good" : "bad");
  } catch (e) {
    $("inputError").hidden = false;
    $("inputError").textContent = e.message;
    $("receipt").hidden = true;
    $("balance").textContent = "—";
  }
}
function render() {
  const r = selected,
    b = r.bundle,
    v = b?.verification;
  const verified = v?.status === "verified",
    confirmed = v?.status === "violated" && v.replay.status === "confirmed";
  const label = verified
    ? "Verified within scope"
    : confirmed
      ? "Violation confirmed"
      : v
        ? `${v.status} · replay ${v.replay.status}`
        : "Verification not yet captured";
  const tone = verified ? "good" : confirmed ? "bad" : "neutral";
  $("revision").textContent =
    `Reviewing ${r.sha.slice(0, 10)} · ${r.phase === "bug" ? "original change" : r.phase === "fix" ? "fixed revision" : "working source (unverified)"}`;
  for (const id of ["reviewStatus", "findingStatus"]) {
    $(id).textContent = label;
    $(id).className = `badge ${tone}`;
  }
  $("original").disabled = !revisions.some((r) => r.phase === "bug");
  $("fixed").disabled = !revisions.some((r) => r.phase === "fix");
  $("original").setAttribute("aria-pressed", String(r.phase === "bug"));
  $("fixed").setAttribute("aria-pressed", String(r.phase === "fix"));
  $("prLink").hidden = !r.pr_url;
  if (r.pr_url) $("prLink").href = r.pr_url;
  $("appHeading").textContent =
    r.phase === "fix"
      ? "Try the same purchase after the fix."
      : "See the calculation as the customer sees it.";
  $("appCopy").textContent =
    "Preview a $3.00 purchase from a $10.00 wallet. The result below comes from this revision’s actual remaining function. Then inspect the independently recorded verification evidence.";
  const previous =
    r.phase === "fix" ? revisions.find((item) => item.phase === "bug") : null;
  $("codeContext").textContent = previous
    ? `Previous reviewed ${previous.sha.slice(0, 10)} → fixed ${r.sha.slice(0, 10)}. Merge-base verification is recorded separately below.`
    : b
      ? `Merge base ${b.snapshot.identity.merge_base_sha.slice(0, 10)} → reviewed ${r.sha.slice(0, 10)}`
      : "Working source; no saved verification yet.";
  $("removed").textContent =
    "- " +
    (previous?.source.trim() ??
      b?.snapshot.baseline_sources
        ?.find((s) => s.path === "demo/remaining.ts")
        ?.content.trim() ??
      "Baseline not recorded");
  $("added").textContent = "+ " + r.source.trim();
  $("findingHeading").textContent = verified
    ? "The approved balance rule holds."
    : confirmed
      ? "The source violates the approved balance rule."
      : "Read the recorded outcome before deciding.";
  $("findingCopy").textContent = verified
    ? "The solver found no violating input within the approved assumptions. This establishes the scoped property, not whole-application safety."
    : confirmed
      ? "The solver found a failing input, and sandboxed execution of the reviewed source confirmed the counterexample."
      : "A local preview is not a proof. No confirmed conclusion is inferred from missing or incomplete evidence.";
  $("replayInput").hidden = !v?.counterexample;
  $("evidenceColumn").textContent = r.sha.slice(0, 10);
  const rows = [
    ["Solver result", v?.status ?? "Not captured"],
    ["Source replay", v?.replay.status ?? "Not captured"],
  ];
  if (v?.counterexample) {
    const c = v.counterexample;
    rows.push([
      "Solver-generated input",
      `balance = ${c.balance}n; amount = ${c.amount}n`,
    ]);
    rows.push([
      "Required by equality property",
      `${BigInt(c.balance) - BigInt(c.amount)}n (${money(BigInt(c.balance) - BigInt(c.amount))})`,
    ]);
    rows.push([
      "Recorded source output",
      v.replay.actual === undefined
        ? "Not recorded"
        : `${v.replay.actual}n (${money(BigInt(v.replay.actual))})`,
    ]);
  }
  rows.push(
    ["Merge-base verification", b?.baseline.status ?? "Not captured"],
    ["AI review", b?.ai_review.status ?? "Not captured"],
    ["GitHub summary", r.publication ?? "Not captured"],
    [
      "Captured at",
      r.observed_at ? new Date(r.observed_at).toLocaleString() : "Not captured",
    ],
    ["Contract hash", b?.contract_hash ?? "Not captured"],
  );
  $("evidence").replaceChildren();
  for (const [k, value] of rows) {
    const tr = document.createElement("tr");
    for (const text of [k, value]) {
      const td = document.createElement("td");
      td.textContent = text;
      td.style.overflowWrap = "anywhere";
      tr.append(td);
    }
    $("evidence").append(tr);
  }
  $("attribution").textContent =
    "Recorded attribution: " +
    (b?.regression ?? "unavailable") +
    ". Historical results stay attached to their original commits.";
  $("decisionHeading").textContent = confirmed
    ? "Request a fix with a reproducible example."
    : verified
      ? "Continue the human review."
      : "Inspect the incomplete evidence.";
  $("decisionCopy").textContent = verified
    ? "The scoped calculation passes. Review input validation, UI behavior, and persistence before making the final PR decision."
    : "The review note identifies the checked revision and actual solver outcome. The fix must receive its own review result.";
  $("reviewNote").textContent = confirmed
    ? `At ${r.sha}, remaining(${v.counterexample.balance}n, ${v.counterexample.amount}n) returns ${v.replay.actual}n; the approved equality requires ${BigInt(v.counterexample.balance) - BigInt(v.counterexample.amount)}n. Source replay is confirmed. Please remove the extra 1n deduction.`
    : `At ${r.sha}, the recorded solver outcome is ${v?.status ?? "not captured"}. ${verified ? "The approved subtraction rule holds within scope; the rest of the application still requires human review." : "Do not infer success from an incomplete check."}`;
  $("nextRevision").hidden =
    r.phase === "fix" || !revisions.some((r) => r.phase === "fix");
  $("history").replaceChildren();
  for (const rev of revisions) {
    const li = document.createElement("li");
    li.textContent = `${rev.sha.slice(0, 10)} · ${rev.phase} · ${rev.bundle?.verification.status ?? "Not captured"}`;
    $("history").append(li);
  }
  $("copyStatus").textContent = "";
  if (previewed) preview();
}
async function select(phase) {
  const epoch = ++selection;
  calculate = null;
  $("purchase").querySelector("button").disabled = true;
  try {
    const next = revisions.find((r) => r.phase === phase);
    const module = await import(next.module_path ?? `/revision/${phase}.mjs`);
    if (epoch !== selection) return;
    $("loadError").hidden = true;
    selected = next;
    calculate = module.remaining;
    render();
    $("purchase").querySelector("button").disabled = false;
  } catch {
    $("loadError").hidden = false;
    $("loadError").textContent =
      "Could not load the exact reviewed source. Reload the page to retry.";
  }
}
$("replayInput").onclick = () => {
  const c = selected.bundle.verification.counterexample;
  const decimal = (n) => {
    const value = BigInt(n);
    return `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
  };
  $("starting").value = decimal(c.balance);
  $("amount").value = decimal(c.amount);
  show("application");
  preview();
};
$("purchase").onsubmit = (e) => {
  e.preventDefault();
  preview();
};
$("original").onclick = () => select("bug");
$("fixed").onclick = () => select("fix");
document
  .querySelectorAll("[data-tab]")
  .forEach((b) => (b.onclick = () => show(b.dataset.tab)));
$("showFinding").onclick = () => show("review");
$("showDecision").onclick = () => show("decision");
$("nextRevision").onclick = async () => {
  await select("fix");
  show("application");
  preview();
};
$("copyNote").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("reviewNote").textContent);
    $("copyStatus").textContent = " Copied";
  } catch {
    $("copyStatus").textContent = " Select and copy the note above.";
  }
};
async function runAction(command) {
  if (submitting || !actionToken) return;
  submitting = true;
  for (const id of ["resetDemo", "pushFix", "resumeDemo"])
    $(id).disabled = true;
  $("actionError").hidden = true;
  try {
    const response = await fetch(`/api/live/${command}`, {
      method: "POST",
      headers: {
        "x-wallet-action-token": actionToken,
        "x-wallet-run": activeRun,
      },
    });
    const result = await response.json();
    if (!response.ok)
      throw Error(result.error ?? "Could not start the action.");
    $("liveStatus").textContent =
      command === "reset"
        ? "Creating a fresh buggy PR…"
        : command === "fix"
          ? "Pushing the correction…"
          : "Resuming verification…";
  } catch (e) {
    $("actionError").textContent = e.message;
    $("actionError").hidden = false;
  } finally {
    submitting = false;
  }
}
$("resetDemo").onclick = () => runAction("reset");
$("pushFix").onclick = () => runAction("fix");
$("resumeDemo").onclick = () => runAction("watch");
const stepTitles = [
  "Code change",
  "Approved contract",
  "Failing input",
  "The correction",
  "Fixed revision evidence",
  "GitHub publication",
];
function contractExpression(e) {
  if (!e) return "Not recorded";
  if (e.op === "var") return e.name;
  if (e.op === "int") return e.value + "n";
  if (e.op === "bool") return String(e.value);
  const op = {
    eq: "=",
    sub: "−",
    add: "+",
    ge: "≥",
    le: "≤",
    gt: ">",
    lt: "<",
    and: "and",
    or: "or",
    ne: "≠",
  }[e.op];
  return op && e.args?.length === 2
    ? "(" + e.args.map(contractExpression).join(" " + op + " ") + ")"
    : JSON.stringify(e);
}
function inspectStep(index, focus = false) {
  inspectedStep = index;
  document
    .querySelectorAll(".step-button")
    .forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === index)),
    );
  if (index === null) {
    $("stepInspector").hidden = true;
    inspectorSignature = null;
    return;
  }
  const list = liveRevisions,
    bug = list.find((r) => r.phase === "bug"),
    fix = list.find((r) => r.phase === "fix");
  const r = index < 3 ? bug : fix,
    b = r?.bundle,
    v = b?.verification;
  const signature = JSON.stringify([
    index,
    r,
    bug?.source,
    latestRun?.observed?.fix?.publication,
  ]);
  if (signature !== inspectorSignature) {
    inspectorSignature = signature;
    $("stepInspector").hidden = false;
    $("stepTitle").textContent = stepTitles[index];
    $("stepRevision").textContent = r
      ? `Inspecting ${r.phase === "bug" ? "original change" : "fixed revision"} · ${r.sha}`
      : "This revision is not available yet.";
    const content = $("stepContent");
    content.replaceChildren();
    const paragraph = (text) => {
      const p = document.createElement("p");
      p.textContent = text;
      content.append(p);
    };
    const rows = (values) => {
      const table = document.createElement("table");
      for (const [key, value] of values) {
        const tr = document.createElement("tr"),
          th = document.createElement("th"),
          td = document.createElement("td");
        th.scope = "row";
        th.textContent = key;
        td.textContent = value;
        tr.append(th, td);
        table.append(tr);
      }
      content.append(table);
    };
    const sources = (values) => {
      const group = document.createElement("div");
      group.className = "inspection-sources";
      for (const [label, code] of values) {
        const section = document.createElement("section"),
          h = document.createElement("h3"),
          pre = document.createElement("pre");
        h.textContent = label;
        pre.className = "code";
        pre.textContent = code ?? "Source not recorded yet.";
        section.append(h, pre);
        group.append(section);
      }
      content.append(group);
    };
    if (!r)
      paragraph(
        index < 3
          ? "Reset demo to create the buggy PR. This step will show its actual source and evidence."
          : "The fix has not been pushed. Once the bug is confirmed, use Push fix to create the next revision.",
      );
    else if (index === 0) {
      paragraph("The extra 1n subtracts one additional cent from the wallet.");
      sources([
        [
          "Recorded merge base",
          b?.snapshot.baseline_sources?.find(
            (s) => s.path === "demo/remaining.ts",
          )?.content,
        ],
        ["Buggy PR revision", r.source],
      ]);
    } else if (index === 1) {
      if (!b?.contract)
        paragraph(
          "The approved contract has not been captured for this revision yet. Waiting for the review evidence.",
        );
      else {
        rows([
          ["Function", b.contract.path + " / " + b.contract.function],
          ["Required result", contractExpression(b.contract.ensures)],
          ["Assumptions", contractExpression(b.contract.requires)],
          [
            "Parameter bounds",
            b.contract.parameters
              .map(
                (p) =>
                  `${p.name}: ${p.min ?? "—"} to ${p.max ?? "—"} (${p.sort})`,
              )
              .join("; "),
          ],
          ["Contract hash", b.contract_hash],
        ]);
        paragraph("The same approved rule must be used when checking the fix.");
      }
    } else if (index === 2) {
      if (!v?.counterexample)
        paragraph(
          "No solver-generated failing input is recorded yet. A running check is not a confirmed bug.",
        );
      else {
        const property = b.contract.ensures;
        const subtraction =
          property.op === "eq" &&
          property.args?.[0]?.op === "var" &&
          property.args[0].name === "result" &&
          property.args?.[1]?.op === "sub" &&
          property.args[1].args?.[0]?.name === "balance" &&
          property.args[1].args?.[1]?.name === "amount";
        rows([
          [
            "Solver-generated input",
            Object.entries(v.counterexample)
              .map(([key, value]) => `${key} = ${value}n`)
              .join(", "),
          ],
          ["Source replay", v.replay.status],
          [
            "Source output",
            v.replay.actual === undefined
              ? "Not recorded"
              : v.replay.actual + "n",
          ],
          [
            "Required by contract",
            subtraction
              ? `${BigInt(v.counterexample.balance) - BigInt(v.counterexample.amount)}n (derived from the recorded rule)`
              : contractExpression(property),
          ],
          ["Approved property", contractExpression(b.contract.ensures)],
        ]);
        paragraph(
          "The failing input comes from the solver. Source replay records what the reviewed function actually returned.",
        );
      }
    } else if (index === 3) {
      paragraph(
        "Compare the original reviewed source with the pushed correction. Opening this step does not push another commit.",
      );
      sources([
        ["Original change", bug?.source],
        ["Fixed revision", r.source],
      ]);
    } else if (index === 4) {
      if (!v)
        paragraph(
          "The fix is available, but its verification result has not been captured yet.",
        );
      else
        rows([
          ["Solver result", v.status],
          ["Source replay", v.replay.status],
          ["Merge-base result", b.baseline.status],
          ["Contract hash", b.contract_hash],
          [
            "Same contract as original",
            bug?.bundle?.contract_hash
              ? String(bug.bundle.contract_hash === b.contract_hash)
              : "Original contract not captured",
          ],
          ["Recorded at", r.observed_at ?? "Not captured"],
        ]);
    } else {
      rows([
        [
          "Advisory status",
          r.publication === "Not captured"
            ? (latestRun?.observed?.fix?.publication ?? "Not captured")
            : r.publication,
        ],
        ["Reviewed revision", r.sha],
      ]);
      paragraph(
        "Verification and GitHub publication are separate steps. The advisory must refer to this revision.",
      );
    }
    if (r?.pr_url) {
      const link = document.createElement("a");
      link.href = r.pr_url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Open this pull request on GitHub";
      content.append(link);
    }
  }
  if (focus) {
    $("stepTitle").tabIndex = -1;
    $("stepTitle").focus({ preventScroll: true });
    $("stepInspector").scrollIntoView({
      block: "nearest",
      behavior: "instant",
    });
  }
}
$("closeStep").onclick = () => {
  const index = inspectedStep;
  inspectStep(null);
  document.querySelectorAll(".step-button")[index]?.focus();
};
$("stepInspector").onkeydown = (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    $("closeStep").click();
  }
};
async function refresh() {
  try {
    const response = await fetch(live ? "/api/live" : "/api/revisions");
    if (!response.ok) throw Error("Evidence service unavailable");
    const data = await response.json();
    if (live) {
      $("modeLabel").textContent =
        "Live PR session · real verification results";
      $("demoNote").textContent =
        "The wallet executes the exact Git revision shown. Status updates come from the local verification workflow; outcomes appear only after the engine records them. Local previews do not move money.";
      $("livePanel").hidden = false;
      if (latestRun?.id !== data.run?.id) inspectStep(null);
      latestRun = data.run;
      liveRevisions = data.revisions;
      const progress = workflowProgress(data.run, data.operation);
      if ($("liveStatus").textContent !== progress.headline)
        $("liveStatus").textContent = progress.headline;
      const progressKey = JSON.stringify(progress.steps);
      if ($("workflowSteps").dataset.key !== progressKey) {
        $("workflowSteps").dataset.key = progressKey;
        const focusedStep = document.activeElement?.dataset?.stepIndex;
        $("workflowSteps").replaceChildren();
        progress.steps.forEach((step, index) => {
          const li = document.createElement("li");
          li.className = "step-" + step.state;
          if (["active", "ready", "attention"].includes(step.state))
            li.setAttribute("aria-current", "step");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "step-button";
          button.dataset.stepIndex = String(index);
          button.setAttribute("aria-pressed", String(inspectedStep === index));
          button.onclick = () => inspectStep(index, true);
          const heading = document.createElement("span");
          heading.className = "step-heading";
          const title = document.createElement("strong");
          title.textContent = `${index + 1}. ${step.title}`;
          const status = document.createElement("span");
          status.className = "step-status";
          status.textContent = {
            done: "Complete",
            active: "Current step",
            ready: "Your turn",
            waiting: "Next",
            attention: "Needs attention",
          }[step.state];
          heading.append(title, status);
          const description = document.createElement("span");
          description.className = "step-description";
          description.textContent = step.detail;
          button.append(heading, description);
          li.append(button);
          $("workflowSteps").append(li);
        });
        if (focusedStep !== undefined)
          document
            .querySelectorAll(".step-button")
            [Number(focusedStep)]?.focus({ preventScroll: true });
      }
      if (inspectedStep !== null) inspectStep(inspectedStep);
      $("engineStatus").textContent =
        data.run?.message ?? "No review has been started.";
      $("progressNote").textContent = data.run?.last_checked_at
        ? `Last observed ${new Date(data.run.last_checked_at).toLocaleTimeString()}. Steps advance only from recorded activity and results.`
        : "Steps advance from recorded activity and results; no simulated progress.";
      actionToken = data.action_token;
      activeRun = data.run?.id ?? "none";
      const busy = submitting || data.operation.running;
      const phase = data.run?.phase;
      $("resetDemo").disabled =
        busy || ["preparing", "fix_preparing"].includes(phase);
      $("pushFix").disabled = busy || phase !== "bug_confirmed";
      $("resumeDemo").hidden =
        !data.run || ["passed", "bug_confirmed"].includes(phase) || busy;
      $("resumeDemo").disabled = busy;
      $("resetDemo").textContent =
        data.operation.running && data.operation.command === "reset"
          ? "Resetting demo…"
          : "Reset demo";
      $("pushFix").textContent =
        data.operation.running && data.operation.command === "fix"
          ? "Verifying fix…"
          : "Push fix";
      if (data.operation.error) {
        $("actionError").textContent = data.operation.error;
        $("actionError").hidden = false;
      }
      $("liveNext").textContent = busy
        ? "Watching real verification and GitHub publication. You can stay on this page."
        : phase === "bug_confirmed"
          ? "The bug is confirmed. Push the fix when you are ready."
          : !data.run || phase === "passed"
            ? "Reset demo to start a fresh presentation."
            : "Resume verification to continue watching this PR.";
      $("rawLink").href = "/api/live";
    }
    $("loadError").hidden = true;
    const next = live ? data.revisions : data;
    if (!next.length) {
      show("application");
      previewed = false;
      $("receipt").hidden = true;
      document
        .querySelectorAll("[data-tab]")
        .forEach((b) => (b.disabled = b.dataset.tab !== "application"));
      $("prLink").hidden = true;
      revisions = [];
      selected = null;
      calculate = null;
      $("reviewStatus").textContent = "No active PR";
      $("revision").textContent = "Choose Reset demo";
      $("original").disabled = true;
      $("fixed").disabled = true;
      $("purchase").querySelector("button").disabled = true;
      return;
    }
    document
      .querySelectorAll("[data-tab]")
      .forEach((b) => (b.disabled = false));
    const latest = next.at(-1).sha;
    const signature = JSON.stringify([
      live ? data.run.id : "saved",
      next.map((r) => [
        r.sha,
        r.pr_url,
        r.review_id,
        r.bundle?.verification.status,
      ]),
    ]);
    if (signature === evidenceSignature) return;
    evidenceSignature = signature;
    revisions = next;
    const changedRun = live && seenRun !== data.run.id;
    if (changedRun) {
      previewed = false;
      $("receipt").hidden = true;
      $("balance").textContent = "$10.00";
    }
    const phase =
      live && (changedRun || seenLatest !== latest)
        ? next.at(-1).phase
        : (selected?.phase ?? next[0].phase);
    if (live) {
      seenRun = data.run.id;
      seenLatest = latest;
    }
    await select(next.some((r) => r.phase === phase) ? phase : next[0].phase);
  } catch (e) {
    if (live)
      for (const id of ["resetDemo", "pushFix", "resumeDemo"])
        $(id).disabled = true;
    $("loadError").hidden = false;
    $("loadError").textContent =
      "Could not refresh evidence. " +
      (live
        ? "Retrying automatically; displayed evidence may be stale."
        : "Check the wallet server and reload.");
    if (!selected) $("purchase").querySelector("button").disabled = true;
  } finally {
    if (live) setTimeout(refresh, 2000);
  }
}
await refresh();
