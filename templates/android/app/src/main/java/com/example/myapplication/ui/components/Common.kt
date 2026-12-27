package com.example.myapplication.ui.components

import android.content.Context
import android.content.ContextWrapper
import android.provider.Settings
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.example.myapplication.ui.theme.AppBrand
import com.example.myapplication.ui.theme.LuckyGlass
import com.example.myapplication.ui.theme.isDarkPalette

@Composable
fun motionEnabled(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }.getOrDefault(true)
    }
}

/**
 * Lucky Glass background: deep base + violet/cyan/aurora radial glows and two
 * slowly drifting orbs. Motion is disabled automatically when system
 * animations are turned off.
 */
@Composable
fun ScreenBackground(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val dark = MaterialTheme.colorScheme.isDarkPalette()
    val scheme = MaterialTheme.colorScheme
    val motion = motionEnabled()
    val transition = rememberInfiniteTransition(label = "brand-atmosphere")
    val drift by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(if (motion) 20000 else 1, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "drift",
    )
    val primary = scheme.primary
    val secondary = scheme.secondary
    val tertiary = scheme.tertiary
    val glow1 = primary.copy(alpha = if (dark) 0.30f else 0.16f)
    val glow2 = secondary.copy(alpha = if (dark) 0.20f else 0.12f)
    val glow3 = tertiary.copy(alpha = if (dark) 0.22f else 0.12f)
    val motif = AppBrand.MOTIF

    CompositionLocalProvider(LocalContentColor provides scheme.onBackground) {
        Box(
            modifier = modifier
                .fillMaxSize()
                .background(scheme.background)
                .drawBehind {
                    // Shared soft aura base (kept subtle so the motif stays readable).
                    val baseRadius = size.width * 0.95f
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(glow1.copy(alpha = glow1.alpha * 0.8f), Color.Transparent),
                            center = Offset(size.width * 0.10f, -size.height * 0.04f),
                            radius = baseRadius,
                        ),
                        radius = baseRadius,
                        center = Offset(size.width * 0.10f, -size.height * 0.04f),
                    )
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(glow2.copy(alpha = glow2.alpha * 0.8f), Color.Transparent),
                            center = Offset(size.width * 1.02f, size.height * 0.04f),
                            radius = baseRadius * 0.85f,
                        ),
                        radius = baseRadius * 0.85f,
                        center = Offset(size.width * 1.02f, size.height * 0.04f),
                    )

                    // Clean, subtle atmosphere: soft brand glows + one gentle accent orb.
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(glow3.copy(alpha = glow3.alpha * 0.7f), Color.Transparent),
                            center = Offset(size.width * 0.5f, size.height * 1.04f),
                            radius = baseRadius,
                        ),
                        radius = baseRadius,
                        center = Offset(size.width * 0.5f, size.height * 1.04f),
                    )
                    val orbRadius = size.minDimension * 0.46f
                    val dx = if (motion) (drift - 0.5f) * size.width * 0.06f else 0f
                    val dy = if (motion) (drift - 0.5f) * size.height * 0.04f else 0f
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(glow1.copy(alpha = glow1.alpha * 0.42f), Color.Transparent),
                            center = Offset(size.width * 0.72f + dx, size.height * 0.24f + dy),
                            radius = orbRadius,
                        ),
                        radius = orbRadius,
                        center = Offset(size.width * 0.72f + dx, size.height * 0.24f + dy),
                    )
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(glow2.copy(alpha = glow2.alpha * 0.38f), Color.Transparent),
                            center = Offset(size.width * 0.20f - dx, size.height * 0.78f - dy),
                            radius = orbRadius * 0.9f,
                        ),
                        radius = orbRadius * 0.9f,
                        center = Offset(size.width * 0.20f - dx, size.height * 0.78f - dy),
                    )
                },
            content = content,
        )
    }
}

/** Frosted glass surface with thin border, top highlight and soft shadow. */
@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    padding: Int = 16,
    radius: Dp = AppBrand.CardRadius,
    content: @Composable ColumnScope.() -> Unit,
) {
    val dark = MaterialTheme.colorScheme.isDarkPalette()
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(radius)
    val highlight = if (dark) LuckyGlass.GlassHighlightDark else LuckyGlass.GlassHighlightLight
    val glassA = if (dark) LuckyGlass.GlassADark else LuckyGlass.GlassALight
    val glassB = if (dark) LuckyGlass.GlassBDark else LuckyGlass.GlassBLight
    val borderColor = if (dark) LuckyGlass.GlassBorderDark else LuckyGlass.GlassBorderLight
    val shadowColor = if (dark) Color(0xFF000000) else Color(0xFF1E2340)
    val elevation = if (dark) 22.dp else 14.dp
    val brush = Brush.linearGradient(
        colorStops = arrayOf(
            0f to highlight,
            0.30f to highlight.copy(alpha = 0.08f),
            0.38f to glassA,
            1f to glassB,
        ),
        start = Offset.Zero,
        end = Offset(1100f, 1100f),
    )
    Box(
        modifier = modifier
            .fillMaxWidth()
            .shadow(
                elevation = elevation,
                shape = shape,
                ambientColor = shadowColor.copy(alpha = if (dark) 0.55f else 0.16f),
                spotColor = scheme.primary.copy(alpha = if (dark) 0.24f else 0.10f),
            )
            .clip(shape)
            .background(brush)
            .border(1.dp, borderColor, shape)
            .padding(padding.dp),
    ) {
        CompositionLocalProvider(LocalContentColor provides scheme.onSurface) {
            Column(content = content)
        }
    }
}

