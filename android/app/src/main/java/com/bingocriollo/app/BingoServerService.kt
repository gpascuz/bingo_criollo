package com.bingocriollo.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class BingoServerService : Service() {

    companion object {
        const val ACTION_START = "com.bingocriollo.app.ACTION_START"
        const val ACTION_STOP = "com.bingocriollo.app.ACTION_STOP"
        const val CHANNEL_ID = "bingo_criollo_server_channel"
        const val NOTIF_ID = 3090

        @Volatile var isRunning: Boolean = false
            private set
        @Volatile var currentIp: String = "127.0.0.1"
            private set
        @Volatile var httpPort: Int = 3000
            private set
        @Volatile var httpsPort: Int = 3443
            private set
        @Volatile var httpsActive: Boolean = false
            private set
        @Volatile var lastError: String? = null
            private set

        @Volatile var onStateChanged: (() -> Unit)? = null

        fun start(context: Context) {
            val intent = Intent(context, BingoServerService::class.java).apply {
                action = ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, BingoServerService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var server: BingoHttpServer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopServerAndSelf()
            return START_NOT_STICKY
        }

        createNotificationChannel()
        val ip = NetworkUtils.detectLocalIPv4()
        currentIp = ip
        val notif = buildNotification("Iniciando en http://$ip:$httpPort...")
        val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIF_ID, notif, fgType)

        if (server == null) {
            acquireLocks()
            scope.launch {
                try {
                    val srv = BingoHttpServer(
                        assets = applicationContext.assets,
                        httpPort = httpPort,
                        httpsPort = httpsPort
                    )
                    srv.start()
                    server = srv
                    isRunning = true
                    httpsActive = srv.httpsActive
                    lastError = null
                    currentIp = NetworkUtils.detectLocalIPv4()
                    updateNotification("Activo en http://$currentIp:$httpPort")
                } catch (e: Exception) {
                    isRunning = false
                    httpsActive = false
                    lastError = e.message ?: "Error al iniciar servidor"
                    updateNotification("Error: $lastError")
                } finally {
                    onStateChanged?.invoke()
                }
            }
        } else {
            currentIp = NetworkUtils.detectLocalIPv4()
            updateNotification("Activo en http://$currentIp:$httpPort")
            onStateChanged?.invoke()
        }

        return START_STICKY
    }

    private fun stopServerAndSelf() {
        val srv = server
        server = null
        isRunning = false
        httpsActive = false
        lastError = null
        scope.launch {
            try {
                srv?.stop()
            } catch (_: Exception) {
            }
        }
        releaseLocks()
        onStateChanged?.invoke()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        try {
            server?.stop()
        } catch (_: Exception) {
        }
        server = null
        isRunning = false
        httpsActive = false
        releaseLocks()
        scope.cancel()
        onStateChanged?.invoke()
        super.onDestroy()
    }

    private fun acquireLocks() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BingoCriollo::ServerWakeLock").apply {
                setReferenceCounted(false)
                acquire(6 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {
        }

        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                @Suppress("DEPRECATION")
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wm.createWifiLock(mode, "BingoCriollo::WifiLock").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null

        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Exception) {
        }
        wifiLock = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW
            )
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val pendingOpen = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, BingoServerService::class.java).apply { action = ACTION_STOP }
        val pendingStop = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_bingo)
            .setContentTitle("Bingo Criollo — Servidor LAN")
            .setContentText(contentText)
            .setOngoing(true)
            .setContentIntent(pendingOpen)
            .addAction(0, "Detener", pendingStop)
            .build()
    }

    private fun updateNotification(contentText: String) {
        try {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(NOTIF_ID, buildNotification(contentText))
        } catch (_: Exception) {
        }
    }
}
