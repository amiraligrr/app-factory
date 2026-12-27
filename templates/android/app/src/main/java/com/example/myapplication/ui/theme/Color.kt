package com.example.myapplication.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * Lucky Glass / Aurora Violet-Cyan
 * The shared ARION/AppFactory design language for every generated app.
 * Dark is the default; light is an independent, softer palette (not an inverse).
 */
object LuckyGlass {
    const val NAME = "Lucky Glass"

    // Dark palette
    val BgDark = Color(0xFF090B14)
    val SurfaceDark = Color(0xFF171A2B)
    val Surface2Dark = Color(0xFF202438)
    val InkDark = Color(0xFFF5F5FA)
    val InkSoftDark = Color(0xFFD3D3E4)
    val MutedDark = Color(0xFF9292AC)
    val FaintDark = Color(0xFF6D6D88)
    val AccentDark = Color(AppBrand.ACCENT)
    val Accent2Dark = Color(AppBrand.SECONDARY)
    val AccentBrand = Color(AppBrand.PRIMARY)
    val AccentLight = Color(AppBrand.ACCENT)
    val SuccessDark = Color(0xFF34D399)
    val DangerDark = Color(0xFFFF6B6B)
    val WarningDark = Color(0xFFFBBF24)

    // Light palette
    val BgLight = Color(0xFFF7F8FC)
    val SurfaceLight = Color(0xFFFFFFFF)
    val Surface2Light = Color(0xFFEEF0F8)
    val InkLight = Color(0xFF181827)
    val InkSoftLight = Color(0xFF44445C)
    val MutedLight = Color(0xFF73738A)
    val FaintLight = Color(0xFFA3A3B8)
    val AccentLightTheme = Color(AppBrand.PRIMARY_LIGHT)
    val Accent2LightTheme = Color(AppBrand.SECONDARY_LIGHT)
    val SuccessLight = Color(0xFF16A36A)
    val DangerLight = Color(0xFFD92D20)
    val WarningLight = Color(0xFFD97706)

    // Gradient stops
    val CtaStart = Color(AppBrand.PRIMARY)
    val CtaMid = Color(AppBrand.ACCENT)
    val CtaEnd = Color(AppBrand.PRIMARY_DEEP)
    val ProgressMid = Color(0xFFC084FC)
    val ProgressEnd = Color(0xFF00D9FF)

    val White = Color(0xFFFFFFFF)

    // Translucent glass tokens
    val GlassADark = Color(0xDB222740)   // rgba(34,39,64,0.86)
    val GlassBDark = Color(0xCC111424)   // rgba(17,20,36,0.80)
    val GlassBorderDark = Color(0x21FFFFFF) // rgba(255,255,255,0.13)
    val GlassHighlightDark = Color(0x2BFFFFFF) // rgba(255,255,255,0.17)
    val GlassALight = Color(0xE0FFFFFF)  // rgba(255,255,255,0.88)
    val GlassBLight = Color(0xBDF4F6FD)  // rgba(244,246,253,0.74)
    val GlassBorderLight = Color(0xC7FFFFFF) // rgba(255,255,255,0.78)
    val GlassHighlightLight = Color(0xE6FFFFFF) // rgba(255,255,255,0.9)
}
