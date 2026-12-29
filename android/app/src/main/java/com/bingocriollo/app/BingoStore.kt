package com.bingocriollo.app

import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

data class BingoCard(
    val id: Int,
    val code: String,
    val seriesId: Int,
    val grid: Array<Array<Int?>>,
    val numbers: List<Int>,
    val signature: String
)

data class CardEval(
    val hits: Int,
    val missingForBingo: Int,
    val minMissingForLine: Int,
    val completedLines: Int,
    val completedRows: List<Int>,
    val hasLine: Boolean,
    val hasBingo: Boolean
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("hits", hits)
        put("missingForBingo", missingForBingo)
        put("minMissingForLine", minMissingForLine)
        put("completedLines", completedLines)
        put("completedRows", JSONArray(completedRows))
        put("hasLine", hasLine)
        put("hasBingo", hasBingo)
    }
}

data class BingoPlayer(
    val id: String,
    val token: String,
    var name: String,
    var socketId: String?,
    var online: Boolean,
    val cardIds: MutableList<Int> = mutableListOf(),
    val joinedAt: Long = System.currentTimeMillis()
)

data class WinnerEntry(
    val playerId: String,
    val playerName: String,
    val cardId: Int,
    val cardCode: String,
    val rowIndex: Int? = null,
    val onNumber: Int,
    val ballCount: Int
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("playerId", playerId)
        put("playerName", playerName)
        put("cardId", cardId)
        put("cardCode", cardCode)
        if (rowIndex != null) put("rowIndex", rowIndex)
        put("onNumber", onNumber)
        put("ballCount", ballCount)
    }
}

data class DrawResult(
    val number: Int,
    val ballCount: Int,
    val remainingCount: Int,
    val newLineWinners: List<WinnerEntry>,
    val newBingoWinners: List<WinnerEntry>,
    val pausedByWinner: Boolean
)

class BingoStore(initialSeries: Int = INITIAL_SERIES_COUNT) {

    companion object {
        const val MAX_CARDS_PER_PLAYER = 6
        private const val INITIAL_SERIES_COUNT = 100
        private const val EXPAND_SERIES_BATCH = 10
        private const val MIN_AVAILABLE_THRESHOLD = 120

        val COLUMN_RANGES = arrayOf(
            1..9,
            10..19,
            20..29,
            30..39,
            40..49,
            50..59,
            60..69,
            70..79,
            80..90
        )

        fun columnForNumber(num: Int): Int {
            if (num !in 1..90) return -1
            if (num == 90) return 8
            return num / 10
        }

        fun parseRequestedNumbers(raw: Any?): List<Int> {
            val out = sortedSetOf<Int>()
            when (raw) {
                is JSONArray -> {
                    for (i in 0 until raw.length()) {
                        val v = raw.optInt(i, -1)
                        if (v in 1..90) {
                            out.add(v)
                        } else {
                            val s = raw.optString(i, "").trim().toIntOrNull()
                            if (s != null && s in 1..90) out.add(s)
                        }
                    }
                }
                is String -> {
                    raw.split(Regex("[\\s,;\\-./]+")).forEach { part ->
                        val n = part.toIntOrNull()
                        if (n != null && n in 1..90) out.add(n)
                    }
                }
            }
            return out.toList()
        }
    }

    private val random = SecureRandom()

    var gameId: Int = 1
        private set
    var status: String = "lobby"
        private set

    private val remainingBalls = mutableListOf<Int>()
    private val drawnNumbers = mutableListOf<Int>()
    private val drawnSet = hashSetOf<Int>()

    var autoDrawEnabled: Boolean = false
        private set
    var autoDrawIntervalMs: Long = 4500L
        private set

    // Configuración
    private var lockCardsOnStart: Boolean = true
    private var pauseOnLine: Boolean = true
    private var pauseOnBingo: Boolean = true
    private var voiceStyle: String = "criollo"
    private var voiceEnabled: Boolean = true

    // Pool dinámico e ilimitado de cartones
    private var nextSeriesId: Int = 1
    private var nextCardId: Int = 1
    private val cardsById = LinkedHashMap<Int, BingoCard>()
    private val signatures = HashSet<String>()
    private val cardOwnerById = HashMap<Int, String>() // cardId -> playerToken

    // Jugadores sin límite
    private val playersByToken = LinkedHashMap<String, BingoPlayer>()
    private val playerTokenById = HashMap<String, String>()
    private val socketToToken = HashMap<String, String>()

