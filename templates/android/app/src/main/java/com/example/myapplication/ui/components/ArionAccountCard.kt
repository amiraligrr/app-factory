package com.example.myapplication.ui.components

import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.BorderStroke
import com.example.myapplication.ArionOAuthActivity
import androidx.compose.ui.viewinterop.AndroidView
import com.amiraligrr.arion.ARION
import com.amiraligrr.arion.ARIONIdentity
import com.amiraligrr.arion.ArionUser
import com.amiraligrr.arion.branding.ARIONBrandingView
import com.example.myapplication.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

/** Official expansion used by ARION branding: ARION (Amiraligrr Resource & Intelligence Operations Network). */
/**
 * Official ARION branding (logo + "Powered by ARION" + wordmark) rendered with
 * the SDK's ARIONBrandingView so the mandatory attribution stays exact.
 */
/**
 * Starts the official in-app WebView ARION OAuth flow. Works from onboarding
 * and settings; the result is delivered back to [onSuccess]/[onError].
 */
fun launchArionLogin(
    context: Context,
    onSuccess: (ArionUser) -> Unit,
    onError: (String) -> Unit,
): Boolean {
    val activity = context.findActivity() ?: return false
    val launcher = ARIONIdentity.BrowserLauncher { act, url ->
        runCatching {
            act.startActivity(
                Intent(act, ArionOAuthActivity::class.java)
                    .putExtra(ArionOAuthActivity.EXTRA_URL, url),
            )
            true
        }.getOrDefault(false)
    }
    ARIONIdentity.loginWithLauncher(activity, launcher) { result ->
        result.onSuccess { onSuccess(it) }.onFailure { onError(it.message ?: "ورود با ARION انجام نشد.") }
    }
    return true
}

