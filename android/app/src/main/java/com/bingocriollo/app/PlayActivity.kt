package com.bingocriollo.app

import android.annotation.SuppressLint
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.util.Locale

class PlayActivity : AppCompatActivity(), TextToSpeech.OnInitListener {

    companion object {
        const val EXTRA_URL = "extra_url"
    }

    private lateinit var webView: WebView
    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false

    inner class AndroidVoiceBridge {
        @JavascriptInterface
        fun speak(text: String) {
            if (!ttsReady || text.isBlank()) return
            runOnUiThread {
                try {
                    tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "bingo_${System.currentTimeMillis()}")
                } catch (_: Exception) {
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Mantener la pantalla encendida durante el sorteo
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        tts = TextToSpeech(this, this)

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            allowFileAccess = false
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(AndroidVoiceBridge(), "AndroidVoice")
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()

        val targetUrl = intent.getStringExtra(EXTRA_URL) ?: "http://127.0.0.1:3000/bolillero?nosplash=1"
        webView.loadUrl(targetUrl)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val arLocale = Locale("es", "AR")
            val res = tts?.setLanguage(arLocale)
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts?.setLanguage(Locale("es", "ES"))
            }
            try {
                val voices = tts?.voices
                val preferred = voices?.firstOrNull { v ->
                    v.locale.language == "es" &&
                        v.locale.country.equals("AR", ignoreCase = true) &&
                        !v.isNetworkConnectionRequired
                } ?: voices?.firstOrNull { v ->
                    v.locale.language == "es" && v.locale.country.equals("AR", ignoreCase = true)
                }
                if (preferred != null) {
                    tts?.voice = preferred
                }
            } catch (_: Exception) {
            }
            tts?.setSpeechRate(1.0f)
            tts?.setPitch(1.06f)
            ttsReady = true
        }
    }

    override fun onDestroy() {
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) {
        }
        tts = null
        webView.destroy()
        super.onDestroy()
    }
}