    // Ganadores
    private val lineWinners = mutableListOf<WinnerEntry>()
    private var lineAnnounced = false
    private val bingoWinners = mutableListOf<WinnerEntry>()
    private var bingoAnnounced = false
    private val recordedLineCardIds = HashSet<Int>()
    private val recordedBingoCardIds = HashSet<Int>()

    init {
        resetDrumInternal()
        expandPoolInternal(initialSeries)
    }

    private fun randomHex(bytesLen: Int): String {
        val bytes = ByteArray(bytesLen)
        random.nextBytes(bytes)
        val sb = StringBuilder(bytesLen * 2)
        for (b in bytes) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    private fun <T> shuffleSecure(items: List<T>): MutableList<T> {
        val arr = items.toMutableList()
        for (i in arr.size - 1 downTo 1) {
            val j = random.nextInt(i + 1)
            val tmp = arr[i]
            arr[i] = arr[j]
            arr[j] = tmp
        }
        return arr
    }

    private fun resetDrumInternal() {
        remainingBalls.clear()
        remainingBalls.addAll(shuffleSecure((1..90).toList()))
        drawnNumbers.clear()
        drawnSet.clear()
        lineWinners.clear()
        lineAnnounced = false
        bingoWinners.clear()
        bingoAnnounced = false
        recordedLineCardIds.clear()
        recordedBingoCardIds.clear()
    }

    private fun buildSeriesCountMatrix(): Array<IntArray> {
        val colTotals = COLUMN_RANGES.map { it.last - it.first + 1 }
        repeat(50) {
            val counts = Array(6) { IntArray(9) { 1 } }
            val cardNeed = IntArray(6) { 6 }
            val colRem = IntArray(9) { c -> colTotals[c] - 6 }
            val colOrder = shuffleSecure((0..8).toList()).sortedByDescending { colRem[it] }
            var failed = false

            for (c in colOrder) {
                var rem = colRem[c]
                while (rem > 0) {
                    val eligible = mutableListOf<Int>()
                    var maxNeed = 0
                    for (k in 0 until 6) {
                        if (cardNeed[k] > 0 && counts[k][c] < 3) {
                            eligible.add(k)
                            if (cardNeed[k] > maxNeed) maxNeed = cardNeed[k]
                        }
                    }
                    if (eligible.isEmpty()) {
                        failed = true
                        break
                    }
                    val top = eligible.filter { cardNeed[it] == maxNeed }
                    val pick = top[random.nextInt(top.size)]
                    counts[pick][c] += 1
                    cardNeed[pick] -= 1
                    rem -= 1
                }
                if (failed) break
            }

            if (!failed && cardNeed.all { it == 0 }) {
                return counts
            }
        }
        error("No se pudo generar la serie de cartones")
    }

    private fun buildRowMaskForCard(colCounts: IntArray): Array<BooleanArray> {
        val mask = Array(3) { BooleanArray(9) { false } }
        val rowCounts = IntArray(3) { 0 }

        val cols3 = mutableListOf<Int>()
        val cols2 = mutableListOf<Int>()
        val cols1 = mutableListOf<Int>()
        for (c in 0 until 9) {
            when (colCounts[c]) {
                3 -> cols3.add(c)
                2 -> cols2.add(c)
                else -> cols1.add(c)
            }
        }

        for (c in cols3) {
            mask[0][c] = true
            mask[1][c] = true
            mask[2][c] = true
            rowCounts[0] += 1
            rowCounts[1] += 1
            rowCounts[2] += 1
        }

        for (c in shuffleSecure(cols2)) {
            val rows = shuffleSecure(listOf(0, 1, 2)).sortedBy { rowCounts[it] }
            mask[rows[0]][c] = true
            mask[rows[1]][c] = true
            rowCounts[rows[0]] += 1
            rowCounts[rows[1]] += 1
        }

        for (c in shuffleSecure(cols1)) {
            val rows = shuffleSecure(listOf(0, 1, 2))
                .filter { rowCounts[it] < 5 }
                .sortedBy { rowCounts[it] }
            val r = rows.first()
            mask[r][c] = true
            rowCounts[r] += 1
        }

        return mask
    }

    private fun populateCardGrid(mask: Array<BooleanArray>, colNumbers: List<List<Int>>): Pair<Array<Array<Int?>>, List<Int>> {
        val grid = Array(3) { arrayOfNulls<Int>(9) }
        val allNumbers = mutableListOf<Int>()

        for (c in 0 until 9) {
            val sorted = colNumbers[c].sorted()
            var idx = 0
            for (r in 0 until 3) {
                if (mask[r][c]) {
                    val value = sorted[idx++]
                    grid[r][c] = value
                    allNumbers.add(value)
                }
            }
        }
        allNumbers.sort()
        return grid to allNumbers
    }

    private fun generateSeriesInternal(seriesId: Int, startCardId: Int): List<BingoCard> {
        val counts = buildSeriesCountMatrix()
        val colPools = COLUMN_RANGES.map { range -> shuffleSecure(range.toList()) }
        val colOffsets = IntArray(9) { 0 }
        val cards = mutableListOf<BingoCard>()

        for (k in 0 until 6) {
            val mask = buildRowMaskForCard(counts[k])
            val colNums = mutableListOf<List<Int>>()
            for (c in 0 until 9) {
                val cnt = counts[k][c]
                val slice = colPools[c].subList(colOffsets[c], colOffsets[c] + cnt).toList()
                colOffsets[c] += cnt
                colNums.add(slice)
            }
            val (grid, numbers) = populateCardGrid(mask, colNums)
            val id = startCardId + k
            cards.add(
                BingoCard(
                    id = id,
                    code = id.toString().padStart(3, '0'),
                    seriesId = seriesId,
                    grid = grid,
                    numbers = numbers,
                    signature = numbers.joinToString(",")
                )
            )
        }
        return cards
    }

    private fun generateCardWithNumbersInternal(cardId: Int, req: List<Int>): BingoCard {
        val reqByCol = Array(9) { mutableListOf<Int>() }
        for (n in req) {
            val c = columnForNumber(n)
            reqByCol[c].add(n)
            if (reqByCol[c].size > 3) {
                val range = COLUMN_RANGES[c]
                error("Como máximo puede haber 3 números entre ${range.first} y ${range.last} en un mismo cartón")
            }
        }

        repeat(40) {
            val colCounts = IntArray(9) { c -> maxOf(1, reqByCol[c].size) }
            var sum = colCounts.sum()
            if (sum > 15) {
                error("La combinación pedida no entra en un cartón válido de 90 bolillas")
            }
            while (sum < 15) {
                val candidates = (0..8).filter { colCounts[it] < 3 }
                val pick = candidates[random.nextInt(candidates.size)]
                colCounts[pick] += 1
                sum += 1
            }

            val mask = buildRowMaskForCard(colCounts)
            val colNumbers = mutableListOf<List<Int>>()
            for (c in 0 until 9) {
                val needed = colCounts[c] - reqByCol[c].size
                val pool = COLUMN_RANGES[c].filter { it !in reqByCol[c] }
                val extras = shuffleSecure(pool).take(needed)
                colNumbers.add(reqByCol[c] + extras)
            }

            val (grid, numbers) = populateCardGrid(mask, colNumbers)
            val sig = numbers.joinToString(",")
            if (sig !in signatures) {
                return BingoCard(
                    id = cardId,
                    code = cardId.toString().padStart(3, '0'),
                    seriesId = 0,
                    grid = grid,
                    numbers = numbers,
                    signature = sig
                )
            }
        }
        error("No se pudo generar un cartón único con esa combinación")
    }

    private fun expandPoolInternal(seriesCount: Int = EXPAND_SERIES_BATCH) {
        repeat(seriesCount) {
            val sid = nextSeriesId++
            val startId = nextCardId
            val cards = generateSeriesInternal(sid, startId)
            nextCardId += cards.size
            for (card in cards) {
                cardsById[card.id] = card
                signatures.add(card.signature)
            }
        }
    }

    private fun ensureAvailablePoolInternal(minNeeded: Int = MIN_AVAILABLE_THRESHOLD) {
        val available = cardsById.size - cardOwnerById.size
        if (available < minNeeded) {
            val extraSeries = maxOf(EXPAND_SERIES_BATCH, ((minNeeded - available) + 5) / 6 + 4)
            expandPoolInternal(extraSeries)
        }
    }

    private fun canModifyCardsInternal(): Boolean {
        if (!lockCardsOnStart) return true
        return drawnNumbers.isEmpty() && status == "lobby"
    }

    private fun sanitizeName(raw: String?): String {
        val clean = (raw ?: "").trim().replace(Regex("\\s+"), " ").take(28)
        if (clean.isEmpty()) error("Ingresá tu nombre para jugar")
        return clean
    }

    private fun evaluateCardInternal(card: BingoCard): CardEval {
        var hits = 0
        var completedLines = 0
        var minMissingForLine = 5
        val completedRows = mutableListOf<Int>()

        for (r in 0 until 3) {
            var rowHits = 0
            for (c in 0 until 9) {
                val n = card.grid[r][c]
                if (n != null && n in drawnSet) {
                    rowHits += 1
                    hits += 1
                }
            }
            val missing = 5 - rowHits
            if (missing < minMissingForLine) minMissingForLine = missing
            if (rowHits == 5) {
                completedLines += 1
                completedRows.add(r)
            }
        }

        return CardEval(
            hits = hits,
            missingForBingo = 15 - hits,
            minMissingForLine = minMissingForLine,
            completedLines = completedLines,
            completedRows = completedRows,
            hasLine = completedLines > 0,
            hasBingo = hits == 15
        )
    }

    private fun serializeCardBasic(card: BingoCard): JSONObject {
        val gridJson = JSONArray()
        for (r in 0 until 3) {
            val rowJson = JSONArray()
            for (c in 0 until 9) {
                val v = card.grid[r][c]
                if (v == null) rowJson.put(JSONObject.NULL) else rowJson.put(v)
            }
            gridJson.put(rowJson)
        }
        return JSONObject().apply {
            put("id", card.id)
            put("code", card.code)
            put("seriesId", card.seriesId)
            put("grid", gridJson)
            put("numbers", JSONArray(card.numbers))
        }
    }

    private fun validateNumbersFilter(nums: List<Int>): Pair<Boolean, String?> {
        if (nums.isEmpty()) return false to null
        if (nums.size > 15) return false to "Podés elegir como máximo 15 números por cartón"
        val perCol = IntArray(9) { 0 }
        for (n in nums) {
            val c = columnForNumber(n)
            perCol[c] += 1
            if (perCol[c] > 3) {
                val r = COLUMN_RANGES[c]
                return false to "Un cartón de 90 números puede tener como máximo 3 números entre ${r.first} y ${r.last}"
            }
        }
        val minNeeded = perCol.sumOf { maxOf(1, it) }
        if (minNeeded > 15) {
            return false to "Esa combinación no deja lugar para las 9 columnas del cartón (máx. 15 números en total)"
        }
        return true to null
    }

    private fun requirePlayerInternal(token: String?): BingoPlayer {
        val key = token?.trim() ?: ""
        return playersByToken[key] ?: error("Primero ingresá tu nombre para participar")
    }

    @Synchronized
    fun joinPlayer(name: String?, playerToken: String?, socketId: String): BingoPlayer {
        val cleanName = sanitizeName(name)
        val trimmedToken = playerToken?.trim()?.takeIf { it.isNotEmpty() }
        val existing = trimmedToken?.let { playersByToken[it] }

        if (existing != null) {
            existing.name = cleanName
            existing.online = true
            val oldSid = existing.socketId
            if (oldSid != null && oldSid != socketId) {
                socketToToken.remove(oldSid)
            }
            existing.socketId = socketId
            socketToToken[socketId] = existing.token
            return existing
        }

        val token = trimmedToken ?: randomHex(12)
        val id = randomHex(6)
        val player = BingoPlayer(
            id = id,
            token = token,
            name = cleanName,
            socketId = socketId,
            online = true
        )
        playersByToken[token] = player
        playerTokenById[id] = token
        socketToToken[socketId] = token
        return player
    }

    @Synchronized
    fun rejoinPlayer(playerToken: String?, socketId: String): BingoPlayer {
        val token = playerToken?.trim() ?: ""
        val player = playersByToken[token] ?: error("Sesión no encontrada")
        val oldSid = player.socketId
        if (oldSid != null && oldSid != socketId) {
            socketToToken.remove(oldSid)
        }
        player.socketId = socketId
        player.online = true
        socketToToken[socketId] = token
        return player
    }

    @Synchronized
    fun renamePlayer(playerToken: String?, name: String?): BingoPlayer {
        val player = requirePlayerInternal(playerToken)
        player.name = sanitizeName(name)
        return player
    }

    @Synchronized
    fun disconnectSocket(socketId: String): Boolean {
        val token = socketToToken.remove(socketId) ?: return false
        val player = playersByToken[token] ?: return false
        if (player.socketId == socketId) {
            player.socketId = null
            player.online = false
            return true
        }
        return false
    }

    @Synchronized
    fun leavePlayer(playerToken: String?): Boolean {
        val key = playerToken?.trim() ?: return false
        val player = playersByToken.remove(key) ?: return false
        player.socketId?.let { socketToToken.remove(it) }
        for (cid in player.cardIds) {
            if (cardOwnerById[cid] == player.token) {
                cardOwnerById.remove(cid)
            }
        }
        playerTokenById.remove(player.id)
        return true
    }

    @Synchronized
    fun kickPlayerById(playerId: String?): Boolean {
        val token = playerTokenById[playerId?.trim() ?: ""] ?: error("Jugador no encontrado")
        return leavePlayer(token)
    }

    @Synchronized
    fun browseUnassignedCards(
        searchCode: String?,
        numbersRaw: Any?,
        page: Int,
        pageSize: Int
    ): JSONObject {
        ensureAvailablePoolInternal()

        val cleanCode = (searchCode ?: "").trim().removePrefix("#")
        val filterNumbers = parseRequestedNumbers(numbersRaw)
        val (validCustom, customError) = validateNumbersFilter(filterNumbers)

        val safePageSize = pageSize.coerceIn(6, 36)
        val safePage = maxOf(1, page)

        val matches = mutableListOf<BingoCard>()
        for (card in cardsById.values) {
            if (card.id in cardOwnerById) continue

            if (cleanCode.isNotEmpty()) {
                if (!card.code.contains(cleanCode) && !card.id.toString().contains(cleanCode)) {
                    continue
                }
            }

            if (filterNumbers.isNotEmpty()) {
                var allPresent = true
                for (reqNum in filterNumbers) {
                    if (reqNum !in card.numbers) {
                        allPresent = false
                        break
                    }
                }
                if (!allPresent) continue
            }

            matches.add(card)
        }

        val totalMatches = matches.size
        val totalPages = maxOf(1, (totalMatches + safePageSize - 1) / safePageSize)
        val clampedPage = minOf(safePage, totalPages)
        val start = (clampedPage - 1) * safePageSize
        val end = minOf(totalMatches, start + safePageSize)

        val cardsJson = JSONArray()
        for (i in start until end) {
            cardsJson.put(serializeCardBasic(matches[i]))
        }

        return JSONObject().apply {
            put("ok", true)
            put("cards", cardsJson)
            put("totalMatches", totalMatches)
            put("page", clampedPage)
            put("pageSize", safePageSize)
            put("totalPages", totalPages)
            put("filterNumbers", JSONArray(filterNumbers))
            put("canGenerateCustom", filterNumbers.isNotEmpty() && validCustom)
            put("customError", customError ?: JSONObject.NULL)
        }
    }

    @Synchronized
    fun claimCard(playerToken: String?, cardId: Int): Pair<BingoPlayer, JSONObject> {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.")
        }
        if (player.cardIds.size >= MAX_CARDS_PER_PLAYER) {
            error("Ya tenés el máximo de $MAX_CARDS_PER_PLAYER cartones")
        }
        val card = cardsById[cardId] ?: error("Ese cartón no existe")
        if (cardId in cardOwnerById) {
            error("El cartón #${card.code} ya fue elegido por otro jugador")
        }
        cardOwnerById[cardId] = player.token
        player.cardIds.add(cardId)
        player.cardIds.sort()
        ensureAvailablePoolInternal()
        return player to serializeCardBasic(card)
    }

