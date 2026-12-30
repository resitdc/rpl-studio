package com.rakoda.rplstudio

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.os.Bundle
import android.system.Os
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import kotlin.math.roundToInt

class MainActivity : TauriActivity() {
  private var hostWebView: WebView? = null
  private var embeddedBrowserView: WebView? = null
  private var lastLoadedUrl: String? = null
  private var lastRequestedUrl: String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    configureAndroidRuntimeEnv()
    super.onCreate(savedInstanceState)
    configureImeInsets()
  }

  private fun configureImeInsets() {
    val contentView = findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
      val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      // Apply bottom padding only when the soft keyboard (IME) is open so CSS
      // env(safe-area-inset-bottom) handles the navigation bar without double padding.
      view.setPadding(0, 0, 0, imeBottom)
      insets
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    hostWebView = webView
    webView.addJavascriptInterface(AndroidBrowserBridge(), "__RPL_ANDROID_BROWSER__")
  }

  override fun onDestroy() {
    embeddedBrowserView?.let { wv ->
      (wv.parent as? ViewGroup)?.removeView(wv)
      wv.stopLoading()
      wv.destroy()
    }
    embeddedBrowserView = null
    hostWebView = null
    super.onDestroy()
  }

  private fun dispatchBrowserEvent(type: String, url: String, progress: Int? = null) {
    val host = hostWebView ?: return
    val payload = JSONObject().apply {
      put("type", type)
      put("url", url)
      if (progress != null) {
        put("progress", progress)
      }
    }.toString()
    val js = "window.dispatchEvent(new CustomEvent('rpl-android-browser', { detail: $payload }));"
    host.post {
      host.evaluateJavascript(js, null)
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun ensureEmbeddedBrowser(): WebView {
    embeddedBrowserView?.let { return it }

    val browser = WebView(this).apply {
      settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        useWideViewPort = true
        loadWithOverviewMode = true
        builtInZoomControls = true
        displayZoomControls = false
        setSupportZoom(true)
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        mediaPlaybackRequiresUserGesture = false
      }

      CookieManager.getInstance().setAcceptCookie(true)
      CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

      webChromeClient = object : WebChromeClient() {
        override fun onProgressChanged(view: WebView?, newProgress: Int) {
          super.onProgressChanged(view, newProgress)
          val url = view?.url ?: lastLoadedUrl ?: ""
          dispatchBrowserEvent("progress", url, newProgress)
        }
      }
      webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(
          view: WebView?,
          request: WebResourceRequest?,
        ): Boolean {
          val scheme = request?.url?.scheme?.lowercase() ?: return false
          return scheme != "http" && scheme != "https" && scheme != "about"
        }

        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
          super.onPageStarted(view, url, favicon)
          if (!url.isNullOrBlank()) {
            lastLoadedUrl = url
            lastRequestedUrl = url
            dispatchBrowserEvent("started", url, 15)
          }
        }

        override fun onPageFinished(view: WebView?, url: String?) {
          super.onPageFinished(view, url)
          if (!url.isNullOrBlank()) {
            lastLoadedUrl = url
            lastRequestedUrl = url
            dispatchBrowserEvent("finished", url, 100)
          }
        }
      }
    }

    val container = (hostWebView?.parent as? ViewGroup)
      ?: findViewById<ViewGroup>(android.R.id.content)
    val lp = FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
      Gravity.TOP or Gravity.START,
    )
    container?.addView(browser, lp)
    embeddedBrowserView = browser
    return browser
  }

  private inner class AndroidBrowserBridge {
    @JavascriptInterface
    fun sync(
      url: String,
      x: Double,
      y: Double,
      width: Double,
      height: Double,
      forceNavigate: Boolean,
    ) {
      runOnUiThread {
        try {
          val browser = ensureEmbeddedBrowser()
          val density = resources.displayMetrics.density
          val hostLeft = hostWebView?.left ?: 0
          val hostTop = hostWebView?.top ?: 0

          val pxW = (width * density).roundToInt().coerceAtLeast(1)
          val pxH = (height * density).roundToInt().coerceAtLeast(1)
          val pxX = hostLeft + (x * density).roundToInt().coerceAtLeast(0)
          val pxY = hostTop + (y * density).roundToInt().coerceAtLeast(0)

          val lp = (browser.layoutParams as? FrameLayout.LayoutParams)
            ?: FrameLayout.LayoutParams(pxW, pxH, Gravity.TOP or Gravity.START)
          if (lp.width != pxW || lp.height != pxH || lp.leftMargin != pxX || lp.topMargin != pxY) {
            lp.width = pxW
            lp.height = pxH
            lp.leftMargin = pxX
            lp.topMargin = pxY
            lp.gravity = Gravity.TOP or Gravity.START
            browser.layoutParams = lp
          }

          if (browser.visibility != View.VISIBLE) {
            browser.visibility = View.VISIBLE
            browser.bringToFront()
          }

          // Only trigger a new page load when the user explicitly navigates/reloads.
          // Bounds-only resizes (e.g., soft keyboard opening on a WordPress input) must
          // never reload the page and wipe out in-progress forms or redirects.
          if (forceNavigate || lastRequestedUrl != url) {
            lastRequestedUrl = url
            lastLoadedUrl = url
            browser.loadUrl(url)
          }
        } catch (_: Throwable) {
          // Best-effort embedded WebView sync.
        }
      }
    }

    @JavascriptInterface
    fun hide() {
      runOnUiThread {
        embeddedBrowserView?.visibility = View.GONE
      }
    }

    @JavascriptInterface
    fun action(kind: String, script: String) {
      runOnUiThread {
        val browser = embeddedBrowserView ?: return@runOnUiThread
        when (kind) {
          "back" -> if (browser.canGoBack()) browser.goBack()
          "forward" -> if (browser.canGoForward()) browser.goForward()
          "reload" -> browser.reload()
          "eval" -> if (script.isNotBlank()) browser.evaluateJavascript(script, null)
        }
      }
    }
  }

  private fun configureAndroidRuntimeEnv() {
    try {
      val nativeLibDir = applicationInfo.nativeLibraryDir
      if (!nativeLibDir.isNullOrBlank()) {
        Os.setenv("RPL_ANDROID_NATIVE_LIB_DIR", nativeLibDir, true)
        val agyBin = File(nativeLibDir, "libagy.so")
        if (agyBin.isFile) {
          Os.setenv("RPL_AGY_BIN", agyBin.absolutePath, true)
        }
      }

      val homeDir = File(filesDir, "antigravity_home").apply { mkdirs() }
      val configDir = File(homeDir, ".config").apply { mkdirs() }
      val dataDir = File(homeDir, ".local/share").apply { mkdirs() }
      val cacheDir = File(this.cacheDir, "antigravity").apply { mkdirs() }
      val tmpDir = File(this.cacheDir, "tmp").apply { mkdirs() }

      Os.setenv("HOME", homeDir.absolutePath, true)
      Os.setenv("XDG_CONFIG_HOME", configDir.absolutePath, true)
      Os.setenv("XDG_DATA_HOME", dataDir.absolutePath, true)
      Os.setenv("XDG_CACHE_HOME", cacheDir.absolutePath, true)
      Os.setenv("TMPDIR", tmpDir.absolutePath, true)
    } catch (_: Throwable) {
      // Best-effort env setup; Rust layer provides fallback detection.
    }
  }
}