@Composable
fun ArionBrand(
    dark: Boolean,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    Column(
        modifier = modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(
            painter = androidx.compose.ui.res.painterResource(com.example.myapplication.R.drawable.arion_logo),
            contentDescription = "ARION logo",
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)),
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = "Powered by ARION",
            style = MaterialTheme.typography.labelMedium,
            color = scheme.onSurface,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            softWrap = false,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = "ARION (Amiraligrr Resource & Intelligence Operations Network)",
            style = MaterialTheme.typography.labelSmall,
            color = scheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

/** Resolve relative ARION avatar paths (e.g. /uploads/a.png) against the ARION host. */
private fun absoluteAvatarUrl(raw: String?): String? {
    val value = raw?.trim().orEmpty()
    if (value.isEmpty()) return null
    return when {
        value.startsWith("http://", ignoreCase = true) || value.startsWith("https://", ignoreCase = true) -> value
        value.startsWith("//") -> "https:$value"
        value.startsWith("/") -> {
            val base = BuildConfig.ARION_BASE_URL.trimEnd('/')
            val origin = if (base.endsWith("/api/v1")) base.removeSuffix("/api/v1") else base.substringBefore("/api/v1")
            origin + value
        }
        else -> value
    }
}

@Composable
private fun rememberAvatar(url: String?): ImageBitmap? {
    val resolved = remember(url) { absoluteAvatarUrl(url) }
    var bitmap by remember(resolved) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(resolved) {
        if (resolved.isNullOrBlank()) {
            bitmap = null
            return@LaunchedEffect
        }
        bitmap = withContext(Dispatchers.IO) {
            runCatching {
                val connection = (URL(resolved).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    instanceFollowRedirects = true
                    setRequestProperty("Accept", "image/*")
                }
                try {
                    if (connection.responseCode in 200..299) {
                        connection.inputStream.use { stream ->
                            BitmapFactory.decodeStream(stream)?.asImageBitmap()
                        }
                    } else {
                        null
                    }
                } finally {
                    connection.disconnect()
                }
            }.getOrNull()
        }
    }
    return bitmap
}

/**
 * Login with ARION + official branding + account shortcuts. Include this in
 * the Settings/About screen of every generated app. The host app stays fully
 * usable offline and without an ARION account.
 */
@Composable
fun ArionAccountCard(
    dark: Boolean,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var user by remember { mutableStateOf(if (ARIONIdentity.isSignedIn()) ARIONIdentity.currentUser() else null) }
    var message by remember { mutableStateOf<String?>(null) }
    var messageIsError by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var points by remember { mutableStateOf<Int?>(null) }

    DisposableEffect(Unit) {
        val listener = ARIONIdentity.AuthListener { updated ->
            user = updated
            busy = false
            message = null
            if (updated == null) points = null
        }
        ARIONIdentity.addAuthListener(listener)
        onDispose { ARIONIdentity.removeAuthListener(listener) }
    }

    LaunchedEffect(user?.subject) {
        if (user != null) {
            ARIONIdentity.getPoints { result ->
                points = result.getOrNull()?.balance
            }
        }
    }

    val avatar = rememberAvatar(user?.pictureUrl)

    GlassCard(modifier = modifier, padding = 18) {
        Text(
            text = "حساب ARION",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = "با حساب ARION وارد شو تا پروفایل و دستاوردهایت در اپ‌های متصل همراهت باشد.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))

        val signedIn = user != null
        if (signedIn) {
            val current = user as ArionUser
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.18f))
                        .border(1.dp, MaterialTheme.colorScheme.outline, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    if (avatar != null) {
                        Image(
                            bitmap = avatar,
                            contentDescription = "آواتار ARION",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.size(48.dp),
                        )
                    } else {
                        Text(
                            text = (current.displayName ?: current.username ?: "A").take(1),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }
                Spacer(Modifier.size(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = current.displayName ?: current.username ?: "کاربر ARION",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                    )
                    if (!current.username.isNullOrBlank()) {
                        Text(
                            text = "@${current.username}",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    if (current.isAdmin) {
                        Text(
                            text = "مدیر ARION",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.secondary,
                            fontWeight = FontWeight.Bold,
                        )
                    } else if (points != null) {
                        Text(
                            text = "امتیاز ARION: ${points}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            OutlinedButton(
                onClick = { ArionLinks.open(context, ArionLinks.portal) },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(16.dp),
            ) { Text("پروندهٔ من در ARION") }
            if (current.isAdmin) {
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { ArionLinks.open(context, ArionLinks.owner) },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    shape = RoundedCornerShape(16.dp),
                ) { Text("پنل مدیریت ARION") }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = {
                    busy = true
                    ARIONIdentity.logout {
                        user = null
                        points = null
                        busy = false
                        messageIsError = false
                        message = "از حساب ARION خارج شدی."
                    }
                },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(16.dp),
            ) { Text("خروج از حساب ARION") }
        } else {
            GradientButton(
                label = if (busy) "در حال باز کردن ورود ARION…" else "ورود با ARION",
                onClick = {
                    val activity = context.findActivity()
                    if (activity == null) {
                        message = "ورود با ARION در این صفحه ممکن نیست."
                    } else {
                        busy = true
                        message = null
                        messageIsError = false
                        val launcher = ARIONIdentity.BrowserLauncher { act, url ->
                            runCatching {
                                act.startActivity(
                                    Intent(act, ArionOAuthActivity::class.java)
                                        .putExtra(ArionOAuthActivity.EXTRA_URL, url),
                                )
                                true
                            }.getOrDefault(false)
                        }
                        ARIONIdentity.loginWithLauncher(activity, launcher) { result ->
                            busy = false
                            result.onSuccess { signed ->
                                user = signed
                                messageIsError = false
                                message = null
                                runCatching {
                                    ARION.track("feature_used", mapOf("feature" to "arion_login"))
                                }
                            }.onFailure { error ->
                                messageIsError = true
                                message = error.message ?: "ورود با ARION انجام نشد."
                            }
                        }
                    }
                },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (!message.isNullOrBlank()) {
            Spacer(Modifier.height(10.dp))
            val errorColor = MaterialTheme.colorScheme.error
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background((if (messageIsError) errorColor else MaterialTheme.colorScheme.primary).copy(alpha = 0.12f))
                    .border(1.dp, (if (messageIsError) errorColor else MaterialTheme.colorScheme.primary).copy(alpha = 0.28f), RoundedCornerShape(14.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Text(
                    text = message ?: "",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (messageIsError) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Start,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        ArionBrand(dark = dark)
    }
}
