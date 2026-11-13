# Scoped review architecture

The approved contract is a trusted operator-controlled artifact, loaded from `APPROVED_CONTRACT_PATH`. It never comes from a PR checkout or a model response. Its canonical hash binds the obligation and approval provenance. Editing the file creates a different configuration and review identity.

GitHub events enter through raw-body HMAC verification and a single repository allowlist. PostgreSQL stores deliveries, immutable revision snapshots, leased reviews, result artifacts, publication intent, and conservative model-budget reservations. Acknowledgement follows durable commit. A review identity binds repository, PR, target base, head and configuration; its comparison baseline is the merge base.

The TypeScript parser accepts a bounded pure bigint/boolean expression grammar. A deterministic translator feeds Z3. The solver first checks the assumptions for satisfiability, then searches for a violating input. A satisfiable query is evidence of a scoped encoded violation. It becomes a confirmed source-level violation only after independently executing the validated source expression under an available OS sandbox and checking the property separately. Unsupported syntax, solver unknown, invalid assumptions and replay mismatch remain distinct outcomes.

The Cerebras adapter receives bounded untrusted context and cannot call tools, change contracts, choose publication actions or alter solver status. It requires explicit model prices and durable reservations before any paid request. Unknown usage retains its conservative reservation. The $3 default is a maximum authorized session reservation, not a claim about actual spending.

The publisher reads structured solver evidence to produce advisory Markdown. It reconciles a deterministic marker and bot identity, serializes by PR, and checks current revision and state around publication. Publication and PR updates are not atomic. Missing-delivery recovery and operator retries use a CLI; automatic scheduled reconciliation is deferred.

The dashboard is a server-backed Worker with a read-only engine token. Hosted identity comes from Sites dispatch, with an explicit viewer ID allowlist mapped to the repository. Local serving strips hosted identity headers and uses a separate local credential. All results use `no-store`. A labelled fixture mode binds only to loopback and contains synthetic revisions, not live repository results.

The trusted computing base includes the parser/translator, concrete contract evaluator, OS isolation, Z3 and its runtime. There is no independent proof-certificate checker. This MVP never establishes whole-PR safety or caller correctness.

Replay agreement compares the translated function output with the independently executed source output. Matching values confirm that translation and execution agree for the input; the approved postcondition can still be false. Model explanations receive those roles explicitly alongside the deterministic counterexample validation, and comments use the same labels.

Real webhook intake uses a durable discovery inbox: authenticated normalized work is committed before acknowledgement, then a fenced worker fetches exact revisions and creates the review. A separate webhook-only gateway and temporary HTTPS tunnel provide ingress while the engine and scoped read API remain on loopback.
