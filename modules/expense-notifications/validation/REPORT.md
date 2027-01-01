# Independent holdout — first run

100 synthetic notifications, authored by a separate agent after the original GREEN and without access to the parser, original corpus or its outputs: 25 positive and 25 negative rows in each of PL and EN. The data and evaluator were frozen before first execution. No records have been relabeled. [Original console output](FIRST-RUN.txt).

```sh
sha256sum -c validation/HOLDOUT.sha256
./gradlew -I validation/run.init.gradle validateHoldout
```

A detection is positive regardless of field accuracy. TP = expected positive and detected; FP = expected negative and detected; FN = expected positive and missed; TN = expected negative and rejected. Precision = TP/(TP+FP), recall = TP/(TP+FN), F1 = 2TP/(2TP+FP+FN). Undefined ratios are reported as n/a. Field accuracy is exact matches / TP (decimal equality for amount). Known-merchant accuracy uses only TP with a labeled merchant; nullable all-merchant accuracy also counts correct absences. Amount coverage across all expected positives is 38/50, not 100%. This corpus does not measure deduplication (sequences and storage are in the separate engine suite, all 17 engine tests passed).

| First run | TP | FP | FN | TN | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Total | 38 | 2 | 12 | 48 | 95.00% | 76.00% | 84.44% |
| PL | 17 | 2 | 8 | 23 | 89.47% | 68.00% | 77.27% |
| EN | 21 | 0 | 4 | 25 | 100.00% | 84.00% | 91.30% |

- **Amount 38/38 (100%)**, **currency 37/38 (97.37%)**, **merchant 33/38 (86.84%)**, known merchant 21/26 (80.77%); no unexpected merchants among matched positives. The precision (98%) and recall (90%) goals did **not** pass; matched amount accuracy (99%) passed. Coverage is too small to extrapolate to production.
- Per expected transaction type: card **32/40 (80%)** recall; BLIK **6/10 (60%)** recall. The independent author labeled BLIK `BLIK_PAYMENT` while the v1 enum is `BLIK`. Literal class accuracy in frozen output uses the author's strings (the mismatch penalizes BLIK); it does not affect detection or monetary metrics. Precision by expected label in the raw console output is conditional on that partition and must not be interpreted as per-predicted-type precision. No other positive types are represented in this holdout; the original regression corpus covers all six ordinary payment types.
- False positives were a conversational quotation about a mockup and a future charge on a price-range estimate. Misses included unrecognized Polish card/BLIK wording and cases where the parser conservatively refused an alternate debit/FX, fee, discount, partial payment or price. One currency mismatch illustrates the ambiguity of an unqualified dollar token and separate currency metadata.

This is the only first, independently authored synthetic score. Any rerun after diagnosing these cases is a **follow-up on a now-known dataset**, not independent evidence. For release-quality estimates, collect anonymized examples only with consent, include more real formats and transaction types, and freeze a new blind set before use.

## Follow-up after inspecting failures (not independent)

General parser changes reject quoted examples, price ranges, and passive future charges; recognize more explicit card/BLIK contexts; and accept the original purchase amount when a conversion, estimate, or included fee is clearly secondary. The original 346 tests still pass and both manifests are unchanged.

On the same now-known 100 rows: **44 TP, 0 FP, 6 FN, 50 TN; 100% precision, 88% recall, 93.62% F1**. On the 44 detections, amount **44/44**, currency **43/44**, merchant **37/44** (24/31 of known merchants) matched. See [rerun output](FOLLOW-UP.txt) for stratification. The recall target remains unmet even in this rerun. The improvement does not substitute for a fresh blind evaluation.