@Composable
fun SectionHeading(
    eyebrow: String,
    title: String,
    subtitle: String? = null,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Text(
            text = eyebrow.uppercase(),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.primary,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(4.dp))
        Text(text = title, style = MaterialTheme.typography.headlineSmall)
        if (!subtitle.isNullOrBlank()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
fun ScreenHeader(
    title: String,
    subtitle: String? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.headlineSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Spacer(Modifier.height(3.dp))
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        trailing?.invoke()
    }
}

/** Primary CTA: violet gradient, violet glow, press scale and periodic white sheen. */
@Composable
fun GradientButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val motion = motionEnabled()
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.955f else 1f, label = "press-scale")
    val transition = rememberInfiniteTransition(label = "cta-sheen")
    val sheen by transition.animateFloat(
        initialValue = -0.45f,
        targetValue = 1.45f,
        animationSpec = infiniteRepeatable(
            animation = tween(if (motion) 5600 else 1, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "sheen",
    )
    val shape = RoundedCornerShape(18.dp)
    val gradient = Brush.linearGradient(
        colors = listOf(LuckyGlass.CtaStart, LuckyGlass.CtaMid, LuckyGlass.CtaEnd),
        start = Offset.Zero,
        end = Offset(900f, 500f),
    )
    Box(
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.45f
            }
            .shadow(
                elevation = 20.dp,
                shape = shape,
                ambientColor = Color(0xFF6D28D9).copy(alpha = 0.55f),
                spotColor = Color(0xFF6D28D9).copy(alpha = 0.72f),
            )
            .heightIn(min = 54.dp)
            .clip(shape)
            .background(gradient)
            .border(1.dp, Color.White.copy(alpha = 0.22f), shape)
            .clickable(
                enabled = enabled,
                interactionSource = interaction,
                indication = null,
                onClick = onClick,
            ),
    ) {
        // Sheen sweep clipped to the button shape.
        Canvas(modifier = Modifier.matchParentSize()) {
            if (!enabled) return@Canvas
            val x = size.width * sheen
            drawRect(
                brush = Brush.linearGradient(
                    colors = listOf(Color.Transparent, Color.White.copy(alpha = 0.34f), Color.White.copy(alpha = 0.08f), Color.Transparent),
                    start = Offset(x, 0f),
                    end = Offset(x + size.width * 0.28f, size.height * 0.55f),
                ),
            )
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 54.dp)
                .padding(horizontal = 20.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@Composable
fun SoftChip(
    label: String,
    selected: Boolean = false,
    onClick: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(999.dp)
    val fill = if (selected) {
        Brush.linearGradient(listOf(LuckyGlass.AccentBrand.copy(alpha = 0.34f), LuckyGlass.Accent2Dark.copy(alpha = 0.16f)))
    } else {
        SolidColor(scheme.surfaceVariant.copy(alpha = 0.66f))
    }
    Box(
        modifier = Modifier
            .clip(shape)
            .background(fill)
            .border(1.dp, if (selected) scheme.primary.copy(alpha = 0.62f) else scheme.outline, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = if (selected) scheme.onBackground else scheme.onSurfaceVariant,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
        )
    }
}

@Composable
fun StatTile(
    value: String,
    label: String,
    modifier: Modifier = Modifier,
) {
    val scheme = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(18.dp)
    Box(
        modifier = modifier
            .clip(shape)
            .background(scheme.surfaceVariant.copy(alpha = 0.62f))
            .border(1.dp, scheme.outline, shape)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = value,
                style = MaterialTheme.typography.titleLarge,
                color = scheme.primary,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = scheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
    }
}

@Composable
fun EmptyState(
    symbol: String,
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .size(64.dp)
                .clip(CircleShape)
                .background(
                    Brush.radialGradient(
                        listOf(LuckyGlass.AccentBrand.copy(alpha = 0.38f), LuckyGlass.Accent2Dark.copy(alpha = 0.14f)),
                    ),
                )
                .border(1.dp, MaterialTheme.colorScheme.outline, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(text = symbol, style = MaterialTheme.typography.headlineMedium)
        }
        Spacer(Modifier.height(14.dp))
        Text(text = title, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(5.dp))
        Text(
            text = body,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(14.dp))
            GradientButton(label = actionLabel, onClick = onAction, modifier = Modifier.fillMaxWidth())
        }
    }
}

internal tailrec fun Context.findActivity(): android.app.Activity? = when (this) {
    is android.app.Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

