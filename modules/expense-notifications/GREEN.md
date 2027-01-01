# Original GREEN

The original frozen JVM suite completed with **346 passed, 0 failed, 0 skipped** (9 analyzer, 17 engine, 320 individually run corpus records). No original test or expectation was changed; no test revision was required. The baseline integrity check passed before production work and after the first all-green run.

```sh
bash verify-frozen.sh check
./gradlew test --rerun-tasks --console=plain
bash verify-frozen.sh check
```

The recorded run used JDK 17 / Gradle 8.13 and `--offline --max-workers=2` with dependencies already cached. Dedupe-specific checks cover repeat updates, two separately keyed real payments, cross-source trusted reference/explicit instant and merchant, concurrency, restart and retained receipts. These are deterministic contract cases, not a population-wide estimate of deduplication precision. All 17 engine cases passed, including retention, configuration, file round trips, privacy and deduplication.

Host/backend and Android build/device results are separate from this report. The JVM suite does not prove that Android binds the listener, delivers a particular bank notification, excludes private files during device transfer, or that the full React Native app assembles.
