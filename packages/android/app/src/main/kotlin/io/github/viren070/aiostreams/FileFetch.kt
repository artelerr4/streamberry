package io.github.viren070.aiostreams

import android.util.Base64
import io.github.viren070.aiostreams.logs.AppLog
import java.util.concurrent.Executors
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * The page's `fetch` for addresses its WebView cannot read, such as a poster
 * that redirects to a CDN without CORS, or YouTube's player API.
 *
 * Thiatro: the phone startup wall harvests posters with `fetch`, and a
 * YouTube trailer can fall back to the same InnerTube clients the TV apps
 * use. Keep this when merging upstream Android.
 */
class FileFetch(private val send: (JsonObject) -> Unit) {
    private val worker = Executors.newFixedThreadPool(2) { Thread(it, "fetch") }
    private val client = OkHttpClient()

    fun fetch(
        request: String,
        url: String,
        method: String,
        headers: Map<String, String>,
        body: String?,
    ) = worker.execute {
        val answer = runCatching { fetchNow(url, method, headers, body) }
            .onFailure { AppLog.w(TAG, "fetch", it) }
            .getOrNull()
        send(buildJsonObject {
            put("type", "file-fetched")
            put("request", request)
            put("status", answer?.status ?: 0)
            put("data", answer?.data)
            putJsonObject("headers") {
                answer?.headers?.forEach { (name, value) -> put(name, value) }
            }
        })
    }

    fun release() = worker.shutdownNow()

    private class Answer(
        val status: Int,
        val headers: Map<String, String>,
        val data: String?,
    )

    private fun fetchNow(
        url: String,
        method: String,
        headers: Map<String, String>,
        body: String?,
    ): Answer? {
        if (!url.startsWith("https://") && !url.startsWith("http://")) return null
        val verb = method.uppercase().ifEmpty { "GET" }
        val builder = Request.Builder().url(url)
        for ((name, value) in headers) runCatching { builder.header(name, value) }
        val payload = body?.toRequestBody(
            (headers.entries.firstOrNull { it.key.equals("Content-Type", true) }?.value
                ?: "application/octet-stream").toMediaTypeOrNull()
        )
        when (verb) {
            "GET" -> builder.get()
            "HEAD" -> builder.head()
            "POST" -> builder.post(payload ?: ByteArray(0).toRequestBody(null))
            else -> builder.method(verb, payload)
        }
        return client.newCall(builder.build()).execute().use { response ->
            val declared = response.body.contentLength()
            if (declared > MAX_BYTES) return@use null
            val bytes = if (verb == "HEAD") {
                ByteArray(0)
            } else {
                val source = response.body.source()
                source.request(MAX_BYTES + 1L)
                if (source.buffer.size > MAX_BYTES) return@use null
                source.buffer.readByteArray()
            }
            val kept = mutableMapOf<String, String>()
            response.header("Content-Type")?.let { kept["Content-Type"] = it }
            response.header("Content-Range")?.let { kept["Content-Range"] = it }
            Answer(
                status = response.code,
                headers = kept,
                data = Base64.encodeToString(bytes, Base64.NO_WRAP),
            )
        }
    }

    private companion object {
        const val TAG = "FileFetch"
        const val MAX_BYTES = 8 * 1024 * 1024
    }
}
