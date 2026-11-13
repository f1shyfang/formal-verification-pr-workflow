// Only persisted run milestones and exact-revision engine observations advance steps.
export function workflowProgress(run, operation = {}) {
  const phase = run?.phase,
    bug = run?.observed?.bug,
    fix = run?.observed?.fix;
  const bugDone = [
    "bug_confirmed",
    "fix_preparing",
    "fix_pushed",
    "passed",
  ].includes(phase);
  const fixPushed = ["fix_pushed", "passed"].includes(phase);
  const bugFound = bugDone || bug?.confirmed === true;
  const fixVerified = phase === "passed" || fix?.verified === true;
  const step = (title, state, detail) => ({ title, state, detail });
  const checking = (o) =>
    !o || o.execution === "awaiting_webhook"
      ? "Waiting for GitHub to deliver this revision."
      : o.execution === "queued"
        ? "Queued for review."
        : o.progress?.solver?.status === "running"
          ? "The solver is checking the approved balance rule."
          : o.execution === "running"
            ? "Review running; waiting for the recorded solver result."
            : "Waiting for a conclusive result.";
  const problem = (o) =>
    o?.execution === "failed" ||
    ["error", "invalid_contract", "unsupported", "inconclusive"].includes(
      o?.result_status ?? o?.progress?.solver?.status,
    );
  const steps = [
    step(
      "Push buggy PR",
      run?.pr_url ? "done" : run ? "active" : "waiting",
      run?.pr_url
        ? "A fresh PR contains the extra-cent deduction."
        : "Create a fresh PR without changing earlier runs.",
    ),
    step(
      "Check the contract",
      bugFound
        ? "done"
        : problem(bug)
          ? "attention"
          : run?.pr_url
            ? "active"
            : "waiting",
      bugFound
        ? "The subtraction rule was checked against the buggy revision."
        : problem(bug)
          ? "The check needs attention. Inspect the evidence before continuing."
          : checking(bug),
    ),
    step(
      "Confirm the bug",
      bugFound
        ? "done"
        : bug?.result_status === "violated"
          ? "active"
          : "waiting",
      bugFound
        ? "A solver-generated input failed; source replay confirmed it."
        : bug?.result_status === "violated"
          ? "Counterexample found. Waiting for confirmed source replay."
          : "Find a failing input and confirm it against the actual source.",
    ),
    step(
      "Push the fix",
      fixPushed
        ? "done"
        : phase === "fix_preparing"
          ? "active"
          : bugDone
            ? "ready"
            : "waiting",
      fixPushed
        ? "A separate commit removes the extra-cent deduction."
        : phase === "fix_preparing"
          ? "Preparing and pushing the correction."
          : bugDone
            ? "Your turn: click Push fix when the audience is ready."
            : "The demo pauses here after the bug is confirmed and published.",
    ),
    step(
      "Verify the fix",
      fixVerified
        ? "done"
        : problem(fix)
          ? "attention"
          : fixPushed
            ? "active"
            : "waiting",
      fixVerified
        ? "The corrected function satisfies the same approved contract."
        : problem(fix)
          ? "The check needs attention. Inspect the evidence before continuing."
          : fixPushed
            ? checking(fix)
            : "Check the new revision without changing the rule.",
    ),
    step(
      "Publish the result",
      phase === "passed" ? "done" : fixVerified ? "active" : "waiting",
      phase === "passed"
        ? "The GitHub advisory now reports the verified fix."
        : fixVerified
          ? "Verification passed. Waiting for GitHub publication."
          : "Update the PR summary with the fixed revision’s result.",
    ),
  ];
  let headline = !run
    ? "Ready to start"
    : phase === "passed"
      ? "Fixed and verified"
      : phase === "bug_confirmed"
        ? "Bug confirmed — ready for your fix"
        : phase === "fix_preparing"
          ? "Pushing the fix"
          : fixPushed
            ? fixVerified
              ? "Fix verified — publishing the result"
              : "Checking the fixed revision"
            : bugFound
              ? "Bug confirmed — publishing the finding"
              : run.pr_url
                ? "Checking the buggy revision"
                : "Pushing a fresh buggy PR";
  if (operation.running && operation.command === "reset" && phase === "passed")
    headline = "Starting a new demonstration";
  if (operation.error) headline = "The workflow needs attention";
  return { steps, headline };
}
