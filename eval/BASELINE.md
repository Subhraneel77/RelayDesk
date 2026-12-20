# Intent evaluation baseline

**Recorded:** 2026-12-20 · local provider · Node.js 24.24.0

## Dataset and protocol

- [golden.json](golden.json): 160 developer-authored synthetic English workplace messages, 40 per outcome; labels assigned before running the predictor. These are not production conversations, a third-party benchmark, or independently annotated data. The set includes explicit requests, commitments, colloquial phrasing, date extraction failures, negation, questions and personal chatter.
- Fixed message timestamp: 2026-12-18T12:00:00Z; fixed members Alex, Jordan and Sam. Each message is evaluated in isolation without conversation or task history. The harness imports the **actual production provider**; no duplicate implementation or fake predictions.
- Four outcomes: *task* = undated task suggestion; *reminder* = task with a parsed deadline (eligible for reminders after confirmation); *decision* = decision suggestion; *noise* = no suggestion. Unexpected types, including `task_change` without context, are recorded as distinct incorrect predictions. The separate raw learned model uses three classes, merging the task/reminder labels.
- No classifier changes or training on this set were made to reach these baseline scores. An exact case/punctuation-normalized comparison against all 136 training examples found zero duplicate texts; wording and examples may still resemble training patterns; independent real-chat evaluation is still needed. Do not edit labels to improve scores. Extend with newly labeled scenarios and record a dataset-version change explicitly.
- Multi-turn task linking, date ambiguity and safe updates are covered separately by the 39 contextual scenarios and approval tests. Do not interpret the single-message score as reference-resolution accuracy.

## Results (production local pipeline)

| Outcome | Precision | Recall | F1 | Support |
| --- | ---: | ---: | ---: | ---: |
| Task | 0.778 | 0.875 | 0.824 | 40 |
| Reminder-eligible task | 1.000 | 0.900 | 0.947 | 40 |
| Decision | 0.972 | 0.875 | 0.921 | 40 |
| Noise | 0.786 | 0.825 | 0.805 | 40 |
| **Overall** | — | — | **0.874 (macro)** | **160** |

Accuracy = **139/160 = 86.875%**. Raw learned classifier (three classes): **140/160 = 87.5% accuracy, 0.867 macro-F1**. The different label spaces mean these scores are not an apples-to-apples improvement claim.

Confusion matrix (rows = ground truth, columns = predictions):

| | Task | Reminder | Decision | Noise | Task change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Task | 35 | 0 | 0 | 5 | 0 |
| Reminder | 4 | 36 | 0 | 0 | 0 |
| Decision | 1 | 0 | 35 | 4 | 0 |
| Noise | 5 | 0 | 1 | 33 | 1 |

All per-example outcomes, dataset SHA-256 and exact scores: [results.json](results.json).

**Observed failure modes:** five tasks missed (e.g. elliptical requests), four deadlines missed (e.g. “tmrw morning” and “before Friday”), five decisions misclassified, seven noise messages misclassified. In particular, negation/social or rhetorical questions can produce false suggestions. The review queue protects task state but does not prevent review burden.

## Performance

Warmed sequential in-process local provider, 10 passes × 160 messages = 1,600 calls, AMD EPYC 9V74 x64, Node 24.24.0: p50 **0.0155 ms**, p95 **0.0357 ms**. Excludes startup/training, database access, networking, worker polling, rendering and Ollama. Timing is hardware/runtime sensitive and not a CI gate.

## Regression contract

```bash
npm ci --prefix api
python3 eval/run_eval.py --min-f1 0.84 --min-class-f1 0.78
```

The CI workflow fails if production macro-F1 is below **0.84** or any of the four class F1 scores is below **0.78**. The script writes JSON even when a score gate fails and returns exit status 1. These floors allow small changes while protecting against a single-class collapse. CI keeps the full result as an artifact; comparing latency requires equivalent hardware and workloads. The gate passed locally; an intentional 0.99 gate was also verified to fail with exit 1.

Real Ollama weights are not evaluated by this deterministic offline benchmark. The existing contract tests cover its HTTP response validation and fallback; run the explicit live model suite on a configured Ollama instance for inference checks.

