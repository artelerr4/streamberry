package io.github.viren070.aiostreams

import android.content.Context
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Channels for the playback and download foreground services. Android 8+ drops a
 * foreground notification whose channel is missing, then kills the app with
 * CannotPostForegroundServiceNotificationException. Creating them here, and
 * again immediately before startForeground, covers a channel the user deleted
 * while the service was not running: createNotificationChannel restores it.
 */
object Notifications {
    /** Media3's default id, so a channel already on the device keeps its settings. */
    const val PLAYBACK_CHANNEL = "default_channel_id"
    const val DOWNLOADS_CHANNEL = "downloads"

    fun ensure(context: Context) {
        playback(context)
        downloads(context)
    }

    fun playback(context: Context) {
        NotificationManagerCompat.from(context).createNotificationChannel(
            NotificationChannelCompat.Builder(PLAYBACK_CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(context.getString(R.string.channel_playback))
                .setShowBadge(false)
                .build(),
        )
    }

    fun downloads(context: Context) {
        NotificationManagerCompat.from(context).createNotificationChannel(
            NotificationChannelCompat.Builder(DOWNLOADS_CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(context.getString(R.string.channel_downloads))
                .build(),
        )
    }
}
