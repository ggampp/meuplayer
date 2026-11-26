package com.meuplayer.app

import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebRequestError

/**
 * Android TV / box shell powered by Mozilla GeckoView 136 so modern ES2020+
 * bundles and streaming players run cleanly even on Android 9 TV boxes.
 * MENU / long-BACK opens server URL settings.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "MeuPlayerTV"
        private const val PREFS = "meuplayer"
        private const val KEY_SERVER_URL = "server_url"
        private const val DEFAULT_SERVER_URL = "https://meuplayer.meusaplicativos.com/"
        private const val DEFAULT_HINT = DEFAULT_SERVER_URL

        @Volatile
        private var sharedRuntime: GeckoRuntime? = null

        private fun getRuntime(context: Context): GeckoRuntime =
            sharedRuntime ?: synchronized(this) {
                sharedRuntime ?: GeckoRuntime.create(
                    context.applicationContext,
                    GeckoRuntimeSettings.Builder()
                        .consoleOutput(true)
                        .javaScriptEnabled(true)
                        .build()
                ).also { rt ->
                    rt.webExtensionController.ensureBuiltIn(
                        "resource://android/assets/meuplayer-bridge/",
                        "meuplayer-bridge@meuplayer.app"
                    )
                    sharedRuntime = rt
                }
            }
    }

    private lateinit var geckoView: GeckoView
    private lateinit var geckoSession: GeckoSession
    private lateinit var geckoRuntime: GeckoRuntime
    private lateinit var prefs: SharedPreferences
    private lateinit var progress: ProgressBar
    private lateinit var root: FrameLayout
    private var urlDialogShowing = false
    private var canGoBack = false
    private var currentServerUrl = DEFAULT_SERVER_URL

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemUi()

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE)

        root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0b0b12"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        geckoView = GeckoView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#0b0b12"))
            isFocusable = true
            isFocusableInTouchMode = true
            requestFocus()
        }

        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                8,
                Gravity.TOP
            )
        }

        root.addView(geckoView)
        root.addView(progress)
        setContentView(root)

        geckoRuntime = getRuntime(this)
        geckoSession = GeckoSession(
            GeckoSessionSettings.Builder()
                .allowJavascript(true)
                .useTrackingProtection(false)
                .build()
        )
        configureDelegates()
        geckoSession.open(geckoRuntime)
        geckoView.setSession(geckoSession)

        val url = prefs.getString(KEY_SERVER_URL, null)?.takeIf { it.isNotBlank() } ?: DEFAULT_SERVER_URL
        loadServer(url)
    }

    private fun hideSystemUi() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            )
    }

    private fun configureDelegates() {
        geckoSession.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onProgressChange(session: GeckoSession, newProgress: Int) {
                runOnUiThread {
                    if (newProgress in 1..99) {
                        progress.visibility = View.VISIBLE
                        progress.progress = newProgress
                    } else {
                        progress.visibility = View.GONE
                    }
                }
            }
        }

        geckoSession.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onCanGoBack(session: GeckoSession, canGoBack: Boolean) {
                this@MainActivity.canGoBack = canGoBack
            }

            override fun onLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest
            ): GeckoResult<AllowOrDeny> {
                val decision = if (request.target == GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW) {
                    Log.d(TAG, "Popup blocked (single GeckoView policy): ${request.uri}")
                    AllowOrDeny.DENY
                } else {
                    AllowOrDeny.ALLOW
                }
                return GeckoResult.fromValue(decision)
            }

            override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession>? {
                Log.d(TAG, "New session blocked (single GeckoView policy): $uri")
                return null
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                error: WebRequestError
            ): GeckoResult<String>? {
                Log.e(TAG, "Load error: $uri (${error.code}/${error.category})")
                val base = currentServerUrl.trimEnd('/')
                if (uri != null && uri.startsWith(base)) {
                    runOnUiThread {
                        showUrlDialog(getString(R.string.error_connect))
                    }
                }
                return null
            }
        }

        geckoSession.permissionDelegate = object : GeckoSession.PermissionDelegate {
            override fun onContentPermissionRequest(
                session: GeckoSession,
                perm: GeckoSession.PermissionDelegate.ContentPermission
            ): GeckoResult<Int> {
                val allow = perm.permission == GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_AUDIBLE ||
                    perm.permission == GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_INAUDIBLE ||
                    perm.permission == GeckoSession.PermissionDelegate.PERMISSION_MEDIA_KEY_SYSTEM_ACCESS
                return GeckoResult.fromValue(
                    if (allow) {
                        GeckoSession.PermissionDelegate.ContentPermission.VALUE_ALLOW
                    } else {
                        GeckoSession.PermissionDelegate.ContentPermission.VALUE_DENY
                    }
                )
            }
        }

        geckoSession.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onFullScreen(session: GeckoSession, fullScreen: Boolean) {
                runOnUiThread { hideSystemUi() }
            }
        }
    }

    private fun loadServer(url: String) {
        var normalized = url.trim()
        if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
            normalized = "http://$normalized"
        }
        currentServerUrl = normalized
        prefs.edit().putString(KEY_SERVER_URL, normalized).apply()
        progress.visibility = View.VISIBLE
        geckoSession.loadUri(normalized)
    }

    private fun showUrlDialog(message: String) {
        if (urlDialogShowing) return
        urlDialogShowing = true

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 24, 48, 8)
        }

        val hint = TextView(this).apply {
            text = getString(R.string.server_url_help)
            setTextColor(Color.parseColor("#94a3b8"))
            textSize = 13f
            setPadding(0, 0, 0, 16)
        }
        layout.addView(hint)

        val input = EditText(this).apply {
            this.hint = DEFAULT_HINT
            setText(prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748b"))
            setSingleLine()
        }
        layout.addView(input)

        AlertDialog.Builder(this)
            .setTitle(R.string.app_name)
            .setMessage(message)
            .setView(layout)
            .setCancelable(false)
            .setPositiveButton(R.string.connect) { _, _ ->
                urlDialogShowing = false
                val value = input.text?.toString()?.trim().orEmpty()
                if (value.isNotEmpty()) {
                    loadServer(value)
                } else {
                    Toast.makeText(this, R.string.invalid_url, Toast.LENGTH_SHORT).show()
                    showUrlDialog(message)
                }
            }
            .setNeutralButton(R.string.clear_cache) { _, _ ->
                urlDialogShowing = false
                geckoRuntime.storageController.clearData(
                    StorageController.ClearFlags.ALL_CACHES or StorageController.ClearFlags.COOKIES
                )
                Toast.makeText(this, R.string.cache_cleared, Toast.LENGTH_SHORT).show()
                showUrlDialog(message)
            }
            .setOnDismissListener {
                urlDialogShowing = false
            }
            .show()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        when (keyCode) {
            KeyEvent.KEYCODE_BACK -> {
                if (event.repeatCount == 0) {
                    event.startTracking()
                }
                return true
            }
            KeyEvent.KEYCODE_MENU -> {
                showUrlDialog(getString(R.string.change_server_url))
                return true
            }
            KeyEvent.KEYCODE_CHANNEL_UP -> {
                geckoSession.loadUri(
                    "javascript:if(window.meuPlayerSelectAdjacentChannel){window.meuPlayerSelectAdjacentChannel(-1);}void(0);"
                )
                return true
            }
            KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                geckoSession.loadUri(
                    "javascript:if(window.meuPlayerSelectAdjacentChannel){window.meuPlayerSelectAdjacentChannel(1);}void(0);"
                )
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && !event.isCanceled) {
            if (canGoBack) {
                geckoSession.goBack()
            } else {
                finish()
            }
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    override fun onKeyLongPress(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            showUrlDialog(getString(R.string.change_server_url))
            return true
        }
        return super.onKeyLongPress(keyCode, event)
    }

    override fun onResume() {
        super.onResume()
        hideSystemUi()
        geckoSession.setActive(true)
        geckoView.requestFocus()
    }

    override fun onPause() {
        geckoSession.setActive(false)
        super.onPause()
    }

    override fun onDestroy() {
        geckoView.releaseSession()
        geckoSession.close()
        root.removeView(geckoView)
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }
}
