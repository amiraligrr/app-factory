package com.example.myapplication.ui.components

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.amiraligrr.arion.ARION
import com.amiraligrr.arion.ARIONIdentity
import com.amiraligrr.arion.ArionAd
import com.example.myapplication.BuildConfig
import com.example.myapplication.ui.theme.isDarkPalette
import org.json.JSONArray
import org.json.JSONObject

/** Public ARION web links derived from the configured API base URL. */
object ArionLinks {
    private fun webBase(): String {
        val base = BuildConfig.ARION_BASE_URL.trimEnd('/')
        return if (base.endsWith("/api/v1")) base.removeSuffix("/api/v1") else base.substringBefore("/api/v1")
    }

    val portal: String get() = "${webBase()}/portal/"
    val owner: String get() = "${webBase()}/owner/"
    val support: String get() = "${webBase()}/portal/support/"

    fun open(context: Context, url: String) {
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }
    }
}

/**
 * App-scoped, local-first ARION cloud sync helper.
 * Only works for signed-in ARION users; all failures are recoverable by the caller
 * and must never block or overwrite local storage.
 */
object ArionCloudSync {
    data class Change(
        val itemId: String,
        val data: JSONObject,
        val deleted: Boolean = false,
        val updatedAt: Long = System.currentTimeMillis(),
    )

    fun isAvailable(): Boolean = ARION.isInitialized() && ARIONIdentity.isSignedIn()

    fun syncRaw(payloadJson: String, callback: (Result<String>) -> Unit) {
        if (!isAvailable()) {
            callback(Result.failure(IllegalStateException("ARION sign-in is required for cloud sync")))
            return
        }
        runCatching { ARIONIdentity.syncCloud(payloadJson) { result -> callback(result) } }
            .onFailure { callback(Result.failure(it)) }
    }

    /**
     * Push local changes for one collection and pull server changes since [since].
     * Payload matches `POST /sdk/sync`: {"since": n, "changes": [...]}.
     */
    fun pushChanges(
        collection: String,
        changes: List<Change>,
        since: Long = 0L,
        callback: (Result<String>) -> Unit,
    ) {
        val payload = runCatching {
            val array = JSONArray()
            changes.forEach { change ->
                val item = JSONObject()
                    .put("collection", collection)
                    .put("item_id", change.itemId)
                    .put("deleted", change.deleted)
                    .put("updated_at", change.updatedAt)
                if (!change.deleted) item.put("data", change.data)
                array.put(item)
            }
            JSONObject().put("since", since).put("changes", array).toString()
        }.getOrElse {
            callback(Result.failure(it))
            return
        }
        syncRaw(payload, callback)
    }
}

