package com.example.myapplication.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance

private val DarkScheme = darkColorScheme(
    primary = LuckyGlass.AccentDark,
    onPrimary = LuckyGlass.White,
    primaryContainer = Color(0xFF2A1F45),
    onPrimaryContainer = LuckyGlass.InkDark,
    secondary = LuckyGlass.Accent2Dark,
    onSecondary = Color(0xFF04202A),
    secondaryContainer = Color(0xFF10313D),
    onSecondaryContainer = Color(0xFFC9F8FF),
    tertiary = LuckyGlass.AccentLight,
    onTertiary = Color(0xFF24113A),
    background = LuckyGlass.BgDark,
    onBackground = LuckyGlass.InkDark,
    surface = LuckyGlass.SurfaceDark,
    onSurface = LuckyGlass.InkDark,
    surfaceVariant = LuckyGlass.Surface2Dark,
    onSurfaceVariant = LuckyGlass.MutedDark,
    outline = Color(0x1AF5F5FA),       // rgba(245,245,250,0.10)
    outlineVariant = Color(0x12F5F5FA), // rgba(245,245,250,0.07)
    error = LuckyGlass.DangerDark,
    onError = Color(0xFF2B0707),
)

private val LightScheme = lightColorScheme(
    primary = LuckyGlass.AccentLightTheme,
    onPrimary = LuckyGlass.White,
    primaryContainer = Color(0xFFEDE7FF),
    onPrimaryContainer = Color(0xFF241455),
    secondary = LuckyGlass.Accent2LightTheme,
    onSecondary = LuckyGlass.White,
    secondaryContainer = Color(0xFFD9F6FD),
    onSecondaryContainer = Color(0xFF00303D),
    tertiary = Color(0xFFA855F7),
    onTertiary = LuckyGlass.White,
    background = LuckyGlass.BgLight,
    onBackground = LuckyGlass.InkLight,
    surface = LuckyGlass.SurfaceLight,
    onSurface = LuckyGlass.InkLight,
    surfaceVariant = LuckyGlass.Surface2Light,
    onSurfaceVariant = LuckyGlass.MutedLight,
    outline = Color(0x24181827),       // rgba(24,24,39,0.14)
    outlineVariant = Color(0x12181827), // rgba(24,24,39,0.07)
    error = LuckyGlass.DangerLight,
    onError = LuckyGlass.White,
)

/**
 * Single theme entry point for every generated app.
 * The brand palette is deliberate and never replaced by dynamic wallpaper colours.
 * Pass the persisted [darkTheme] preference from ThemePreference.
 */
@Composable
fun MyApplicationTheme(
    darkTheme: Boolean = true,
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    @Suppress("UNUSED_VARIABLE")
    val ignoreDynamicColor = dynamicColor
    val colors = if (darkTheme) DarkScheme else LightScheme
    CompositionLocalProvider(LocalContentColor provides colors.onBackground) {
        MaterialTheme(
            colorScheme = colors,
            typography = Typography,
            shapes = AppShapes,
            content = content,
        )
    }
}


/** True when the active Material color scheme is the dark Lucky Glass palette. */
@Composable
fun ColorScheme.isDarkPalette(): Boolean = background.luminance() < 0.5f
