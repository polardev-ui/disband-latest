package com.wsgpolar.disband

import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.wsgpolar.disband.data.PushRegistrar

/**
 * Disband closes at midnight US Eastern as Friday 18 December 2026 begins, the
 * same moment as the website (src/lib/shutdown.ts). From then on the app is only
 * the announcement. The switch is the phone's clock, so the update can go out
 * before that. To bring the app back, set CLOSES_AT to Long.MAX_VALUE.
 */
object Shutdown {
    /** 2026-12-18T00:00:00-05:00 */
    private const val CLOSES_AT = 1_797_570_000_000L

    fun isOn(now: Long = System.currentTimeMillis()): Boolean = now >= CLOSES_AT

    fun millisLeft(now: Long = System.currentTimeMillis()): Long = CLOSES_AT - now

    /** Clears what is showing and gives up the push token, so nothing more is delivered. */
    fun stopNotifications(context: Context) {
        context.getSystemService(NotificationManager::class.java)?.cancelAll()
        runCatching {
            PushRegistrar.initialize(context)
            if (FirebaseApp.getApps(context).isEmpty()) return
            val messaging = FirebaseMessaging.getInstance()
            messaging.isAutoInitEnabled = false
            messaging.deleteToken()
        }
    }

    /** Ends this process, with its connections and any call, and opens the app again. */
    fun restart(activity: Activity) {
        val launch = Intent.makeRestartActivityTask(activity.componentName)
        activity.startActivity(launch)
        Runtime.getRuntime().exit(0)
    }
}
