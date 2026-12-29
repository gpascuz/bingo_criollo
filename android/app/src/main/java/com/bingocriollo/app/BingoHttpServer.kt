package com.bingocriollo.app

import android.content.res.AssetManager
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.cio.CIO
import io.ktor.server.engine.ApplicationEngine
import io.ktor.server.engine.embeddedServer
import io.ktor.server.request.host
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.websocket.DefaultWebSocketServerSession
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.pingPeriod
import io.ktor.server.websocket.timeout
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.Frame
import io.ktor.websocket.readText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.time.Duration
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class BingoHttpServer(
    private val assets: AssetManager,
    val httpPort: Int = 3000,
    val httpsPort: Int = 3443
) {
    private val store = BingoStore()
    private val sessions = ConcurrentHashMap<String, ClientSession>()
    private val serverScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var autoDrawJob: Job? = null
    private var engine: ApplicationEngine? = null
    private var tlsProxy: TlsReverseProxy? = null

    @Volatile
    var httpsActive: Boolean = false
        private set

    private data class ClientSession(
        val id: String,
        val ws: DefaultWebSocketServerSession,
        val sendMutex: Mutex = Mutex(),
        @Volatile var playerToken: String? = null,
        @Volatile var role: String = "guest"
    )

    fun start() {
        if (engine != null) return

        val server = embeddedServer(CIO, host = "0.0.0.0", port = httpPort) {
            install(WebSockets) {
                pingPeriod = Duration.ofSeconds(15)
                timeout = Duration.ofSeconds(30)
                maxFrameSize = Long.MAX_VALUE
                masking = false
            }

            routing {
                get("/") {
                    servePublicAsset(call, "index.html")
                }

                get("/bolillero") {
                    servePublicAsset(call, "bolillero.html")
                }

                get("/host") {
                    servePublicAsset(call, "bolillero.html")
                }

                get("/mesa") {
                    servePublicAsset(call, "bolillero.html")
                }

                get("/socket.io/socket.io.js") {
                    val bytes = assets.open("socketio-shim.js").use { it.readBytes() }
                    call.respondBytes(bytes, ContentType.Application.JavaScript)
                }

                get("/api/info") {
                    val ip = NetworkUtils.detectLocalIPv4()
                    val baseUrl = resolvePlayerBaseUrl(call.request.host(), ip)
                    val info = JSONObject().apply {
                        put("appName", "Bingo Criollo")
                        put("ip", ip)
                        put("port", httpPort)
                        put("httpsPort", if (httpsActive) httpsPort else JSONObject.NULL)
                        put("lanUrl", baseUrl)
                        put("bolilleroUrl", "$baseUrl/bolillero")
                        put("httpsBolilleroUrl", if (httpsActive) "https://$ip:$httpsPort/bolillero" else JSONObject.NULL)
                        put("playersCount", store.playersCount())
                        put("status", store.status)
                    }
                    call.respondText(info.toString(), ContentType.Application.Json)
                }

                get("/api/qr") {
                    try {
                        val ip = NetworkUtils.detectLocalIPv4()
                        val baseUrl = resolvePlayerBaseUrl(call.request.host(), ip)
                        val target = if (call.request.queryParameters["target"] == "bolillero") "/bolillero" else "/"
                        val url = "$baseUrl$target"
                        val dataUrl = QrUtils.generateDataUrl(url, 340)

                        val resp = JSONObject().apply {
                            put("url", url)
                            put("dataUrl", dataUrl)
                        }
                        call.respondText(resp.toString(), ContentType.Application.Json)
                    } catch (e: Exception) {
                        val err = JSONObject().put("error", e.message ?: "No se pudo generar el QR")
                        call.respondText(err.toString(), ContentType.Application.Json, HttpStatusCode.InternalServerError)
                    }
                }

                webSocket("/ws") {
                    val sessionId = UUID.randomUUID().toString()
                    val session = ClientSession(id = sessionId, ws = this)
                    sessions[sessionId] = session

                    try {
                        for (frame in incoming) {
                            if (frame is Frame.Text) {
                                handleWsText(session, frame.readText())
                            }
                        }
                    } finally {
                        sessions.remove(sessionId)
                        if (store.disconnectSocket(sessionId)) {
                            emitPublicState()
                        }
                    }
                }

                get("/{path...}") {
                    val parts = call.parameters.getAll("path") ?: emptyList()
                    val relPath = parts.joinToString("/")
                    if (relPath.isBlank() || relPath.contains("..")) {
                        call.respondText("Not Found", status = HttpStatusCode.NotFound)
                    } else {
                        servePublicAsset(call, relPath)
                    }
                }
            }
        }

        server.start(wait = false)
        engine = server

        // Proxy HTTPS paralelo (puerto 3443) para Smart TVs
        try {
            val ip = NetworkUtils.detectLocalIPv4()
            val proxy = TlsReverseProxy(httpsPort = httpsPort, targetHttpPort = httpPort, ip = ip)
            proxy.start()
            tlsProxy = proxy
            httpsActive = true
        } catch (_: Exception) {
            httpsActive = false
        }
    }

    fun stop() {
        cancelAutoDraw()
        serverScope.cancel()

        try {
            tlsProxy?.stop()
        } catch (_: Exception) {
        }
        tlsProxy = null
        httpsActive = false

        try {
            engine?.stop(300, 1000)
        } catch (_: Exception) {
        }
        engine = null
        sessions.clear()
    }

    private fun resolvePlayerBaseUrl(reqHost: String, localIp: String): String {
        val cleanHost = reqHost.trim()
        val isLocal = cleanHost.isEmpty() || cleanHost == "localhost" || cleanHost == "127.0.0.1" || cleanHost == "::1"
        return if (isLocal) "http://$localIp:$httpPort" else "http://$cleanHost:$httpPort"
    }

    private suspend fun servePublicAsset(call: ApplicationCall, relPath: String) {
        val assetPath = "public/$relPath"
        try {
            val bytes = assets.open(assetPath).use { it.readBytes() }
            call.respondBytes(bytes, contentTypeForPath(relPath))
        } catch (_: IOException) {
            call.respondText("Archivo no encontrado", status = HttpStatusCode.NotFound)
        }
    }

    private fun contentTypeForPath(path: String): ContentType {
        return when (path.substringAfterLast('.', "").lowercase()) {
            "html" -> ContentType.Text.Html
            "css" -> ContentType.Text.CSS
            "js" -> ContentType.Application.JavaScript
            "json" -> ContentType.Application.Json
            "png" -> ContentType.Image.PNG
            "jpg", "jpeg" -> ContentType.Image.JPEG
            "webp" -> ContentType("image", "webp")
            "svg" -> ContentType.Image.SVG
            "mp3" -> ContentType.Audio.MPEG
            "ogg" -> ContentType("audio", "ogg")
            "wav" -> ContentType("audio", "wav")
            else -> ContentType.Application.OctetStream
        }
    }

    private suspend fun sendPacket(session: ClientSession, json: JSONObject) {
        try {
            session.sendMutex.withLock {
                session.ws.send(Frame.Text(json.toString()))
            }
        } catch (_: Exception) {
        }
    }

    private suspend fun sendAck(session: ClientSession, ackId: Int?, data: JSONObject) {
        if (ackId == null) return
        sendPacket(
            session,
            JSONObject().apply {
                put("ackId", ackId)
                put("data", data)
            }
        )
    }

    private suspend fun sendEvent(session: ClientSession, event: String, data: Any) {
        sendPacket(
            session,
            JSONObject().apply {
                put("event", event)
                put("data", data)
            }
        )
    }

    private suspend fun broadcastEvent(event: String, data: Any) {
        for (client in sessions.values) {
            sendEvent(client, event, data)
        }
    }

    private suspend fun emitPublicState() {
        val stateJson = store.getPublicStateJson()
        broadcastEvent("state:public", stateJson)
    }

    private suspend fun emitPlayerSelf(socketId: String?, playerToken: String?) {
        if (socketId == null || playerToken == null) return
        val client = sessions[socketId] ?: return
        val payload = store.getPlayerPayloadJson(playerToken) ?: return
        sendEvent(client, "player:self", payload)
    }

    private suspend fun emitAllPlayersSelf() {
        for ((sid, token) in store.getConnectedPlayerSockets()) {
            emitPlayerSelf(sid, token)
        }
    }

    private fun cancelAutoDraw() {
        autoDrawJob?.cancel()
        autoDrawJob = null
    }

    private suspend fun performDrawAndBroadcast(): JSONObject {
        val result = store.drawNextBall()
        val state = store.getPublicStateJson()
        val payload = JSONObject().apply {
            put("ok", true)
            put("number", result.number)
            put("ballCount", result.ballCount)
            put("remainingCount", result.remainingCount)
            put("newLineWinners", JSONArray().apply { result.newLineWinners.forEach { put(it.toJson()) } })
            put("newBingoWinners", JSONArray().apply { result.newBingoWinners.forEach { put(it.toJson()) } })
            put("pausedByWinner", result.pausedByWinner)
            put("state", state)
        }
        broadcastEvent("ball:drawn", payload)
        broadcastEvent("state:public", state)
        if (!store.autoDrawEnabled) {
            cancelAutoDraw()
        }
        return payload
    }

    private fun scheduleAutoDraw(initialDelayMs: Long) {
        cancelAutoDraw()
        if (!store.autoDrawEnabled) return
        autoDrawJob = serverScope.launch {
            var nextDelay = initialDelayMs
            while (isActive && store.autoDrawEnabled) {
                delay(nextDelay)
                if (!isActive || !store.autoDrawEnabled) break
                try {
                    performDrawAndBroadcast()
                    nextDelay = store.autoDrawIntervalMs
                } catch (_: Exception) {
                    store.setAutoDraw(false, null)
                    emitPublicState()
                    break
                }
            }
        }
    }

    private suspend fun handleWsText(session: ClientSession, rawText: String) {
        val packet = try {
            JSONObject(rawText)
        } catch (_: Exception) {
            return
        }

        val event = packet.optString("event", "")
        val payload = packet.optJSONObject("data") ?: JSONObject()
        val ackId = if (packet.has("ackId") && !packet.isNull("ackId")) packet.optInt("ackId") else null

        try {
            when (event) {
                "host:watch" -> {
                    session.role = "host"
                    val state = store.getPublicStateJson()
                    sendEvent(session, "state:public", state)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("state", state))
                }

                "player:join" -> {
                    val player = store.joinPlayer(
                        name = payload.optString("name"),
                        playerToken = payload.optString("playerToken"),
                        socketId = session.id
                    )
                    session.playerToken = player.token
                    session.role = "player"
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    val state = store.getPublicStateJson()
                    emitPublicState()
                    if (playerJson != null) sendEvent(session, "player:self", playerJson)
                    sendAck(
                        session,
                        ackId,
                        JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL).put("state", state)
                    )
                }

                "player:rejoin" -> {
                    val player = store.rejoinPlayer(
                        playerToken = payload.optString("playerToken"),
                        socketId = session.id
                    )
                    session.playerToken = player.token
                    session.role = "player"
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    val state = store.getPublicStateJson()
                    emitPublicState()
                    if (playerJson != null) sendEvent(session, "player:self", playerJson)
                    sendAck(
                        session,
                        ackId,
                        JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL).put("state", state)
                    )
                }

                "player:rename" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val player = store.renamePlayer(token, payload.optString("name"))
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL))
                }

                "player:leave" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    store.leavePlayer(token)
                    session.playerToken = null
                    emitPublicState()
                    sendAck(session, ackId, JSONObject().put("ok", true))
                }

                "cards:browse" -> {
                    val res = store.browseUnassignedCards(
                        searchCode = payload.optString("searchCode", ""),
                        numbersRaw = if (payload.has("numbers")) payload.get("numbers") else null,
                        page = payload.optInt("page", 1),
                        pageSize = payload.optInt("pageSize", 18)
                    )
                    sendAck(session, ackId, res)
                }

                "cards:claim" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val (player, cardJson) = store.claimCard(token, payload.optInt("cardId"))
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(
                        session,
                        ackId,
                        JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL).put("card", cardJson)
                    )
                }

                "cards:claimRandom" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val (player, addedCount) = store.claimRandomCards(token, payload.optInt("count", 1))
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(
                        session,
                        ackId,
                        JSONObject()
                            .put("ok", true)
                            .put("player", playerJson ?: JSONObject.NULL)
                            .put("addedCount", addedCount)
                    )
                }

                "cards:claimSeries" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val replace = payload.optBoolean("replaceExisting", true)
                    val player = store.claimFullSeries(token, replace)
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL))
                }

                "cards:claimCustom" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val numbersRaw = if (payload.has("numbers")) payload.get("numbers") else null
                    val (player, cardJson, generated) = store.claimCustomWithNumbers(token, numbersRaw)
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(
                        session,
                        ackId,
                        JSONObject()
                            .put("ok", true)
                            .put("player", playerJson ?: JSONObject.NULL)
                            .put("card", cardJson)
                            .put("generated", generated)
                    )
                }

                "cards:release" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val player = store.releaseCard(token, payload.optInt("cardId"))
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL))
                }

                "cards:releaseAll" -> {
                    val token = payload.optString("playerToken").ifBlank { session.playerToken }
                    val player = store.releaseAllCards(token)
                    val playerJson = store.getPlayerPayloadJson(player.token)
                    emitPublicState()
                    emitPlayerSelf(session.id, player.token)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("player", playerJson ?: JSONObject.NULL))
                }

                "cards:inspect" -> {
                    val cardJson = store.inspectCardJson(payload.optInt("cardId"))
                    sendAck(session, ackId, JSONObject().put("ok", true).put("card", cardJson))
                }

                "draw:next" -> {
                    val resultJson = performDrawAndBroadcast()
                    if (store.autoDrawEnabled) {
                        scheduleAutoDraw(store.autoDrawIntervalMs)
                    }
                    sendAck(session, ackId, resultJson)
                }

                "draw:autoStart" -> {
                    val interval = if (payload.has("intervalMs") && !payload.isNull("intervalMs")) {
                        payload.optLong("intervalMs", store.autoDrawIntervalMs)
                    } else null
                    store.setAutoDraw(true, interval)
                    val state = store.getPublicStateJson()
                    emitPublicState()
                    val firstDelay = if (store.drawnCount() == 0) 1200L else store.autoDrawIntervalMs
                    scheduleAutoDraw(firstDelay)
                    sendAck(session, ackId, JSONObject().put("ok", true).put("state", state))
                }

                "draw:autoStop" -> {
                    store.setAutoDraw(false, null)
                    cancelAutoDraw()
                    val state = store.getPublicStateJson()
                    emitPublicState()
                    sendAck(session, ackId, JSONObject().put("ok", true).put("state", state))
                }

                "draw:setInterval" -> {
                    val interval = payload.optLong("intervalMs", store.autoDrawIntervalMs)
                    store.setAutoDraw(store.autoDrawEnabled, interval)
                    if (store.autoDrawEnabled) {
                        scheduleAutoDraw(store.autoDrawIntervalMs)
                    }
                    val state = store.getPublicStateJson()
                    emitPublicState()
                    sendAck(session, ackId, JSONObject().put("ok", true).put("state", state))
                }

                "game:settings" -> {
                    val patch = payload.optJSONObject("patch") ?: payload
                    val settings = store.updateSettings(patch)
                    emitPublicState()
                    emitAllPlayersSelf()
                    sendAck(session, ackId, JSONObject().put("ok", true).put("settings", settings))
                }

                "game:reset" -> {
                    val keepCards = payload.optBoolean("keepCards", true)
                    cancelAutoDraw()
                    store.resetGame(keepCards)
                    val state = store.getPublicStateJson()
                    broadcastEvent("game:reset", JSONObject().put("keepCards", keepCards).put("state", state))
                    emitPublicState()
                    emitAllPlayersSelf()
                    sendAck(session, ackId, JSONObject().put("ok", true).put("state", state))
                }

                "host:kickPlayer" -> {
                    store.kickPlayerById(payload.optString("playerId"))
                    emitPublicState()
                    sendAck(session, ackId, JSONObject().put("ok", true))
                }
            }
        } catch (e: Exception) {
            sendAck(
                session,
                ackId,
                JSONObject().put("ok", false).put("error", e.message ?: "Error en el servidor")
            )
        }
    }
}
