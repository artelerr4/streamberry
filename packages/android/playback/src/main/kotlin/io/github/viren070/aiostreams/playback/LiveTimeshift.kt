package io.github.viren070.aiostreams.playback

import io.github.viren070.aiostreams.logs.AppLog
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URI
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

/**
 * Records a live channel on this device and serves a seekable HLS EVENT
 * playlist on the loopback. Pause keeps the recorder running; channel change
 * and stop delete the buffer. One origin connection, so provider limits stay.
 */
class LiveTimeshift(private val root: File) {
    private val lock = Object()
    private val running = AtomicBoolean(false)
    private val io = Executors.newCachedThreadPool { Thread(it, "live-timeshift").apply { isDaemon = true } }
    private var dir: File? = null
    private var server: ServerSocket? = null
    private var origin: String? = null
    private var playUrl: String? = null
    private val segments = mutableListOf<Segment>()
    private var mapFile: File? = null
    private var targetDuration = 6
    private var nextSeq = 0
    private val seen = mutableSetOf<String>()

    val activeUrl: String? get() = synchronized(lock) { playUrl }
    fun holds(url: String) = synchronized(lock) { origin == url && playUrl != null }

    fun start(url: String, headers: Map<String, String>): String? {
        if (holds(url)) return activeUrl
        stop()
        val folder = File(root, System.nanoTime().toString()).apply { mkdirs() }
        dir = folder
        origin = url
        running.set(true)
        val socket = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        server = socket
        val local = "http://127.0.0.1:${socket.localPort}/live.m3u8"
        playUrl = local
        io.execute { serve(socket) }
        io.execute { record(url, headers) }
        val ready = waitUntilReady()
        if (!ready) {
            AppLog.w(TAG, "timeshift did not fill; playing the live link")
            stop()
            return null
        }
        AppLog.i(TAG, "timeshift $local")
        return local
    }

    fun stop() {
        running.set(false)
        synchronized(lock) {
            playUrl = null
            origin = null
            segments.clear()
            seen.clear()
            mapFile = null
            nextSeq = 0
            lock.notifyAll()
        }
        runCatching { server?.close() }
        server = null
        dir?.deleteRecursively()
        dir = null
        root.listFiles()?.forEach { it.deleteRecursively() }
    }

    private fun waitUntilReady(): Boolean {
        val until = System.currentTimeMillis() + READY_MS
        synchronized(lock) {
            while (running.get() && segments.size < READY_SEGMENTS && System.currentTimeMillis() < until)
                lock.wait(200)
            return segments.size >= READY_SEGMENTS
        }
    }

    private fun record(url: String, headers: Map<String, String>) {
        try {
            val opened = open(url, headers) ?: return fail()
            val type = opened.contentType.orEmpty()
            val peek = readAtMost(opened.stream, 2048)
            val text = peek.toString(Charsets.UTF_8)
            if (text.trimStart().startsWith("#EXTM3U") || type.contains("mpegurl") || url.contains(".m3u8")) {
                val body = peek + opened.stream.readBytes()
                opened.close()
                recordHls(String(body, Charsets.UTF_8), opened.url, headers)
            } else {
                recordTs(opened, peek)
            }
        } catch (e: Exception) {
            if (running.get()) AppLog.w(TAG, "timeshift record: ${e.message}")
            fail()
        }
    }

    private fun recordHls(first: String, base: String, headers: Map<String, String>) {
        var mediaUrl = base
        var text = first
        if (first.contains("#EXT-X-STREAM-INF:")) {
            val variant = bestVariant(first, base) ?: return fail()
            val opened = open(variant, headers) ?: return fail()
            text = opened.stream.readBytes().toString(Charsets.UTF_8)
            mediaUrl = opened.url
            opened.close()
        }
        while (running.get()) {
            ingest(text, mediaUrl, headers)
            Thread.sleep(POLL_MS)
            if (!running.get()) return
            val opened = open(mediaUrl, headers) ?: continue
            text = opened.stream.readBytes().toString(Charsets.UTF_8)
            mediaUrl = opened.url
            opened.close()
        }
    }

