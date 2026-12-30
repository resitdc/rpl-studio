package com.rakoda.rplstudio

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.Settings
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
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.roundToInt

class MainActivity : TauriActivity() {
  private var hostWebView: WebView? = null
  private var embeddedBrowserView: WebView? = null
  private var lastLoadedUrl: String? = null
  private var lastRequestedUrl: String? = null
  private var lastStorageAccessGranted: Boolean = false

  private val openDocumentTreeLauncher =
    registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      handlePickedFolderUri(uri)
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    configureAndroidRuntimeEnv()
    super.onCreate(savedInstanceState)
    configureImeInsets()
    lastStorageAccessGranted = hasPersistentStorageAccess()
  }

  override fun onResume() {
    super.onResume()
    val granted = hasPersistentStorageAccess()
    if (granted != lastStorageAccessGranted) {
      lastStorageAccessGranted = granted
      dispatchStorageChangedEvent(granted)
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == STORAGE_PERMISSION_REQUEST_CODE) {
      val granted = hasPersistentStorageAccess()
      lastStorageAccessGranted = granted
      dispatchStorageChangedEvent(granted)
    }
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
    webView.addJavascriptInterface(AndroidPickerBridge(), "__RPL_ANDROID_PICKER__")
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

  private inner class AndroidPickerBridge {
    @JavascriptInterface
    fun pickExternalFolder() {
      runOnUiThread {
        try {
          openDocumentTreeLauncher.launch(null)
        } catch (t: Throwable) {
          dispatchFolderPickedEvent(
            JSONObject().apply {
              put("error", t.message ?: "Gagal membuka pemilih folder Android.")
            },
          )
        }
      }
    }

    @JavascriptInterface
    fun hasAllFilesAccess(): Boolean = hasPersistentStorageAccess()

    @JavascriptInterface
    fun requestAllFilesAccess() {
      runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
              val intent = Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:$packageName"),
              )
              startActivity(intent)
            } catch (_: Throwable) {
              startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            }
          } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            ActivityCompat.requestPermissions(
              this@MainActivity,
              arrayOf(
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
              ),
              STORAGE_PERMISSION_REQUEST_CODE,
            )
          }
        } catch (_: Throwable) {
          // Best-effort storage permission launch.
        }
      }
    }
  }

  private fun hasPersistentStorageAccess(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.WRITE_EXTERNAL_STORAGE,
      ) == PackageManager.PERMISSION_GRANTED
    } else {
      true
    }
  }

  private fun dispatchStorageChangedEvent(granted: Boolean) {
    val host = hostWebView ?: return
    val payload = JSONObject().apply { put("granted", granted) }.toString()
    val js = "window.dispatchEvent(new CustomEvent('rpl-android-storage-changed', { detail: $payload }));"
    host.post {
      host.evaluateJavascript(js, null)
    }
  }

  private fun preferredProjectsRootDir(): File {
    if (hasPersistentStorageAccess()) {
      val extDocs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
      if (extDocs != null) {
        val shared = File(extDocs, "RPLProjects")
        try {
          if (shared.exists() || shared.mkdirs()) {
            if (shared.isDirectory && shared.canWrite()) {
              return shared
            }
          }
        } catch (_: Throwable) {
          // Fall back to app-private directory below.
        }
      }
    }
    return File(filesDir, "RPLProjects").apply { mkdirs() }
  }

  private fun dispatchFolderPickedEvent(payload: JSONObject) {
    val host = hostWebView ?: return
    val js = "window.dispatchEvent(new CustomEvent('rpl-android-folder-picked', { detail: $payload }));"
    host.post {
      host.evaluateJavascript(js, null)
    }
  }

  private fun handlePickedFolderUri(treeUri: Uri?) {
    if (treeUri == null) {
      dispatchFolderPickedEvent(JSONObject().apply { put("cancelled", true) })
      return
    }

    Thread {
      try {
        try {
          contentResolver.takePersistableUriPermission(
            treeUri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
          )
        } catch (_: Throwable) {
          // Persistable permission is optional when importing into app-private storage.
        }

        val docId = DocumentsContract.getTreeDocumentId(treeUri)
        val directDir = resolveAccessiblePosixDir(docId)
        if (directDir != null) {
          dispatchFolderPickedEvent(
            JSONObject().apply {
              put("path", directDir.absolutePath)
              put("imported", false)
            },
          )
          return@Thread
        }

        val folderName = resolveTreeDisplayName(treeUri, docId)
        val projectsRoot = preferredProjectsRootDir()
        var destDir = File(projectsRoot, folderName)
        var suffix = 2
        while (destDir.exists()) {
          destDir = File(projectsRoot, "${folderName}_$suffix")
          suffix += 1
        }
        destDir.mkdirs()

        copyTreeDocument(treeUri, docId, destDir, 0)
        dispatchFolderPickedEvent(
          JSONObject().apply {
            put("path", destDir.absolutePath)
            put("imported", true)
          },
        )
      } catch (t: Throwable) {
        dispatchFolderPickedEvent(
          JSONObject().apply {
            put("error", t.message ?: "Gagal membaca folder yang dipilih.")
          },
        )
      }
    }.start()
  }

  private fun resolveAccessiblePosixDir(docId: String): File? {
    if (!docId.startsWith("primary:")) return null
    val rel = docId.removePrefix("primary:").trimStart('/')
    val base = Environment.getExternalStorageDirectory() ?: return null
    val candidate = if (rel.isEmpty()) base else File(base, rel)
    return if (candidate.isDirectory && candidate.canRead() && candidate.canWrite() && candidate.listFiles() != null) {
      candidate
    } else {
      null
    }
  }

  private fun resolveTreeDisplayName(treeUri: Uri, docId: String): String {
    var displayName: String? = null
    try {
      val rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
      contentResolver.query(
        rootDocUri,
        arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
        null,
        null,
        null,
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          displayName = cursor.getString(0)
        }
      }
    } catch (_: Throwable) {
      // Fall back to docId segment.
    }
    val raw = displayName
      ?.takeIf { it.isNotBlank() }
      ?: docId.substringAfterLast(':').substringAfterLast('/').takeIf { it.isNotBlank() }
      ?: "Project"
    return raw.replace(Regex("[/\\\\:*?\"<>|]"), "_").trim().ifEmpty { "Project" }
  }

  private fun copyTreeDocument(treeUri: Uri, parentDocId: String, targetDir: File, depth: Int) {
    if (depth > 14) return
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
    val projection = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
    )
    contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
      val idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
      val nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
      val mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)

      while (cursor.moveToNext()) {
        val childId = if (idCol >= 0) cursor.getString(idCol) else null
        val rawName = if (nameCol >= 0) cursor.getString(nameCol) else null
        val mime = if (mimeCol >= 0) cursor.getString(mimeCol) else null
        if (childId.isNullOrBlank() || rawName.isNullOrBlank()) continue
        if (rawName == "." || rawName == "..") continue

        val safeName = rawName.replace('/', '_').replace('\\', '_')
        val destFile = File(targetDir, safeName)

        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
          destFile.mkdirs()
          copyTreeDocument(treeUri, childId, destFile, depth + 1)
        } else {
          val childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId)
          try {
            contentResolver.openInputStream(childUri)?.use { input ->
              FileOutputStream(destFile).use { output ->
                input.copyTo(output)
              }
            }
          } catch (_: Throwable) {
            // Skip unreadable individual files so the rest of the project imports cleanly.
          }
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

      val extDocs = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
      if (extDocs != null) {
        Os.setenv("RPL_ANDROID_EXTERNAL_DOCS_DIR", extDocs.absolutePath, true)
      }
    } catch (_: Throwable) {
      // Best-effort env setup; Rust layer provides fallback detection.
    }
  }

  companion object {
    private const val STORAGE_PERMISSION_REQUEST_CODE = 1001
  }
}