/** Non-blocking maintenance notice driven by ARION Remote Config with safe defaults. */
@Composable
fun ArionMaintenanceNotice(modifier: Modifier = Modifier) {
    fun read(): Pair<Boolean, String> {
        if (!ARION.isInitialized()) return false to ""
        return runCatching { ARION.config.isMaintenanceMode() to ARION.config.maintenanceMessage() }
            .getOrDefault(false to "")
    }
    var info by remember { mutableStateOf(read()) }
    LaunchedEffect(Unit) {
        if (ARION.isInitialized()) {
            ARION.config.refresh { _ -> info = read() }
        }
    }
    if (!info.first) return
    GlassCard(modifier = modifier, padding = 16) {
        Text(
            text = "ARION در حال به‌روزرسانی است",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = info.second.ifBlank { "لطفاً کمی بعد دوباره تلاش کن." },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/**
 * Optional internal ARION ad slot (only renders when Remote Config routes the
 * placement to ARION and a campaign is available). Failure is silent.
 */
@Composable
fun ArionAdSlot(
    placement: String = "home_native",
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val dark = MaterialTheme.colorScheme.isDarkPalette()
    var ad by remember(placement) { mutableStateOf<ArionAd?>(null) }
    LaunchedEffect(placement) {
        if (!ARION.isInitialized()) return@LaunchedEffect
        if (ARION.modules()["ads"] == false || !ARION.config.getBool("ads_enabled", true)) return@LaunchedEffect
        val routing = ARION.config.getMap("ad_placements")
        val provider = routing?.get(placement) as? String
        if (provider != "arion") return@LaunchedEffect
        ARION.ads.load(placement) { result ->
            result.onSuccess { campaigns ->
                val first = campaigns.firstOrNull()
                ad = first
                if (first != null) runCatching { first.recordImpression() }
            }
        }
    }
    val current = ad ?: return
    GlassCard(
        modifier = modifier.clickable {
            runCatching { current.recordClick() }
            current.openUrl()?.let { url -> ArionLinks.open(context, url) }
        },
        padding = 14,
    ) {
        Text(
            text = if (dark) "پیشنهاد ARION" else "پیشنهاد ARION",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.primary,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = current.title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            maxLines = 2,
        )
        if (!current.description.isNullOrBlank()) {
            Spacer(Modifier.height(3.dp))
            Text(
                text = current.description ?: "",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
            )
        }
    }
}

/**
 * ARION support ticket form. Signed-in users can open a ticket directly in
 * ARION; guests can open the public support page in the browser.
 */
@Composable
fun ArionSupportCard(
    dark: Boolean,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var signedIn by remember { mutableStateOf(ARIONIdentity.isSignedIn()) }
    var subject by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    DisposableEffect(Unit) {
        val listener = ARIONIdentity.AuthListener { user ->
            signedIn = user != null
        }
        ARIONIdentity.addAuthListener(listener)
        onDispose { ARIONIdentity.removeAuthListener(listener) }
    }

    GlassCard(modifier = modifier, padding = 18) {
        Text(
            text = "پشتیبانی ARION",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = if (signedIn) {
                "مشکل یا پیشنهادت را برای تیم ARION بفرست؛ تیکت با حساب ARION تو ثبت می‌شود."
            } else {
                "برای ثبت تیکت داخل اپ ابتدا با حساب ARION وارد شو، یا از صفحهٔ پشتیبانی ARION استفاده کن."
            },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))
        if (signedIn) {
            OutlinedTextField(
                value = subject,
                onValueChange = { subject = it.take(120) },
                label = { Text("موضوع") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = androidx.compose.foundation.shape.RoundedCornerShape(14.dp),
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = description,
                onValueChange = { description = it.take(2000) },
                label = { Text("توضیحات") },
                minLines = 3,
                modifier = Modifier.fillMaxWidth(),
                shape = androidx.compose.foundation.shape.RoundedCornerShape(14.dp),
            )
            Spacer(Modifier.height(10.dp))
            GradientButton(
                label = if (busy) "در حال ارسال…" else "ارسال درخواست پشتیبانی",
                enabled = !busy && subject.isNotBlank() && description.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
                onClick = {
                    busy = true
                    message = null
                    ARIONIdentity.submitSupportTicket(subject.trim(), description.trim(), "normal") { result ->
                        busy = false
                        result.onSuccess { ticket ->
                            message = "درخواست ثبت شد · کد پیگیری: ${ticket.ticketNo}"
                            subject = ""
                            description = ""
                            runCatching {
                                ARION.track("feature_used", mapOf("feature" to "support_ticket"))
                                ARION.record(
                                    "app_action",
                                    mapOf("action" to "support_ticket_submitted", "target" to "arion_support"),
                                )
                            }
                        }.onFailure { error ->
                            message = error.message ?: "ارسال درخواست ممکن نشد."
                        }
                    }
                },
            )
            Spacer(Modifier.height(8.dp))
        }
        OutlinedButton(
            onClick = { ArionLinks.open(context, ArionLinks.support) },
            modifier = Modifier.fillMaxWidth(),
            shape = androidx.compose.foundation.shape.RoundedCornerShape(16.dp),
        ) {
            Text("باز کردن صفحهٔ پشتیبانی ARION")
        }
        if (!message.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = message ?: "",
                style = MaterialTheme.typography.labelSmall,
                color = if (dark) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/**
 * "Our other apps" catalog from ARION (`GET /api/v1/sdk/our-apps`).
 * Cached by the SDK for offline display; failures are silent.
 */
@Composable
fun ArionOurAppsCard(dark: Boolean, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var apps by remember { mutableStateOf(if (ARION.isInitialized()) ARION.apps.cached() else emptyList()) }
    var loading by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!ARION.isInitialized()) return@LaunchedEffect
        loading = true
        ARION.apps.getAll { result ->
            apps = result.getOrElse { apps }
            loading = false
        }
    }
    val others = apps.filter { !it.isSelf && (it.releaseStatus == null || it.releaseStatus != "hidden") }
    GlassCard(modifier = modifier, padding = 18) {
        Text(
            text = "اپ‌های دیگر ما",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "اپ‌های دیگر ساخته‌شده در اکوسیستم ARION",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(10.dp))
        when {
            loading && others.isEmpty() -> Text("در حال دریافت فهرست…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            others.isEmpty() -> Text("فعلاً اپ دیگری در کاتالوگ ARION نیست.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            else -> others.take(6).forEach { app ->
                Column(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    Text(text = app.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    val description = app.description
                    if (!description.isNullOrBlank()) {
                        Text(text = description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    val url = app.myketUrl ?: app.bazaarUrl ?: app.websiteUrl
                    if (!url.isNullOrBlank()) {
                        Spacer(Modifier.height(4.dp))
                        OutlinedButton(
                            onClick = {
                                runCatching { ARION.track("feature_used", mapOf("feature" to "our_apps")) }
                                ArionLinks.open(context, url)
                            },
                            shape = androidx.compose.foundation.shape.RoundedCornerShape(14.dp),
                        ) { Text("مشاهده") }
                    }
                }
            }
        }
    }
}


/**
 * Reserved, non-blocking Tapsell ad slot. Zone IDs and app key are injected into
 * BuildConfig from AppFactory after the Tapsell agent creates the app/zones.
 * Renders only when configured; never blocks app features.
 */
@Composable
fun TapsellAdSlot(
    placement: String = "home_native",
    modifier: Modifier = Modifier,
) {
    val appKey = BuildConfig.TAPSELL_APP_KEY
    val zoneId = when (placement) {
        "home_banner" -> BuildConfig.TAPSELL_BANNER_ZONE_ID
        "rewarded" -> BuildConfig.TAPSELL_REWARDED_ZONE_ID
        else -> BuildConfig.TAPSELL_NATIVE_ZONE_ID
    }
    if (appKey.isBlank() || zoneId.isBlank()) return
    GlassCard(modifier = modifier, padding = 14) {
        Text(
            text = "تبلیغات",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.primary,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "جایگاه تبلیغات تپسل آماده است",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
