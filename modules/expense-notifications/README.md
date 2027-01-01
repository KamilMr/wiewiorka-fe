# Expense Notifications (Android)

Independent Kotlin/JVM core and Android library for suggesting expenses from local notification content. The library never books expenses. See [v1 contract](CONTRACT.md), [verification report](VERIFICATION.md), [independent quality report](validation/REPORT.md), and [device acceptance matrix](DEVICE-TESTS.md).

## Build and embed

```sh
cd fe-rn/modules/expense-notifications
bash verify-frozen.sh check
./gradlew test          # JDK 17; Android SDK not needed
./gradlew -I platform-android/repositories.init.gradle -PwithAndroid :expense-notifications-android:assembleRelease  # SDK 35
```

The root Java library JAR and `platform-android` AAR are separate artifacts. An external app can include both as Gradle projects, or publish them to its own Maven repository with the AAR's core dependency declared. Copying just an AAR into `libs/` does not package its transitive core. Gradle project names used by the adapter are `:expense-notifications-core` and `:expense-notifications-android` when embedded. The Android host needs the standard Kotlin Android/Java plugins and must keep the merged listener declaration (including the binding permission). You do not need an Internet permission, an account, a foreground service, a boot receiver, or a backend for detection. Android 26+ runs detection; Android 24–25 hosts can still install, with the feature unavailable.

## Sample analysis (Kotlin, no Android)

```kotlin
import finance.notifications.ExpenseAnalyzer
import finance.notifications.NotificationInput

val candidate = ExpenseAnalyzer().analyzeNotification(
    NotificationInput(sourcePackage = "com.example.bank",
        body = "Card payment of 42.50 PLN at Demo Shop"),
)
// Detection? — no I/O, no stored proposal, no system permission involved.
println(candidate?.amount?.toPlainString())
```

`Configuration` carries runtime settings; defaults are disabled, empty source allowlist, no default currency, PL and EN, minimum heuristic confidence `.8`, 5-minute deduplication and 30-day retention. All-source analysis is opt-in; exclusions override either mode. Explicit analysis is pure and can be used to preview rules for synthetic samples. Use the Android facade for processing actual notifications; do not invoke the pure sample method on system notifications to bypass the allowlist. ISO times are instants; only an explicit transaction time sets `transactionDate`. `detectedAt` marks local detection. Monetary values are `BigDecimal` in Kotlin and plain decimal strings at the host bridge. Confidence is a rule score, not a probability.

## Android integration and lifecycle

```kotlin
import finance.notifications.android.ExpenseNotifications
import finance.notifications.SourceMode

val notifications = ExpenseNotifications(applicationContext)
// Only after affirmative consent; use a worker thread for store operations.
if (notifications.getStatus().supported) {
    notifications.updateConfiguration { config ->
        config.copy(enabled = true, sourceMode = SourceMode.ALLOWLIST,
            allowedSources = setOf("com.example.bank"))
    }
    // Open from a user-driven UI action; Android grants the access, not this call.
    notifications.openNotificationAccessSettings()
}
```

The facade exposes status (support, enabled, system access, connection), configuration get/update, pending read, acknowledgment, dismissal, deletion and bulk clear. `ExpenseEngine.resetConfiguration()` restores defaults in native code; equivalent Android behavior is `updateConfiguration(Configuration())`. Read pending on foreground/focus. The listener and facade share the same app-process queue; no public Android broadcast carries expense data.

Show the scope of Android notification access in a prominent in-app disclosure before consent and before sending the user to system settings. Let the user opt in, pick allowed/excluded package names, and open Android's Notification Access settings. Only an explicit user decision in Android can grant access. Android binds the manifest listener and handles restart/reboot when permitted. When disconnected or revoked, processing stops. There is no backfill of old posts. Avoid assuming delivery during force-stop, restricted profiles, OEM battery policies or offline reboot before unlock. Android and source apps may omit/redact text; Android 15 restricts untrusted listeners accessing certain sensitive notifications. API reference: [NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService), [Android 15 behavior changes](https://developer.android.com/about/versions/15/behavior-changes-all).

Android app-private no-backup state stores minimal structured suggestions/receipts and source settings, not raw title, body, OTP, card numbers or authorization codes. Data stays on the device until the user expressly saves an edited expense using the host's normal expense workflow. Neither the core nor the Android listener logs or transmits notification content. Turning detection off or revoking system access stops future processing. Delete/clear remove stored suggestions and dedup receipts. Expiration is applied on subsequent interaction, not at an exact wall-clock deadline while the process is idle. The store caps the queue at 512 entries (including receipts) and 2 MiB; after pruning expired records, a full queue drops new candidates instead of replacing existing ones. Bursts can also exceed the listener’s 32-post work queue. Host apps with multiple accounts must prevent one account from reviewing another account's suggestions.

Before Google Play release, review the [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en) and [Data safety requirements](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en). Provide a privacy policy in the app and listing, disclose the scope before opt-in (including background access), and complete Data safety based on the behavior of the **entire** app and all SDKs. Local-only analysis does not mean data you explicitly sync as a saved expense is local-only. Check disclosure/consent and signed release behavior with reviewers; no approval is implied by implementing the official API.

## Maintenance

The parser treats a notification as a claim, not proof of settlement: even a plausible text can be posted by a malicious source, particularly in all-source mode. Prefer a small allowlist and manually confirm each proposal. Dedicated source rules should return the same `Detection` shape, share safety/amount guards, and be selected by package (never spoofable notification title). Keep normalization, language/operation cues, amount selection and merchant extraction separate; add regression cases for new formats and unrelated negatives. Settlement/reversal, FX, bank format variation, and equal-valued payments are covered by the conservative policy in the contract, not by server-side reconciliation.

The fixtures are synthetic, with no verified real examples. For new regression fixtures add one TSV record with the existing ten columns (`~` for absent, `\\n` for line breaks, `NONE` for negative); preserve the original frozen files and use a separate versioned suite or documented RED–GREEN revision. Raw notification metadata variants are tested separately in Kotlin. Run the independent holdout with `./gradlew -I validation/run.init.gradle validateHoldout` and preserve its first result when changing rules later. Synthetic scores are not production accuracy claims.
