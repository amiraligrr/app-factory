package com.example.myapplication.ui.theme

import android.content.Context

/** Persisted dark/light choice for Lucky Glass (dark is the default). */
object ThemePreference {
    private const val PREFS = "lucky_glass_prefs"
    private const val KEY_DARK = "lucky_glass_dark"

    fun loadDark(context: Context, defaultDark: Boolean = true): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_DARK, defaultDark)

    fun saveDark(context: Context, dark: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_DARK, dark)
            .apply()
    }
}


/** Remembers whether the first-run onboarding was completed. */
object OnboardingPreference {
    private const val PREFS = "lucky_glass_prefs"
    private const val KEY_SEEN = "onboarding_seen_v1"

    fun loadSeen(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_SEEN, false)

    fun markSeen(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_SEEN, true).apply()
    }
}
