package com.example.myapplication

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import com.amiraligrr.arion.ARIONIdentity

/**
 * In-app OAuth WebView for Login with ARION.
 *
 * Some Android images (including headless emulators) have no system browser,
 * and some browsers fail to hand custom-scheme redirects back to the app.
 * This activity loads the ARION authorization page, intercepts the exact
 * registered redirect URI, and forwards it to ARIONIdentity.handleRedirect().
 */
class ArionOAuthActivity : ComponentActivity() {
    companion object {
        const val EXTRA_URL = "url"
    }

    private var webView: WebView? = null
    private var completed = false

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#090B14")) }
        val web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090B14"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.loadWithOverviewMode = true
            settings.useWideViewPort = true
            settings.setSupportZoom(false)
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.allowFileAccess = false
            settings.allowContentAccess = false
        }
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            progressTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#A855F7"))
            backgroundTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#202438"))
        }
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        root.addView(progress, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(3)).apply {
            gravity = android.view.Gravity.TOP
        })
        setContentView(root)
        webView = web

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, true)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                return handleUrl(request?.url?.toString() ?: return true)
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                return handleUrl(url ?: return true)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                if (url != null && isCallback(url)) completeWithCallback(url)
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: android.webkit.WebResourceError?) {
                // Keep the WebView alive; the OAuth page may still recover on retry.
            }
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val current = webView
                if (current != null && current.canGoBack()) current.goBack() else cancelLogin()
            }
        })

        val url = intent.getStringExtra(EXTRA_URL)
        if (url.isNullOrBlank()) {
            cancelLogin()
            return
        }
        web.loadUrl(url)
    }

    private fun isCallback(url: String): Boolean {
        val expected = BuildConfig.ARION_REDIRECT_URI.trim().lowercase()
        if (expected.isBlank()) return false
        return url.lowercase().startsWith(expected)
    }

    private fun handleUrl(url: String): Boolean {
        if (isCallback(url)) {
            completeWithCallback(url)
            return true
        }
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return true
        val scheme = uri.scheme?.lowercase().orEmpty()
        // Keep web login pages (ARION and any upstream identity/consent pages) inside the WebView.
        if (scheme == "https" || scheme == "http") return false
        // Never let an unexpected custom scheme escape the OAuth flow.
        return true
    }

    private fun completeWithCallback(url: String) {
        if (completed) return
        completed = true
        runCatching {
            ARIONIdentity.handleRedirect(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }
        finish()
    }

    private fun cancelLogin() {
        if (!completed) {
            completed = true
            runCatching { ARIONIdentity.cancelLogin("ورود با ARION لغو شد.") }
        }
        finish()
    }

    override fun onDestroy() {
        if (!completed && isFinishing) cancelLogin()
        webView?.let { web ->
            runCatching {
                web.stopLoading()
                web.webViewClient = WebViewClient()
                web.loadUrl("about:blank")
                web.destroy()
            }
        }
        webView = null
        super.onDestroy()
    }
}