    private fun ingest(text: String, base: String, headers: Map<String, String>) {
        val parsed = parseMedia(text, base)
        targetDuration = parsed.target
        parsed.map?.let { map ->
            if (mapFile == null) download(map, headers)?.let { bytes ->
                val file = File(dir, "map.mp4")
                file.writeBytes(bytes)
                mapFile = file
            }
        }
        for (segment in parsed.segments) {
            if (!running.get()) return
            if (!seen.add(segment.uri)) continue
            val bytes = download(segment.uri, headers) ?: continue
            addSegment(bytes, segment.durationMs, segment.discontinuity)
        }
    }

    private fun recordTs(opened: Opened, first: ByteArray) {
        val segmenter = TsSegmenter()
        segmenter.push(first).forEach { addSegment(it.bytes, it.durationMs, false) }
        val buf = ByteArray(64 * 1024)
        try {
            while (running.get()) {
                val n = opened.stream.read(buf)
                if (n < 0) break
                if (n > 0) segmenter.push(buf.copyOf(n)).forEach {
                    addSegment(it.bytes, it.durationMs, false)
                }
            }
        } finally {
            opened.close()
            segmenter.flush()?.let { addSegment(it.bytes, it.durationMs, false) }
        }
    }

    private fun addSegment(bytes: ByteArray, durationMs: Int, discontinuity: Boolean) {
        val folder = dir ?: return
        val seq = synchronized(lock) { nextSeq++ }
        val file = File(folder, "seg-$seq.ts")
        file.writeBytes(bytes)
        synchronized(lock) {
            segments += Segment(seq, durationMs.coerceAtLeast(500), file, discontinuity)
            evict()
            lock.notifyAll()
        }
    }

    private fun evict() {
        val maxMs = windowMs(dir?.usableSpace)
        fun duration() = segments.sumOf { it.durationMs }
        fun bytes() = segments.sumOf { it.file.length() }
        while (segments.size > 2 && (duration() > maxMs || bytes() > MAX_BYTES)) {
            val gone = segments.removeAt(0)
            gone.file.delete()
        }
    }

    private fun playlist(): String {
        synchronized(lock) {
            val target = max(targetDuration, segments.maxOfOrNull { (it.durationMs + 999) / 1000 } ?: 6)
            val lines = mutableListOf(
                "#EXTM3U",
                "#EXT-X-VERSION:6",
                "#EXT-X-TARGETDURATION:$target",
                "#EXT-X-MEDIA-SEQUENCE:${segments.firstOrNull()?.seq ?: 0}",
                "#EXT-X-PLAYLIST-TYPE:EVENT",
                "#EXT-X-INDEPENDENT-SEGMENTS",
            )
            if (mapFile != null) lines += "#EXT-X-MAP:URI=\"map.mp4\""
            for (segment in segments) {
                if (segment.discontinuity) lines += "#EXT-X-DISCONTINUITY"
                lines += "#EXTINF:${"%.3f".format(java.util.Locale.US, segment.durationMs / 1000.0)},"
                lines += segment.file.name
            }
            return lines.joinToString("\n", postfix = "\n")
        }
    }

    private fun serve(socket: ServerSocket) {
        while (running.get()) {
            val client = try {
                socket.accept()
            } catch (_: Exception) {
                return
            }
            io.execute {
                client.use { connection ->
                    val reader = BufferedReader(InputStreamReader(connection.getInputStream()))
                    val request = reader.readLine().orEmpty().split(' ')
                    while (!reader.readLine().isNullOrEmpty()) { }
                    val path = request.getOrNull(1)?.substringBefore('?').orEmpty()
                    val out = connection.getOutputStream()
                    when {
                        path.endsWith(".m3u8") -> {
                            val body = playlist().toByteArray()
                            out.write(http(200, "application/vnd.apple.mpegurl", body.size))
                            out.write(body)
                        }
                        path.endsWith("map.mp4") -> writeFile(out, mapFile, "video/mp4")
                        path.substringAfterLast('/').startsWith("seg-") ->
                            writeFile(out, File(dir, path.substringAfterLast('/')), "video/mp2t")
                        else -> out.write(http(404, "text/plain", 0))
                    }
                }
            }
        }
    }

