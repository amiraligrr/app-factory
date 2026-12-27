package com.example.myapplication

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.LayoutDirection
import com.amiraligrr.arion.ARIONIdentity
import com.example.myapplication.ui.components.AppIntro
import com.example.myapplication.ui.theme.AppBrand
import com.example.myapplication.ui.theme.MyApplicationTheme
import com.example.myapplication.ui.theme.ThemePreference

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Complete Login with ARION if the activity was recreated from a redirect.
        ARIONIdentity.handleRedirect(intent)
        enableEdgeToEdge()
        setContent {
            var dark by rememberSaveable { mutableStateOf(ThemePreference.loadDark(this@MainActivity, AppBrand.DEFAULT_DARK)) }
            var showIntro by rememberSaveable { mutableStateOf(true) }
            MyApplicationTheme(darkTheme = dark) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        AppContent(
                            dark = dark,
                            onToggleTheme = { next ->
                                dark = next
                                ThemePreference.saveDark(this@MainActivity, next)
                            },
                        )
                        if (showIntro) {
                            AppIntro(
                                appName = stringResource(R.string.app_name),
                                tagline = stringResource(R.string.app_tagline),
                                onFinished = { showIntro = false },
                            )
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        ARIONIdentity.handleRedirect(intent)
    }
}
