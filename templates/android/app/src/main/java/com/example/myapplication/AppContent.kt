package com.example.myapplication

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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.amiraligrr.arion.ARION
import com.example.myapplication.ui.components.AppOnboarding
import com.example.myapplication.ui.components.ArionAccountCard
import com.example.myapplication.ui.components.ArionAdSlot
import com.example.myapplication.ui.components.ArionMaintenanceNotice
import com.example.myapplication.ui.components.ArionOurAppsCard
import com.example.myapplication.ui.components.ArionSupportCard
import com.example.myapplication.ui.components.TapsellAdSlot
import com.example.myapplication.ui.components.AppInfoHeader
import com.example.myapplication.ui.components.GlassCard
import com.example.myapplication.ui.components.OnboardingStep
import com.example.myapplication.ui.components.ScreenBackground
import com.example.myapplication.ui.components.SectionHeading
import com.example.myapplication.ui.components.StatTile
import com.example.myapplication.ui.components.ThemeActionHost
import com.example.myapplication.ui.components.ThemeHeader
import com.example.myapplication.ui.components.ThemeNavBar
import com.example.myapplication.ui.theme.AppBrand
import com.example.myapplication.ui.theme.OnboardingPreference

/**
 * STARTER_PREVIEW — replace this placeholder surface with the real product
 * described in BUILD_SPEC.md + DESIGN_DNA.md. Keep this app's ThemeShell
 * structure (ThemeHeader style, ThemeNavBar style, ThemeActionHost placement,
 * background motif, card style) and remove every STARTER_PREVIEW string.
 */
@Composable
fun AppContent(
    dark: Boolean,
    onToggleTheme: (Boolean) -> Unit,
) {
    val appName = stringResource(R.string.app_name)
    val tagline = stringResource(R.string.app_tagline)
    val context = LocalContext.current
    var showOnboarding by remember { mutableStateOf(!OnboardingPreference.loadSeen(context)) }
    var selectedTab by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        runCatching {
            if (ARION.isInitialized()) {
                ARION.screen("home")
                ARION.track("screen_view", mapOf("screen" to "home"))
                ARION.record(
                    "app_action",
                    mapOf("action" to "app_open", "target" to "home", "metadata" to mapOf("source" to "startup")),
                )
            }
        }
    }

    if (showOnboarding) {
        AppOnboarding(
            appName = appName,
            tagline = tagline,
            steps = listOf(
                OnboardingStep("👋", "$appName چیست؟", tagline.ifBlank { "یک اپ فارسی، آفلاین و ساده برای کارهای روزمره." }),
                OnboardingStep("✨", "در چند ثانیه شروع کن", "دکمهٔ اصلی همین صفحه تو را مستقیم به کار اصلی می‌رساند؛ اطلاعات روی همین گوشی ذخیره می‌شود."),
                OnboardingStep("🔒", "آفلاین و خصوصی", "برای استفادهٔ اصلی نه حساب کاربری لازم است و نه اینترنت. ورود با ARION کاملاً اختیاری است."),
            ),
            dark = dark,
            onFinished = {
                OnboardingPreference.markSeen(context)
                showOnboarding = false
            },
        )
        return
    }

    val navItems = listOf("خانه" to "⌂", "فهرست" to "☰", "تنظیمات" to "⚙")
    val navInline = false

    ScreenBackground {
        Box(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = if (navInline) 32.dp else 104.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                ThemeHeader(title = appName, subtitle = tagline, dark = dark, onToggleTheme = onToggleTheme)
                if (navInline) {
                    ThemeNavBar(items = navItems, selected = selectedTab, onSelect = { selectedTab = it })
                }
                ArionMaintenanceNotice()
                ThemeActionHost(label = "اقدام اصلی", onClick = {}, modifier = Modifier.fillMaxWidth())
                GlassCard(padding = 20) {
                    SectionHeading(
                        eyebrow = "خوش آمدی",
                        title = "STARTER_PREVIEW",
                        subtitle = "این صفحهٔ پیش‌نمایش است؛ عامل ساخت آن را با محصول واقعی، دادهٔ واقعی و طراحی ساده و تمیز جایگزین می‌کند.",
                    )
                }
                ArionAdSlot(placement = "home_native")
                TapsellAdSlot(placement = "home_native")
                if (selectedTab == 2) {
                    AppInfoHeader(appName = appName)
                    Text(
                        text = "ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    ArionAccountCard(dark = dark)
                    ArionOurAppsCard(dark = dark)
                    ArionSupportCard(dark = dark)
                }
            }
            if (!navInline) {
                ThemeNavBar(
                    items = navItems,
                    selected = selectedTab,
                    onSelect = { selectedTab = it },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding(),
                )
            }
        }
    }
}