    private fun writeFile(out: java.io.OutputStream, file: File?, type: String) {
        if (file == null || !file.exists()) {
            out.write(http(404, "text/plain", 0))
            return
        }
        val bytes = file.readBytes()
        out.write(http(200, type, bytes.size))
        out.write(bytes)
    }

    private fun fail() {
        running.set(false)
        synchronized(lock) { lock.notifyAll() }
    }

    private fun download(url: String, headers: Map<String, String>) =
        open(url, headers)?.use { it.stream.readBytes() }

    private fun open(url: String, headers: Map<String, String>): Opened? = try {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = true
        connection.connectTimeout = 10_000
        connection.readTimeout = 0
        headers.forEach { (k, v) -> connection.setRequestProperty(k, v) }
        if (connection.responseCode !in 200..299) {
            connection.disconnect()
            null
        } else Opened(connection, connection.url.toString())
    } catch (_: Exception) {
        null
    }

    private data class Segment(
        val seq: Int,
        val durationMs: Int,
        val file: File,
        val discontinuity: Boolean,
    )

    private class Opened(private val connection: HttpURLConnection, val url: String) {
        val contentType: String? = connection.contentType
        val stream = connection.inputStream
        fun close() = connection.disconnect()
        inline fun <T> use(block: (Opened) -> T): T = try {
            block(this)
        } finally {
            close()
        }
    }

    companion object {
        private const val TAG = "timeshift"
        private const val POLL_MS = 1_000L
        private const val READY_MS = 12_000L
        private const val READY_SEGMENTS = 2
        private const val MAX_BYTES = 1024L * 1024 * 1024
        private const val MIN_FREE = 512L * 1024 * 1024
        private const val TARGET_MS = 45 * 60_000

        fun windowMs(free: Long?): Int {
            if (free == null) return TARGET_MS
            val spare = (free - MIN_FREE).coerceAtLeast(0)
            return when {
                spare < 64L * 1024 * 1024 -> 10 * 60_000
                spare < 256L * 1024 * 1024 -> 20 * 60_000
                spare < 512L * 1024 * 1024 -> 30 * 60_000
                else -> TARGET_MS
            }
        }

        private fun http(code: Int, type: String, length: Int) =
            "HTTP/1.1 $code ${if (code == 200) "OK" else "Not Found"}\r\nContent-Type: $type\r\nContent-Length: $length\r\nConnection: close\r\n\r\n".toByteArray()

        internal fun bestVariant(master: String, base: String): String? {
            val lines = master.lines()
            var best: Pair<Int, String>? = null
            for (i in lines.indices) {
                val line = lines[i]
                if (!line.startsWith("#EXT-X-STREAM-INF:")) continue
                val height = Regex("RESOLUTION=\\d+x(\\d+)").find(line)?.groupValues?.get(1)?.toInt() ?: 0
                val bandwidth = Regex("BANDWIDTH=(\\d+)").find(line)?.groupValues?.get(1)?.toInt() ?: 0
                val uri = lines.getOrNull(i + 1)?.trim().orEmpty()
                if (uri.isEmpty() || uri.startsWith("#")) continue
                val score = height * 1_000_000 + bandwidth
                if (best == null || score > best.first) best = score to resolve(uri, base)
            }
            return best?.second
        }

        internal fun parseMedia(text: String, base: String): Parsed {
            var target = 6
            var map: String? = null
            var duration = 0
            var discontinuity = false
            val segments = mutableListOf<MediaSeg>()
            for (raw in text.lines()) {
                val line = raw.trim()
                when {
                    line.startsWith("#EXT-X-TARGETDURATION:") ->
                        target = line.substringAfter(':').toIntOrNull() ?: target
                    line.startsWith("#EXT-X-MAP:") ->
                        Regex("URI=\"([^\"]+)\"").find(line)?.groupValues?.get(1)?.let { map = resolve(it, base) }
                    line == "#EXT-X-DISCONTINUITY" -> discontinuity = true
                    line.startsWith("#EXTINF:") ->
                        duration = ((line.substringAfter(':').substringBefore(',').toDoubleOrNull() ?: 0.0) * 1000).toInt()
                    line.isNotEmpty() && !line.startsWith("#") -> {
                        segments += MediaSeg(duration, resolve(line, base), discontinuity)
                        duration = 0
                        discontinuity = false
                    }
                }
            }
            return Parsed(target, map, segments)
        }

        internal fun resolve(uri: String, base: String) = URI(base).resolve(uri).toString()

        private fun readAtMost(stream: java.io.InputStream, n: Int): ByteArray {
            val buf = ByteArray(n)
            var read = 0
            while (read < n) {
                val got = stream.read(buf, read, n - read)
                if (got < 0) break
                read += got
            }
            return if (read == n) buf else buf.copyOf(read)
        }
    }

