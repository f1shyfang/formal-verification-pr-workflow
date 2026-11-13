# Five-minute demonstration

1. Run `npm run demo`. Read `artifacts/evaluation.csv` and the saved evidence bundles. The base and fixed functions must verify under the same contract hash. The buggy head must yield a solver-generated input at the strict equality boundary. Check replay status explicitly.
2. Run `npm run dashboard:fixtures` and open the printed loopback URL. The fixture notice remains visible. Inspect exact revision identity, scoped assumptions, property, baseline result and counterexample.
3. For a live run, first configure the controlled repository, credentials, trusted contract, database, model prices and spending caps. Migrate and start the engine. The private dashboard must use the server proxy and a repository-authorized viewer allowlist.
4. Create a controlled PR containing the buggy expression. Deliver an authenticated `opened` or `synchronize` event. Observe queued/running/completed and advisory publication. Confirm the exact reviewed head and source links. Inspect actual model usage; a disabled AI stage is not a successful Cerebras demonstration.
5. Push the subtraction fix with the identical approved contract. Observe a new revision result and the prior result marked historical. Replay the same webhook delivery and confirm one logical review and one summary comment.

If remote credentials or hosting are unavailable, demonstrate the labelled local fixtures and describe the live gates as unmet. Do not substitute synthetic GitHub URLs, hardcoded counterexamples or simulated provider usage for observed outcomes.
