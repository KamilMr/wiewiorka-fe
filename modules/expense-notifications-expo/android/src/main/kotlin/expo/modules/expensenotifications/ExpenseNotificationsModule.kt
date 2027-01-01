package expo.modules.expensenotifications

import android.annotation.TargetApi
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.records.Required
import finance.notifications.Configuration
import finance.notifications.SourceMode
import finance.notifications.Suggestion
import finance.notifications.android.ExpenseNotifications

class ExpenseNotificationsModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("ExpenseNotifications")

        AsyncFunction("getStatus") {
            val status = native().getStatus()
            mapOf(
                "supported" to status.supported,
                "enabled" to status.enabled,
                "hasNotificationAccess" to status.hasNotificationAccess,
                "connected" to status.connected,
            )
        }

        AsyncFunction("getConfiguration") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) configurationMap(native().getConfiguration())
            else mapOf(
                "enabled" to false,
                "sourceMode" to SourceMode.ALLOWLIST.name,
                "allowedSources" to emptyList<String>(),
                "excludedSources" to emptyList<String>(),
            )
        }

        AsyncFunction("updateConfiguration") { value: ConfigurationRecord ->
            withStore { api ->
                val sourceMode = requireNotNull(SourceMode.entries.firstOrNull { it.name == value.sourceMode }) {
                    "Invalid notification source mode"
                }
                api.updateConfiguration {
                    it.copy(
                        enabled = value.enabled,
                        sourceMode = sourceMode,
                        allowedSources = value.allowedSources.toSet(),
                        excludedSources = value.excludedSources.toSet(),
                    )
                }
            }
        }

        AsyncFunction("getPendingSuggestions") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) native().getPendingSuggestions().map(::suggestionMap)
            else emptyList<Map<String, Any?>>()
        }

        AsyncFunction("acknowledgeSuggestion") { id: String -> withStore { it.acknowledgeSuggestion(id) } }
        AsyncFunction("dismissSuggestion") { id: String -> withStore { it.dismissSuggestion(id) } }
        AsyncFunction("deleteSuggestion") { id: String -> withStore { it.deleteSuggestion(id) } }
        AsyncFunction("clearSuggestions") { withStore { it.clearSuggestions() } }
        AsyncFunction("openNotificationAccessSettings") { native().openNotificationAccessSettings() }
    }

    private fun native() = ExpenseNotifications(checkNotNull(appContext.reactContext) { "React context unavailable" })

    private fun <T> withStore(action: (ExpenseNotifications) -> T): T {
        check(ExpenseNotifications.isSupported()) { "Expense notifications require Android API 26 or newer" }
        return action(native())
    }

    private fun configurationMap(value: Configuration) = mapOf(
        "enabled" to value.enabled,
        "sourceMode" to value.sourceMode.name,
        "allowedSources" to value.allowedSources.sorted(),
        "excludedSources" to value.excludedSources.sorted(),
    )

    @TargetApi(26)
    private fun suggestionMap(value: Suggestion) = mapOf(
        "id" to value.id,
        "amount" to value.amount.toPlainString(),
        "currency" to value.currency,
        "merchant" to value.merchant,
        "transactionDate" to value.transactionDate?.toString(),
        "detectedAt" to value.detectedAt.toString(),
        "sourcePackage" to value.sourcePackage,
        "transactionType" to value.transactionType.name,
        "confidence" to value.confidence,
        "status" to value.status.name,
    )
}

class ConfigurationRecord : Record {
    @Field @Required var enabled: Boolean = false
    @Field @Required var sourceMode: String = ""
    @Field @Required var allowedSources: List<String> = emptyList()
    @Field @Required var excludedSources: List<String> = emptyList()
}
