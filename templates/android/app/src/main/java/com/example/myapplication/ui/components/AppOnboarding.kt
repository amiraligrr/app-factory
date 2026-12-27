package com.example.myapplication.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.layout.width
import com.amiraligrr.arion.ARION
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.example.myapplication.R
import com.example.myapplication.ui.theme.LuckyGlass

data class OnboardingStep(
    val symbol: String,
    val title: String,
    val body: String,
)

/**
 * First-run onboarding required in every generated app. It explains what the
 * app is, who it helps and how to finish the core job in a few guided steps.
 * Shown once; the "seen" flag is stored locally.
 */
@Composable
fun AppOnboarding(
    appName: String,
    tagline: String,
    steps: List<OnboardingStep>,
    dark: Boolean,
    onFinished: () -> Unit,
) {
    val safeSteps = steps.ifEmpty {
        listOf(
            OnboardingStep("👋", "به $appName خوش آمدی", tagline.ifBlank { "یک اپ فارسی، آفلاین و ساده برای کارهای روزمره." }),
            OnboardingStep("✨", "چه کاری برایت انجام می‌دهد؟", "همه‌چیز در چند لمس ساده؛ بدون حساب اجباری و بدون اینترنت."),
        )
    }
    var index by rememberSaveable { mutableIntStateOf(0) }
    val step = safeSteps[index.coerceIn(0, safeSteps.lastIndex)]
    val scheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    var arionBusy by remember { mutableStateOf(false) }
    var arionNotice by remember { mutableStateOf<String?>(null) }
    var arionError by remember { mutableStateOf(false) }

    ScreenBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 22.dp, vertical = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (index == safeSteps.lastIndex) "" else "رد کردن",
                    style = MaterialTheme.typography.labelMedium,
                    color = scheme.onSurfaceVariant,
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { onFinished() }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                )
                Text(
                    text = "${index + 1} از ${safeSteps.size}",
                    style = MaterialTheme.typography.labelSmall,
                    color = scheme.primary,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.weight(1f))
            Box(
                modifier = Modifier
                    .size(92.dp)
                    .clip(RoundedCornerShape(28.dp))
                    .background(Brush.linearGradient(listOf(LuckyGlass.AccentBrand.copy(alpha = 0.34f), LuckyGlass.Accent2Dark.copy(alpha = 0.14f))))
                    .border(1.dp, scheme.outline, RoundedCornerShape(28.dp))
                    .padding(8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painter = painterResource(R.drawable.app_logo),
                    contentDescription = appName,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(22.dp)),
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                text = appName,
                style = MaterialTheme.typography.titleLarge,
                textAlign = TextAlign.Center,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(14.dp))
            GlassCard(padding = 20) {
                Text(
                    text = step.symbol,
                    style = MaterialTheme.typography.headlineLarge,
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = step.title,
                    style = MaterialTheme.typography.titleMedium,
                    textAlign = TextAlign.Center,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = step.body,
                    style = MaterialTheme.typography.bodyMedium,
                    color = scheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Spacer(Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                safeSteps.indices.forEach { i ->
                    Box(
                        modifier = Modifier
                            .size(if (i == index) 22.dp else 8.dp, 8.dp)
                            .clip(CircleShape)
                            .background(if (i == index) scheme.primary else scheme.outline),
                    )
                }
            }
            Spacer(Modifier.weight(1f))
            if (!arionNotice.isNullOrBlank()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 10.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background((if (arionError) scheme.error else scheme.primary).copy(alpha = 0.12f))
                        .border(1.dp, (if (arionError) scheme.error else scheme.primary).copy(alpha = 0.30f), RoundedCornerShape(14.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    Text(
                        text = arionNotice ?: "",
                        style = MaterialTheme.typography.bodySmall,
                        color = if (arionError) scheme.error else scheme.onSurface,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            GradientButton(
                label = if (index == safeSteps.lastIndex) "شروع کنیم" else "بعدی",
                onClick = {
                    if (index == safeSteps.lastIndex) onFinished() else index += 1
                },
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))
            OutlinedButton(
                onClick = {
                    if (arionBusy) return@OutlinedButton
                    arionBusy = true
                    arionNotice = null
                    arionError = false
                    val started = launchArionLogin(
                        context = context,
                        onSuccess = {
                            arionBusy = false
                            runCatching { if (ARION.isInitialized()) ARION.track("feature_used", mapOf("feature" to "arion_login_onboarding")) }
                            onFinished()
                        },
                        onError = { message ->
                            arionBusy = false
                            arionError = true
                            arionNotice = message
                        },
                    )
                    if (!started) {
                        arionBusy = false
                        arionError = true
                        arionNotice = "ورود با ARION در این صفحه ممکن نیست؛ می‌توانی بعداً از تنظیمات وارد شوی."
                    }
                },
                enabled = !arionBusy,
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Image(
                    painter = painterResource(R.drawable.arion_logo),
                    contentDescription = "ARION",
                    modifier = Modifier.size(22.dp),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = if (arionBusy) "در حال باز کردن ورود ARION…" else "ورود با ARION",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = "ورود با ARION اختیاری است؛ اپ بدون حساب هم کامل کار می‌کند.",
                style = MaterialTheme.typography.labelSmall,
                color = scheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
        }
    }
}