    internal data class Parsed(val target: Int, val map: String?, val segments: List<MediaSeg>)
    internal data class MediaSeg(val durationMs: Int, val uri: String, val discontinuity: Boolean)
}

internal class TsSegmenter {
    private var pending = ByteArray(0)
    private var current = ByteArray(0)
    private var startedAt = 0L
    private var synced = false

    fun push(chunk: ByteArray): List<Cut> {
        pending += chunk
        if (!synced) {
            val sync = syncOffset()
            if (sync < 0) return emptyList()
            pending = pending.copyOfRange(sync, pending.size)
            synced = true
        }
        val out = mutableListOf<Cut>()
        var offset = 0
        while (offset + 188 <= pending.size) {
            if (pending[offset] != 0x47.toByte()) {
                synced = false
                pending = pending.copyOfRange(offset, pending.size)
                return out
            }
            val packet = pending.copyOfRange(offset, offset + 188)
            offset += 188
            val now = System.currentTimeMillis()
            val elapsed = if (startedAt == 0L) 0 else (now - startedAt).toInt()
            if (current.isNotEmpty() && randomAccess(packet) && (elapsed >= 2_000 || current.size >= 512 * 1024))
                out += take(elapsed.coerceAtLeast(2_000))
            if (startedAt == 0L) startedAt = now
            current += packet
            if (startedAt != 0L && now - startedAt >= 6_000) out += take((now - startedAt).toInt())
        }
        pending = pending.copyOfRange(offset, pending.size)
        return out
    }

    fun flush(): Cut? = if (current.isEmpty()) null else take(2_000)

    private fun take(durationMs: Int): Cut {
        val bytes = current
        current = ByteArray(0)
        startedAt = System.currentTimeMillis()
        return Cut(bytes, durationMs)
    }

    private fun syncOffset(): Int {
        val limit = minOf(pending.size, 188 * 3)
        for (i in 0 until limit) {
            if (pending[i] != 0x47.toByte()) continue
            if (i + 188 < pending.size && pending[i + 188] != 0x47.toByte()) continue
            return i
        }
        return -1
    }

    private fun randomAccess(packet: ByteArray): Boolean {
        val adaptation = (packet[3].toInt() shr 4) and 0x3
        if (adaptation < 2) return false
        val length = packet[4].toInt() and 0xff
        if (length < 1) return false
        return packet[5].toInt() and 0x40 != 0
    }

    data class Cut(val bytes: ByteArray, val durationMs: Int)
}
