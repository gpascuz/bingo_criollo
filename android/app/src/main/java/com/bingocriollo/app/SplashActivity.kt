package com.bingocriollo.app

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import androidx.appcompat.app.AppCompatActivity

class SplashActivity : AppCompatActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private var navigated = false

    private val launchMainRunnable = Runnable {
        openMain()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_splash)

        findViewById<View>(R.id.splashRoot).setOnClickListener {
            openMain()
        }

        handler.postDelayed(launchMainRunnable, 2200L)
    }

    private fun openMain() {
        if (navigated || isFinishing) return
        navigated = true
        handler.removeCallbacks(launchMainRunnable)
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    override fun onDestroy() {
        handler.removeCallbacks(launchMainRunnable)
        super.onDestroy()
    }
}
