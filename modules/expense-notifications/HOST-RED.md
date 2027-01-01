# Original host integration RED

Host detection remains local. The optional backend change is only for the existing create-expense endpoint after explicit user confirmation: ambiguous HTTP failures must not book the same expense twice.

| Frozen suite | Passed | Failed | Skipped | Reason |
|---|---:|---:|---:|---|
| React Native targeted Jest | 2 | 3 | 0 | Existing create uses random IDs, accepts a second optimistic insert while the first is in-flight, and retries without an idempotency header. |
| Express + disposable MySQL 8.0 (child cases) | 1 | 5 | 0 | Existing keyless calls work. No UUID validation, durable replay, scope conflict, or contention protection. Injected tag-link failure rolled back, but successful retry/replay could duplicate. |

Reproduce the targeted suites from their respective repository roots:

```sh
# fe-rn (Node 22)
sha256sum -c modules/expense-notifications/HOST-TEST.sha256
node node_modules/jest/bin/jest.js --runInBand redux/main/__tests__/expenseConfirmation.test.ts

# be (Node 22; disposable local MySQL 8.0 only, not production credentials)
sha256sum -c test/expense-confirmation.sha256
VIEWIORKA_TEST_MYSQL_PORT=13316 node --test test/expense-confirmation.test.js
```

The database test creates and removes its own schema. Existing environment-specific frontend TypeScript errors were observed separately, not counted as RED. The passive suggestion test covers no auto-add in Redux, not Android or the route UI. The test scripts and checksum baselines were committed before writing the corresponding Redux and backend logic.
