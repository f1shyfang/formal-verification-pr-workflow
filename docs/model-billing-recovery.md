# AI billing during engine recovery

A lease fence identifies a worker attempt; it is not a new authorization to pay for the same AI request. The engine canonicalizes each reservation to the immutable request, logical review, explicit manual-retry count, call kind and bounded provider-attempt index. Automatic lease recovery preserves this identity. Explicit operator retries get a new identity without resetting the cumulative review/session caps.

The reservation commits before transport. If recovery encounters that reservation without a saved result, the original call might have reached the provider and been charged. Recovery marks it uncertain and does not resend it. The PR summary explicitly reports the unavailable AI response rather than presenting an empty finding list as a successful review. Independent solver work and a separate explanation can still finish and update the existing comment.

This favors avoiding duplicate dispatch over recovering a lost AI answer. A provider-accepted request cannot be assumed cancelled or free when the engine dies. Its full conservative reservation remains in the budget. This behavior does not provide invoice reconciliation or provider-level exactly-once billing. Existing bounded transient-error retries remain separately reserved; the live crash test covers automatic engine recovery.

See [live evidence](live-ai-inflight-crash-test.json). The test sends a genuine OpenAI request, kills the engine after the request body is sent and before response headers arrive, waits for launchd and natural lease reclamation, and checks the existing PR comment, one logical review, transport dispatch counts and reservations. Temporary diagnostic instrumentation is removed afterward.
