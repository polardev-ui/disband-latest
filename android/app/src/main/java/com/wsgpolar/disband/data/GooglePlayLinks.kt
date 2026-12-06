package com.wsgpolar.disband.data

import android.app.Activity
import android.content.Context
import android.net.Uri
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingProgram
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingProgramReportingDetailsParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.LaunchExternalLinkParams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Google Play's external content links programme: how the app may send a
 * buyer in the US to the Stripe checkout on disband.dev. Google asks for the
 * same three steps every time:
 *
 *  1. [available]: is the programme open to this user? Only for US accounts,
 *     and only once the app is enrolled in Play Console.
 *  2. [token]: a new external transaction token, made right before linking
 *     out. It goes to the server with the checkout request, and the server
 *     reports the purchase (and any renewals or refunds) to Google with it.
 *  3. [launch]: Google shows its own information screen, then opens the link.
 *
 * Paying itself still happens on Stripe; see src/lib/google-play-links.ts on
 * the website for the server's half.
 */
object GooglePlayLinks {
    private val lock = Mutex()
    private var client: BillingClient? = null
    private var availability: Pair<Boolean, Long>? = null
    private const val TIMEOUT_MS = 10_000L
    private const val AVAILABILITY_TTL_MS = 10 * 60_000L

    enum class Launch { Opened, Cancelled, Failed }

    /** A client connected to Google Play, or null if it couldn't connect. */
    private suspend fun connected(context: Context): BillingClient? = lock.withLock {
        client?.takeIf { it.isReady }?.let { return@withLock it }
        client?.endConnection()
        client = null
        val fresh = BillingClient.newBuilder(context.applicationContext)
            .enableBillingProgram(BillingProgram.EXTERNAL_CONTENT_LINK)
            .build()
        val ok = withTimeoutOrNull(TIMEOUT_MS) {
            suspendCancellableCoroutine { cont ->
                fresh.startConnection(object : BillingClientStateListener {
                    override fun onBillingSetupFinished(result: BillingResult) {
                        if (cont.isActive) cont.resume(result.responseCode == BillingResponseCode.OK)
                    }

                    override fun onBillingServiceDisconnected() {
                        if (cont.isActive) cont.resume(false)
                    }
                })
            }
        } == true
        if (!ok) {
            fresh.endConnection()
            return@withLock null
        }
        client = fresh
        fresh
    }

    /**
     * Whether Google lets this user be linked out to buy. Kept for ten
     * minutes, so screens can ask without waiting on Google each time.
     */
    suspend fun available(context: Context): Boolean {
        availability?.let { (value, at) -> if (System.currentTimeMillis() - at < AVAILABILITY_TTL_MS) return value }
        val c = connected(context) ?: return false
        val value = withTimeoutOrNull(TIMEOUT_MS) {
            suspendCancellableCoroutine<Boolean> { cont ->
                c.isBillingProgramAvailableAsync(BillingProgram.EXTERNAL_CONTENT_LINK) { result, _ ->
                    if (cont.isActive) cont.resume(result.responseCode == BillingResponseCode.OK)
                }
            }
        } ?: return false // couldn't tell: ask again next time
        availability = value to System.currentTimeMillis()
        return value
    }

    /** A new token for one link-out, or null. Never kept: Google wants a fresh one each time. */
    suspend fun token(context: Context): String? {
        val c = connected(context) ?: return null
        val params = BillingProgramReportingDetailsParams.newBuilder()
            .setBillingProgram(BillingProgram.EXTERNAL_CONTENT_LINK)
            .build()
        return withTimeoutOrNull(TIMEOUT_MS) {
            suspendCancellableCoroutine { cont ->
                c.createBillingProgramReportingDetailsAsync(params) { result, details ->
                    val token = details?.externalTransactionToken
                        ?.takeIf { result.responseCode == BillingResponseCode.OK && it.isNotBlank() }
                    if (cont.isActive) cont.resume(token)
                }
            }
        }
    }

    /** Google's information screen, then the checkout in the browser. */
    suspend fun launch(activity: Activity, url: String): Launch {
        val c = connected(activity) ?: return Launch.Failed
        val params = LaunchExternalLinkParams.newBuilder()
            .setBillingProgram(BillingProgram.EXTERNAL_CONTENT_LINK)
            .setLinkUri(Uri.parse(url))
            .setLinkType(LaunchExternalLinkParams.LinkType.LINK_TO_DIGITAL_CONTENT_OFFER)
            .setLaunchMode(LaunchExternalLinkParams.LaunchMode.LAUNCH_IN_EXTERNAL_BROWSER_OR_APP)
            .build()
        // No timeout: the buyer may take their time reading Google's screen.
        return withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { cont ->
                c.launchExternalLink(activity, params) { result ->
                    val outcome = when (result.responseCode) {
                        BillingResponseCode.OK -> Launch.Opened
                        BillingResponseCode.USER_CANCELED -> Launch.Cancelled
                        else -> Launch.Failed
                    }
                    if (cont.isActive) cont.resume(outcome)
                }
            }
        }
    }
}
