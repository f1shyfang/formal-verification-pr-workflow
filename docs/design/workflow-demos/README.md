# PR workflow demos

A standalone interactive design prototype for two audiences. Open `index.html` directly, or serve this directory:

```sh
python3 -m http.server 4323 --bind 127.0.0.1 --directory docs/design/workflow-demos
```

Open http://127.0.0.1:4323. No build, credentials, API calls, or GitHub writes are required. All scenarios are illustrative, including counterexamples and replay outcomes; the page does not execute the verifier.

## First-time audience: a five-minute story

Start in **Guided walkthrough**. Use **Next step** to move through change, check, evidence, and action. The numbered outline keeps the whole process visible while the central explanation focuses on one decision.

1. **Catch a new bug** (90 seconds): explain the approved rule, then the concrete 10n/3n failure. Source returns 6n; the equality property requires 7n. A verified merge base supports regression attribution.
2. **Verify the fix** (60 seconds): show the new revision’s scoped pass. Explain that old evidence is historical and that the prior reviewed revision is different from the merge base.
3. **Handle unsupported code** (45 seconds): introduce a helper call. The checker stops; this is neither a pass nor a confirmed violation.
4. **Explain an inconclusive check** (45 seconds): timeout means unknown, even if the review job completes.
5. **Keep AI and proof separate** (60 seconds): a solver pass can coexist with failed AI review. Broader review still needs attention.

End by asking: What was checked? What do we know? What should happen next?

## Engineer audience: inspect the evidence

Switch to **Engineer detail** at any step; the selected workflow and step are preserved. Source expressions, synthetic revision identities, approved property, assumptions, baseline result, replay, attribution, AI status, and publication status appear together.

Include **Recognize an existing bug** to distinguish detecting a violation from attributing its introduction. A failed baseline changes attribution, not the existence of the defect. This scenario does not imply that baseline replay was recorded at the head’s exact counterexample.

The fixed-revision scenario explicitly labels the left source as the previous reviewed revision. Its actual merge-base result remains separately stated. No unique required output is inferred for arbitrary properties; this prototype uses the supplied equality contract.

## Design and implementation boundary

This is a Read surface extending the dashboard’s cream palette, system typography, subdued green interactions, and textual status labels. It is a presentation layer independent of the live dashboard. The scenario switcher becomes a horizontally scrollable strip on narrow screens; code comparisons stack. Native buttons, focus rings, a polite live explanation, and a numbered step outline support keyboard and assistive technology use.

Next/Previous/Restart change presentation state only. The prototype intentionally has no merge, approval, publication, or retry actions. The underlying application APIs and ongoing dashboard edits are unchanged.

For measured evidence, use the repository’s `npm run demo` and `npm run dashboard:fixtures` instructions in `docs/demo.md`.

## Validation

Browser-checked guided progression, scenario switching, engineer mode, and end-of-story disabled Next controls across the scenarios. Inspected narrow and 1280px layouts. Saved `preview.png`. The Impeccable detector reported no regex findings but ran in degraded mode without its HTML/CSS parsers; this is not a complete accessibility audit. No solver runs or live integration results are claimed by this prototype.

## Application-centered PR design: Pocket wallet

Open `application.html` for the primary product workflow design. This answers the application-context brief: a wallet purchase exposes an extra-cent deduction, and the PR workspace connects that visible behavior to its source, contract, finding, and reviewer action.

The three views are **Try the application**, **Review the finding**, and **Decide what happens next**. A persistent revision switch selects the original or fixed implementation without conflating their evidence. The wallet preview performs exact bigint arithmetic in cents, validates decimal inputs, and compares the application output with the product rule. Preview purchases are independent calculations from the entered starting balance, not persisted transactions.

Demo sequence: preview $3.00 from $10.00 → observe $6.99 instead of $7.00 → inspect the source diff and illustrative replay → read/copy the proposed review note → inspect the fixed revision → see $7.00. The review note is copied locally, never submitted. The new revision retains a separate historical failure and scoped passing result. All solver outcomes are synthetic design data.

Browser validation covered the original purchase, finding navigation, decision view, fixed purchase, switching back, and rejection of a purchase exceeding the balance. Desktop and 390px mobile layouts were inspected. `application-preview.png` records the original-change application view. Script syntax was checked separately.
