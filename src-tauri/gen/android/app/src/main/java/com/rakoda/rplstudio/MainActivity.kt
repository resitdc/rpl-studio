package com.rakoda.rplstudio

import android.os.Bundle
import android.system.Os
import androidx.activity.enableEdgeToEdge
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    configureAndroidRuntimeEnv()
    super.onCreate(savedInstanceState)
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
