package com.example.myapplication

import android.app.Application
import com.amiraligrr.arion.ARION
import com.amiraligrr.arion.ARIONConfig

/**
 * Initializes the ARION SDK exactly once per process. The public client key is
 * injected at build time by AppFactory; it is safe inside the APK.
 *
 * `autoTrackAppOpen` and `autoTrackSessions` are enabled explicitly so daily
 * `app_open`, `app_close`, `session_start` and `session_end` are recorded for
 * ARION Analytics / play time without any extra code. Initialization never
 * blocks and never throws, so the app works offline.
 */
class AppFactoryApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val key = BuildConfig.ARION_API_KEY
        if (key.isNotBlank() && !key.startsWith("APPFACTORY_")) {
            runCatching {
                ARION.initialize(
                    context = this,
                    apiKey = key,
                    config = ARIONConfig(
                        baseUrl = BuildConfig.ARION_BASE_URL,
                        debugLogging = BuildConfig.DEBUG,
                        autoTrackSessions = true,
                        autoTrackAppOpen = true,
                    ),
                )
            }
        }
    }
}
