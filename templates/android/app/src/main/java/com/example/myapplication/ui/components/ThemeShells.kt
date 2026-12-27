package com.example.myapplication.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.AddCircle
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.Circle
import androidx.compose.material.icons.rounded.DateRange
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.List
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ShoppingCart
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.Icon
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.myapplication.ui.theme.AppBrand
import com.example.myapplication.ui.theme.LuckyGlass
import com.example.myapplication.ui.theme.isDarkPalette

/**
 * Shared clean shell components (ThemeHeader, AppInfoHeader, glass animated ThemeNavBar,
 * inline ThemeActionHost). All generated apps use these for a consistent, centered,
 * polished Lucky Glass feel in dark or light mode.
 */

@Composable
fun ThemeHeader(
    title: String,
    subtitle: String? = null,
    dark: Boolean,
    onToggleTheme: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(text = subtitle, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        action?.invoke()
        Box(
            modifier = Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(Brush.linearGradient(listOf(scheme.primary.copy(alpha = 0.30f), scheme.secondary.copy(alpha = 0.14f))))
                .clickable { onToggleTheme(!dark) },
            contentAlignment = Alignment.Center,
        ) {
            Text(text = if (dark) "☀" else "☾", style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
fun AppInfoHeader(
    appName: String,
    version: String = "1.0",
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    Column(
        modifier = modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(
            painter = painterResource(com.example.myapplication.R.drawable.app_logo),
            contentDescription = appName,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(72.dp).clip(RoundedCornerShape(20.dp)),
        )
        Spacer(Modifier.height(8.dp))
        Text(text = appName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(2.dp))
        Text(text = "نسخهٔ $version", style = MaterialTheme.typography.labelSmall, color = scheme.onSurfaceVariant)
    }
}

private fun navIconFor(label: String, symbol: String): ImageVector {
    val text = "$label $symbol"
    return when {
        Regex("خانه|home|⌂", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Home
        Regex("تاریخچه|history", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.History
        Regex("تنظیمات|settings|⚙", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Settings
        Regex("نقشه|map", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Map
        Regex("فهرست|لیست|list|☰", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.List
        Regex("افزودن|جدید|add", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.AddCircle
        Regex("گزارش|آمار|نمودار|chart|report", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.BarChart
        Regex("پروفایل|حساب|profile|account", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Person
        Regex("خرید|فروشگاه|سبد|cart|shop", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.ShoppingCart
        Regex("علاقه|favorite|heart|قلب", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Favorite
        Regex("امتیاز|ستاره|star", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Star
        Regex("اعلان|پیام|notification|bell", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Notifications
        Regex("جستجو|search|🔍", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.Search
        Regex("مالی|هزینه|wallet|خرچ", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.AccountBalanceWallet
        Regex("تقویم|تاریخ|date|calendar", RegexOption.IGNORE_CASE).containsMatchIn(text) -> Icons.Rounded.DateRange
        else -> Icons.Rounded.Circle
    }
}

/**
 * Clean Lucky Glass bottom navigation: frosted glass dock with soft highlights,
 * evenly centered items, and a smoothly animated active pill + icon scale.
 */
@Composable
fun ThemeNavBar(
    items: List<Pair<String, String>>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val dark = scheme.isDarkPalette()
    val shape = RoundedCornerShape(26.dp)
    val glassTop = if (dark) LuckyGlass.GlassADark.copy(alpha = 0.94f) else LuckyGlass.GlassALight.copy(alpha = 0.96f)
    val glassBottom = if (dark) LuckyGlass.GlassBDark.copy(alpha = 0.94f) else LuckyGlass.GlassBLight.copy(alpha = 0.96f)
    val rim = if (dark) Color.White.copy(alpha = 0.14f) else Color.White.copy(alpha = 0.85f)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .shadow(20.dp, shape, ambientColor = scheme.primary.copy(alpha = 0.22f), spotColor = Color.Black.copy(alpha = 0.35f))
                .clip(shape)
                .background(Brush.verticalGradient(listOf(glassTop, glassBottom)))
                .border(1.dp, rim, shape)
                .border(1.dp, scheme.primary.copy(alpha = if (dark) 0.14f else 0.10f), shape),
        ) {
            // Soft top sheen inside the glass dock.
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(Brush.horizontalGradient(listOf(Color.Transparent, Color.White.copy(alpha = if (dark) 0.30f else 0.75f), Color.Transparent))),
            )
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                items.forEachIndexed { index, (label, symbol) ->
                    val active = index == selected
                    val progress by animateFloatAsState(
                        targetValue = if (active) 1f else 0f,
                        animationSpec = spring(dampingRatio = 0.72f, stiffness = 420f),
                        label = "nav-selected-$index",
                    )
                    val scale by animateFloatAsState(
                        targetValue = if (active) 1.06f else 1f,
                        animationSpec = spring(dampingRatio = 0.7f, stiffness = 480f),
                        label = "nav-scale-$index",
                    )
                    val tint by animateColorAsState(
                        targetValue = if (active) scheme.primary else scheme.onSurfaceVariant.copy(alpha = 0.82f),
                        animationSpec = tween(220),
                        label = "nav-tint-$index",
                    )
                    val pillShape = RoundedCornerShape(20.dp)
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .padding(horizontal = 2.dp)
                            .graphicsLayer {
                                scaleX = scale
                                scaleY = scale
                            }
                            .clip(pillShape)
                            .background(
                                Brush.verticalGradient(
                                    listOf(
                                        scheme.primary.copy(alpha = 0.24f * progress),
                                        scheme.secondary.copy(alpha = 0.10f * progress),
                                    ),
                                ),
                            )
                            .border(
                                1.dp,
                                scheme.primary.copy(alpha = 0.42f * progress),
                                pillShape,
                            )
                            .clickable { onSelect(index) }
                            .padding(vertical = 7.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            Icon(
                                imageVector = navIconFor(label, symbol),
                                contentDescription = label,
                                tint = tint,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = label,
                                style = MaterialTheme.typography.labelSmall,
                                color = tint,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Normal,
                                maxLines = 1,
                                softWrap = false,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ThemeActionHost(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    GradientButton(label = label, onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth())
}