    @Synchronized
    fun claimRandomCards(playerToken: String?, count: Int): Pair<BingoPlayer, Int> {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.")
        }
        val remainingSlots = MAX_CARDS_PER_PLAYER - player.cardIds.size
        if (remainingSlots <= 0) {
            error("Ya tenés el máximo de $MAX_CARDS_PER_PLAYER cartones")
        }
        val want = count.coerceIn(1, remainingSlots)
        ensureAvailablePoolInternal(maxOf(MIN_AVAILABLE_THRESHOLD, want + 30))

        val unassigned = cardsById.values.filter { it.id !in cardOwnerById }.toMutableList()
        var added = 0
        while (added < want && unassigned.isNotEmpty()) {
            val idx = random.nextInt(unassigned.size)
            val card = unassigned.removeAt(idx)
            cardOwnerById[card.id] = player.token
            player.cardIds.add(card.id)
            added += 1
        }
        player.cardIds.sort()
        ensureAvailablePoolInternal()
        return player to added
    }

    @Synchronized
    fun claimFullSeries(playerToken: String?, replaceExisting: Boolean): BingoPlayer {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.")
        }
        if (player.cardIds.isNotEmpty()) {
            if (!replaceExisting) {
                error("Liberá tus cartones actuales para elegir una serie completa de 6")
            }
            for (cid in player.cardIds) {
                cardOwnerById.remove(cid)
            }
            player.cardIds.clear()
        }

        ensureAvailablePoolInternal()
        val bySeries = HashMap<Int, MutableList<BingoCard>>()
        for (card in cardsById.values) {
            if (card.id in cardOwnerById || card.seriesId <= 0) continue
            bySeries.getOrPut(card.seriesId) { mutableListOf() }.add(card)
        }
        val complete = bySeries.values.filter { it.size == 6 }
        val chosen = if (complete.isNotEmpty()) {
            complete[random.nextInt(complete.size)]
        } else {
            val sid = nextSeriesId++
            val startId = nextCardId
            val fresh = generateSeriesInternal(sid, startId)
            nextCardId += fresh.size
            for (card in fresh) {
                cardsById[card.id] = card
                signatures.add(card.signature)
            }
            fresh
        }

        for (card in chosen) {
            cardOwnerById[card.id] = player.token
            player.cardIds.add(card.id)
        }
        player.cardIds.sort()
        ensureAvailablePoolInternal()
        return player
    }

    @Synchronized
    fun claimCustomWithNumbers(playerToken: String?, numbersRaw: Any?): Triple<BingoPlayer, JSONObject, Boolean> {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("El sorteo ya comenzó. Pedile al anfitrión si necesitás cambiar cartones.")
        }
        if (player.cardIds.size >= MAX_CARDS_PER_PLAYER) {
            error("Ya tenés el máximo de $MAX_CARDS_PER_PLAYER cartones")
        }

        val req = parseRequestedNumbers(numbersRaw)
        val (valid, err) = validateNumbersFilter(req)
        if (!valid) error(err ?: "Ingresá números válidos entre 1 y 90")

        for (card in cardsById.values) {
            if (card.id in cardOwnerById) continue
            if (req.all { it in card.numbers }) {
                cardOwnerById[card.id] = player.token
                player.cardIds.add(card.id)
                player.cardIds.sort()
                ensureAvailablePoolInternal()
                return Triple(player, serializeCardBasic(card), false)
            }
        }

        val cardId = nextCardId++
        val card = generateCardWithNumbersInternal(cardId, req)
        cardsById[card.id] = card
        signatures.add(card.signature)
        cardOwnerById[card.id] = player.token
        player.cardIds.add(card.id)
        player.cardIds.sort()
        return Triple(player, serializeCardBasic(card), true)
    }

    @Synchronized
    fun releaseCard(playerToken: String?, cardId: Int): BingoPlayer {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("No se pueden soltar cartones mientras el sorteo está en curso")
        }
        if (!player.cardIds.remove(cardId)) {
            error("Ese cartón no está en tu lista")
        }
        if (cardOwnerById[cardId] == player.token) {
            cardOwnerById.remove(cardId)
        }
        return player
    }

    @Synchronized
    fun releaseAllCards(playerToken: String?): BingoPlayer {
        val player = requirePlayerInternal(playerToken)
        if (!canModifyCardsInternal()) {
            error("No se pueden soltar cartones mientras el sorteo está en curso")
        }
        for (cid in player.cardIds) {
            if (cardOwnerById[cid] == player.token) {
                cardOwnerById.remove(cid)
            }
        }
        player.cardIds.clear()
        return player
    }

    @Synchronized
    fun drawNextBall(): DrawResult {
        if (remainingBalls.isEmpty()) {
            status = "finished"
            autoDrawEnabled = false
            error("Ya salieron las 90 bolillas")
        }

        val number = remainingBalls.removeAt(remainingBalls.size - 1)
        drawnNumbers.add(number)
        drawnSet.add(number)

        if (status == "lobby" || status == "paused") {
            status = "playing"
        }

        val newLineWinners = mutableListOf<WinnerEntry>()
        val newBingoWinners = mutableListOf<WinnerEntry>()

        for ((cardId, ownerToken) in cardOwnerById) {
            val card = cardsById[cardId] ?: continue
            val owner = playersByToken[ownerToken] ?: continue
            val ev = evaluateCardInternal(card)

            if (ev.hasLine && cardId !in recordedLineCardIds) {
                if (!lineAnnounced || lineWinners.all { it.ballCount == drawnNumbers.size }) {
                    recordedLineCardIds.add(cardId)
                    val entry = WinnerEntry(
                        playerId = owner.id,
                        playerName = owner.name,
                        cardId = card.id,
                        cardCode = card.code,
                        rowIndex = ev.completedRows.firstOrNull(),
                        onNumber = number,
                        ballCount = drawnNumbers.size
                    )
                    lineWinners.add(entry)
                    newLineWinners.add(entry)
                }
            }

            if (ev.hasBingo && cardId !in recordedBingoCardIds) {
                recordedBingoCardIds.add(cardId)
                val entry = WinnerEntry(
                    playerId = owner.id,
                    playerName = owner.name,
                    cardId = card.id,
                    cardCode = card.code,
                    onNumber = number,
                    ballCount = drawnNumbers.size
                )
                bingoWinners.add(entry)
                newBingoWinners.add(entry)
            }
        }

        var shouldPause = false
        if (newLineWinners.isNotEmpty() && !lineAnnounced) {
            lineAnnounced = true
            if (pauseOnLine) shouldPause = true
        }
        if (newBingoWinners.isNotEmpty()) {
            bingoAnnounced = true
            if (pauseOnBingo) shouldPause = true
        }

        if (remainingBalls.isEmpty()) {
            status = "finished"
            autoDrawEnabled = false
        } else if (shouldPause && autoDrawEnabled) {
            autoDrawEnabled = false
            status = "paused"
        }

        return DrawResult(
            number = number,
            ballCount = drawnNumbers.size,
            remainingCount = remainingBalls.size,
            newLineWinners = newLineWinners,
            newBingoWinners = newBingoWinners,
            pausedByWinner = shouldPause
        )
    }

    @Synchronized
    fun setAutoDraw(enabled: Boolean, intervalMs: Long?) {
        if (intervalMs != null) {
            autoDrawIntervalMs = intervalMs.coerceIn(2500L, 15000L)
        }
        if (enabled) {
            if (remainingBalls.isEmpty()) {
                error("Ya salieron las 90 bolillas. Iniciá un nuevo sorteo.")
            }
            autoDrawEnabled = true
            status = "playing"
        } else {
            autoDrawEnabled = false
            if (status == "playing" && drawnNumbers.isNotEmpty()) {
                status = "paused"
            }
        }
    }

    @Synchronized
    fun drawnCount(): Int = drawnNumbers.size

    @Synchronized
    fun updateSettings(patch: JSONObject): JSONObject {
        if (patch.has("lockCardsOnStart")) lockCardsOnStart = patch.optBoolean("lockCardsOnStart", lockCardsOnStart)
        if (patch.has("pauseOnLine")) pauseOnLine = patch.optBoolean("pauseOnLine", pauseOnLine)
        if (patch.has("pauseOnBingo")) pauseOnBingo = patch.optBoolean("pauseOnBingo", pauseOnBingo)
        if (patch.has("voiceEnabled")) voiceEnabled = patch.optBoolean("voiceEnabled", voiceEnabled)
        if (patch.has("voiceStyle")) {
            val s = patch.optString("voiceStyle")
            if (s == "criollo" || s == "clasico") voiceStyle = s
        }
        return settingsJsonInternal()
    }

    @Synchronized
    fun resetGame(keepCards: Boolean) {
        gameId += 1
        status = "lobby"
        autoDrawEnabled = false
        resetDrumInternal()
        if (!keepCards) {
            cardOwnerById.clear()
            for (player in playersByToken.values) {
                player.cardIds.clear()
            }
        }
    }

    @Synchronized
    fun inspectCardJson(cardId: Int): JSONObject {
        val card = cardsById[cardId] ?: error("Cartón no encontrado")
        val ownerToken = cardOwnerById[card.id]
        val owner = ownerToken?.let { playersByToken[it] }
        return serializeCardBasic(card).apply {
            put("ownerName", owner?.name ?: JSONObject.NULL)
            put("ownerId", owner?.id ?: JSONObject.NULL)
            put("eval", evaluateCardInternal(card).toJson())
        }
    }

    @Synchronized
    fun getPlayerPayloadJson(playerToken: String?): JSONObject? {
        val player = playersByToken[playerToken ?: ""] ?: return null
        val cardsArr = JSONArray()
        for (cid in player.cardIds) {
            val card = cardsById[cid] ?: continue
            val obj = serializeCardBasic(card)
            obj.put("eval", evaluateCardInternal(card).toJson())
            cardsArr.put(obj)
        }
        return JSONObject().apply {
            put("id", player.id)
            put("token", player.token)
            put("name", player.name)
            put("online", player.online)
            put("cardCount", cardsArr.length())
            put("maxCards", MAX_CARDS_PER_PLAYER)
            put("canModifyCards", canModifyCardsInternal())
            put("cards", cardsArr)
        }
    }

    @Synchronized
    fun getConnectedPlayerSockets(): List<Pair<String, String>> {
        val out = mutableListOf<Pair<String, String>>()
        for (player in playersByToken.values) {
            val sid = player.socketId
            if (sid != null) {
                out.add(sid to player.token)
            }
        }
        return out
    }

    @Synchronized
    fun playersCount(): Int = playersByToken.size

    private fun settingsJsonInternal(): JSONObject = JSONObject().apply {
        put("maxCardsPerPlayer", MAX_CARDS_PER_PLAYER)
        put("lockCardsOnStart", lockCardsOnStart)
        put("pauseOnLine", pauseOnLine)
        put("pauseOnBingo", pauseOnBingo)
        put("voiceStyle", voiceStyle)
        put("voiceEnabled", voiceEnabled)
    }

    private class PlayerSummaryRow(
        val id: String,
        val name: String,
        val online: Boolean,
        val cardCount: Int,
        val cardCodes: List<String>,
        val bestHits: Int,
        val minMissingLine: Int,
        val hasLine: Boolean,
        val hasBingo: Boolean
    )

    @Synchronized
    fun getPublicStateJson(): JSONObject {
        val rows = mutableListOf<PlayerSummaryRow>()
        var onlineCount = 0

        for (player in playersByToken.values) {
            if (player.online) onlineCount += 1
            var bestHits = 0
            var minMissingLine = 5
            var hasLine = false
            var hasBingo = false
            val codes = mutableListOf<String>()

            for (cid in player.cardIds) {
                val card = cardsById[cid] ?: continue
                codes.add(card.code)
                val ev = evaluateCardInternal(card)
                if (ev.hits > bestHits) bestHits = ev.hits
                if (ev.minMissingForLine < minMissingLine) minMissingLine = ev.minMissingForLine
                if (ev.hasLine) hasLine = true
                if (ev.hasBingo) hasBingo = true
            }

            rows.add(
                PlayerSummaryRow(
                    id = player.id,
                    name = player.name,
                    online = player.online,
                    cardCount = player.cardIds.size,
                    cardCodes = codes,
                    bestHits = bestHits,
                    minMissingLine = if (player.cardIds.isNotEmpty()) minMissingLine else 5,
                    hasLine = hasLine,
                    hasBingo = hasBingo
                )
            )
        }

        rows.sortWith(
            compareByDescending<PlayerSummaryRow> { it.hasBingo }
                .thenByDescending { it.hasLine }
                .thenByDescending { it.bestHits }
                .thenBy { it.name.lowercase() }
        )

        val playersArr = JSONArray()
        for (p in rows) {
            playersArr.put(
                JSONObject().apply {
                    put("id", p.id)
                    put("name", p.name)
                    put("online", p.online)
                    put("cardCount", p.cardCount)
                    put("cardCodes", JSONArray(p.cardCodes))
                    put("bestHits", p.bestHits)
                    put("minMissingLine", p.minMissingLine)
                    put("hasLine", p.hasLine)
                    put("hasBingo", p.hasBingo)
                }
            )
        }

        val linesArr = JSONArray().apply { lineWinners.forEach { put(it.toJson()) } }
        val bingosArr = JSONArray().apply { bingoWinners.forEach { put(it.toJson()) } }

        return JSONObject().apply {
            put("gameId", gameId)
            put("status", status)
            put("drawnNumbers", JSONArray(drawnNumbers))
            put("lastNumber", if (drawnNumbers.isNotEmpty()) drawnNumbers.last() else JSONObject.NULL)
            put("remainingCount", remainingBalls.size)
            put(
                "autoDraw",
                JSONObject().apply {
                    put("enabled", autoDrawEnabled)
                    put("intervalMs", autoDrawIntervalMs)
                }
            )
            put("settings", settingsJsonInternal())
            put("canModifyCards", canModifyCardsInternal())
            put(
                "poolStats",
                JSONObject().apply {
                    put("totalCards", cardsById.size)
                    put("assignedCards", cardOwnerById.size)
                    put("availableCards", cardsById.size - cardOwnerById.size)
                }
            )
            put("lineWinners", linesArr)
            put("bingoWinners", bingosArr)
            put("playersCount", rows.size)
            put("onlinePlayersCount", onlineCount)
            put("players", playersArr)
        }
    }
}
