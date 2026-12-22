# Original RED — frozen baseline

From `fe-rn/modules/expense-notifications`, with JDK 17:

```sh
./gradlew test --console=plain
bash verify-frozen.sh check
```

Gradle 8.13 compiled the Kotlin stubs and JUnit tests, ran `:test` and exited 1 because of behavioral failures (not compilation, fixtures, or test initialization). Original output summary: `346 tests completed, 187 failed`.

| Suite | Run | Passed | Failed | Skipped | Errors |
|---|---:|---:|---:|---:|---:|
| `NotificationCorpusTest` (160 PL + 160 EN) | 320 | 156 | 164 | 0 | 0 |
| `ExpenseAnalyzerTest` | 9 | 2 | 7 | 0 | 0 |
| `ExpenseEngineTest` | 17 | 1 | 16 | 0 | 0 |
| **Total** | **346** | **159** | **187** | **0** | **0** |

Every expected-positive fixture failed with no detection. Analyzer failures exercise missing structured extraction, configured types/languages/threshold, expanded text, careful number handling, and normalization. Engine failures exercise missing config persistence, lazy source/access gating behavior, missing suggestions and transitions, dedup/retention/restart, concurrency, and invalid settings. `requireNotNull` failures in tests indicate missing values from stubs, not a harness failure. Expected-negative fixtures passed with the inert parser; this does not prove correct rejection yet.

Frozen immediately after the run with `bash verify-frozen.sh freeze`; `bash verify-frozen.sh check` passed before production work. Test scope, wrapper, fixtures, test sources, acceptance contract and device plan are included in `TESTS.sha256`. Device checks were not run during RED.
