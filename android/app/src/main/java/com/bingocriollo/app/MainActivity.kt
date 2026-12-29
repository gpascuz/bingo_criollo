package com.bingocriollo.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var tvServerStatus: TextView
    private lateinit var btnToggleServer: Button
    private lateinit var btnOpenBolillero: Button
    private lateinit var btnPlayHere: Button
    private lateinit var cardConnectionInfo: LinearLayout
    private lateinit var ivQrCode: ImageView
    private lateinit var tvUrlPlayers: TextView
    private lateinit var tvUrlBolillero: TextView
    private lateinit var btnRefreshIp: Button

    private val requestNotifPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        BingoServerService.start(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        tvServerStatus = findViewById(R.id.tvServerStatus)
        btnToggleServer = findViewById(R.id.btnToggleServer)
        btnOpenBolillero = findViewById(R.id.btnOpenBolillero)
        btnPlayHere = findViewById(R.id.btnPlayHere)
        cardConnectionInfo = findViewById(R.id.cardConnectionInfo)
        ivQrCode = findViewById(R.id.ivQrCode)
        tvUrlPlayers = findViewById(R.id.tvUrlPlayers)
        tvUrlBolillero = findViewById(R.id.tvUrlBolillero)
        btnRefreshIp = findViewById(R.id.btnRefreshIp)

        btnToggleServer.setOnClickListener {
            if (BingoServerService.isRunning) {
                BingoServerService.stop(this)
            } else {
                startServerWithPermissionCheck()
            }
        }

        btnOpenBolillero.setOnClickListener {
            openEmbeddedWeb("http://127.0.0.1:${BingoServerService.httpPort}/bolillero?nosplash=1")
        }

        btnPlayHere.setOnClickListener {
            openEmbeddedWeb("http://127.0.0.1:${BingoServerService.httpPort}/?nosplash=1")
        }

        btnRefreshIp.setOnClickListener {
            renderUi()
        }
    }

    override fun onResume() {
        super.onResume()
        BingoServerService.onStateChanged = {
            runOnUiThread { renderUi() }
        }
        renderUi()
    }

    override fun onPause() {
        super.onPause()
        BingoServerService.onStateChanged = null
    }

    private fun startServerWithPermissionCheck() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                requestNotifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }
        BingoServerService.start(this)
    }

    private fun openEmbeddedWeb(url: String) {
        val intent = Intent(this, PlayActivity::class.java).apply {
            putExtra(PlayActivity.EXTRA_URL, url)
        }
        startActivity(intent)
    }

    private fun renderUi() {
        val running = BingoServerService.isRunning
        val err = BingoServerService.lastError

        btnOpenBolillero.isEnabled = running
        btnPlayHere.isEnabled = running

        if (running) {
            val ip = NetworkUtils.detectLocalIPv4()
            val playerUrl = "http://$ip:${BingoServerService.httpPort}"
            val bolilleroHttpUrl = "$playerUrl/bolillero"
            val bolilleroHttpsUrl = if (BingoServerService.httpsActive) {
                "https://$ip:${BingoServerService.httpsPort}/bolillero?tv=1"
            } else null

            tvServerStatus.text = "● Servidor ACTIVO en red local"
            tvServerStatus.setTextColor(Color.parseColor("#4ADE80"))
            btnToggleServer.text = "Detener servidor"
            cardConnectionInfo.visibility = View.VISIBLE

            tvUrlPlayers.text = "Jugadores: $playerUrl"
            tvUrlBolillero.text = buildString {
                append("Bolillero / TV (HTTP): $bolilleroHttpUrl")
                if (bolilleroHttpsUrl != null) {
                    append("\nSmart TV (HTTPS): $bolilleroHttpsUrl")
                }
            }

            try {
                ivQrCode.setImageBitmap(QrUtils.generateBitmap(playerUrl, 400))
            } catch (_: Exception) {
            }
        } else {
            tvServerStatus.text = if (err != null) "Error: $err" else "Servidor detenido"
            tvServerStatus.setTextColor(
                Color.parseColor(if (err != null) "#FCA5A5" else "#F8F5EC")
            )
            btnToggleServer.text = "Iniciar servidor"
            cardConnectionInfo.visibility = View.GONE
        }
    }
}
