# Device acceptance matrix (use test accounts and synthetic data)

Use a development or signed preview build, not Expo Go. `adb shell cmd notification post -t 'Card payment' expense-test 'You spent 12.99 EUR at Demo Shop'` is a smoke source on Android versions accepting shell notifications (its package is `com.android.shell`; check the notification UI). For group/layout/update/reboot scenarios use a disposable test app posting ordinary Android notifications with explicit IDs, group keys/summary flag, and BigTextStyle. Clear test data at the end. Use airplane mode for offline steps; note OS, OEM, app variant, source package and result per row. Do not copy real notification text into reports.

| Test | Steps and expected observation |
|---|---|
| Default | Fresh install; post test notice. No proposal, feature off. |
| Consent and scope | Read disclosure. Enable, grant system access, allow only the test package. Post matching notices from allowed, unknown, and excluded packages. Only allowed package appears. Exclusion wins over allowlist. |
| Delivery without JS | Close the UI (do not force-stop), post while offline. Open app: candidate is already present. |
| Update/group | Post pending notice, update with settled text. Re-post identical update, then group summary and a distinct child ID with identical amount and merchant. Expect only the settled child and distinct child. |
| Revoke | Revoke access from Android settings, post. No new candidates; status shows no access. Re-grant and verify a new post arrives. No retroactive scan is needed. |
| Kill/reboot | Post once, kill process without force-stop (or reboot/unlock), reconnect and repeat with the same identity within the window. Prior proposal persists; no duplicate. New post with different identity arrives. Force-stop and OEM restrictions are documented limitations. |
| Disable/remove/expire | Disable, post (no new candidate), erase proposals and verify they remain absent after restart. Check test retention via injected clock in JVM suite. |
| Notification secrets | Post OTP, decline and valid payment with an unrelated synthetic private marker. Inspect app-private artifacts and logcat: no raw text, OTP, card data, or marker. Confirm nothing in crash reporting. |
| Backup | Inspect merged manifest and app-private no-backup directory; restore/cloud transfer must not restore candidate files. |
| Host | Review, edit, confirm one PLN proposal offline, then retry after lost HTTP response and restart. Exactly one real expense; no unconfirmed proposal in normal Redux expense sync. Test reject, dismiss and delete. Foreign currency must not silently become PLN. |
| Compatibility | Verify feature unsupported without crash on API 24/25 and absent on iOS/web. Check current Android and at least API 26, API 30, and Android 13+ (grant/revoke with OS restrictions), plus one OEM variant. |
