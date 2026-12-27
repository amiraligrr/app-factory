package com.example.myapplication.ui.theme

import androidx.compose.ui.unit.dp

/**
 * Per-app Brand DNA inside the shared Lucky Glass design language.
 * AppFactory's scaffold replaces the values below for every app (unique accent
 * palette, background motif, card personality and layout direction) so apps
 * feel purpose-built instead of sharing one template look.
 */
object AppBrand {
    const val DESIGN_NAME = "Lucky Glass"
    const val MOOD = "آرام، شیشه‌ای و پریمیوم"

    // Primary / secondary accents (ARGB). Kept in MaterialTheme as well.
    const val PRIMARY = 0xFF8B5CF6
    const val PRIMARY_DEEP = 0xFF6D28D9
    const val ACCENT = 0xFFA855F7
    const val SECONDARY = 0xFF00D9FF
    const val PRIMARY_LIGHT = 0xFF8B5CF6
    const val SECONDARY_LIGHT = 0xFF00BFEA

    const val THEME_ID = "dark-glass"
    const val DEFAULT_DARK = true

    // One of: aurora, waves, mesh, orbs, beams, topo, grid, horizon.
    const val MOTIF = "aurora"
    // One of: glass, tinted, outlined, elevated.
    const val CARD_STYLE = "glass"
    // One of: editorial, bento, spotlight, compact, split, timeline, dashboard, magazine, minimal, carousel, story, stack.
    const val LAYOUT = "editorial"
    // One of: bottom_dock, floating_pill, top_tabs, segmented, text_tabs, rail.
    const val NAV_STYLE = "bottom_dock"
    // One of: hero, bottom_bar, fab, center, top_action, dock.
    const val ACTION_PLACEMENT = "hero"
    // One of: editorial, compact, spotlight, minimal, magazine, split.
    const val HEADER_STYLE = "editorial"
    // One of: comfortable, dense, spacious.
    const val DENSITY = "comfortable"

    val Corner = 24.dp
    val CardRadius = 24.dp
}
