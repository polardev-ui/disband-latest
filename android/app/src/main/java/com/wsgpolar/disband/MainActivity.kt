package com.wsgpolar.disband

import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import android.content.Intent
import android.os.Bundle
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.wsgpolar.disband.call.CallForegroundService
import com.wsgpolar.disband.core.AppConfig
import com.wsgpolar.disband.ui.AppRoot
import com.wsgpolar.disband.ui.ShutdownScreen
import com.wsgpolar.disband.ui.main.PendingNav
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class MainActivity : ComponentActivity() {
    companion object {
        internal const val EXTRA_INTERNAL_TOKEN = "com.wsgpolar.disband.INTERNAL_INTENT_TOKEN"
        internal val INTERNAL_INTENT_TOKEN: String = java.util.UUID.randomUUID().toString()

        private val _pendingNav = MutableStateFlow<PendingNav?>(null)
        val pendingNav: StateFlow<PendingNav?> = _pendingNav.asStateFlow()

        internal fun postPending(nav: PendingNav) {
            if (!nav.isBlank) _pendingNav.value = nav
        }

        fun consumePending() {
            _pendingNav.value = null
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!(application as DisbandApp).isRunning) {
            enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
            setContent { ShutdownScreen() }
            return
        }
        enableEdgeToEdge()
        // Open at closing time, or brought back after it: start over on the announcement.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (!Shutdown.isOn()) delay(Shutdown.millisLeft().coerceIn(1, 60_000))
                Shutdown.restart(this@MainActivity)
            }
        }
        // Only a fresh launch owns this intent. On a configuration change
        // Android replays the same intent, which used to reopen the invite
        // sheet or re-run notification navigation. onNewIntent handles any
        // genuinely new tap while the activity is alive.
        if (savedInstanceState == null) handleIntent(intent)
        val container = (application as DisbandApp).container
        setContent {
            AppRoot(container.appState, pendingNav = pendingNav, onPendingNavConsumed = { consumePending() })
        }
    }

    override fun onStart() {
        super.onStart()
        if (!(application as DisbandApp).isRunning) return
        (application as DisbandApp).container.music.setForeground(true)
        (application as DisbandApp).container.appState.onAppForeground()
    }

    override fun onStop() {
        super.onStop()
        if (!(application as DisbandApp).isRunning) return
        // Spotify is only shared while Disband is on screen, as on iOS.
        (application as DisbandApp).container.music.setForeground(false)
        (application as DisbandApp).container.appState.onAppBackground()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null || !(application as DisbandApp).isRunning) return
        val isInternal = intent.getStringExtra(EXTRA_INTERNAL_TOKEN) == INTERNAL_INTENT_TOKEN
        // Answer on the ring notification opens the app; the call screen
        // then answers once the microphone is allowed.
        if (isInternal && intent.getStringExtra(CallForegroundService.EXTRA_CALL_ACTION) == CallForegroundService.CALL_ACTION_ANSWER) {
            intent.removeExtra(CallForegroundService.EXTRA_CALL_ACTION)
            (application as DisbandApp).container.calls.requestAnswer()
            return
        }
        // Spotify sign-in coming back from the browser.
        intent.data?.takeIf { it.scheme == "disband" && it.host == "spotify-callback" }?.let { uri ->
            (application as DisbandApp).container.music.finishConnect(uri)
            return
        }
        // Back to Disband, after buying from the shop in the browser: the shop
        // refreshes as the app comes back, and picks out what was bought.
        intent.data?.takeIf { it.scheme == "disband" && it.host == "shop" }?.let { uri ->
            com.wsgpolar.disband.data.ShopReturn.item.value = uri.getQueryParameter("item")
            return
        }
        // Back from paying for Aero, Lite or Catalysts in the browser: the
        // plan and the space's Catalysts reload.
        intent.data?.takeIf { it.scheme == "disband" && it.host == "purchased" }?.let {
            (application as DisbandApp).container.let { c -> c.appScope.launch { c.appState.subscriptions.reload() } }
            com.wsgpolar.disband.data.ShopReturn.purchased.value += 1
            return
        }
        // 1) Deep link URI (https://www.disband.dev/server/CODE or disband://invite/CODE)
        intent.dataString?.let { uri ->
            AppConfig.INVITE_LINK_REGEX.find(uri)?.groupValues?.getOrNull(1)?.takeIf { it.isNotBlank() }?.let { code ->
                // MainScreen shows a join card for it. This used to be posted
                // as a thread id, which matched no conversation, so an invite
                // link opened the app and did nothing.
                postPending(PendingNav(inviteCode = code))
                return
            }
            // Generic source navigation from push data that arrived as a VIEW intent
            if (isInternal) {
                val source = intent.getStringExtra("source")
                if (!source.isNullOrBlank()) {
                    postPending(PendingNav(source = source))
                    return
                }
            }
        }
        if (!isInternal) return
        // 2) Extras placed by MessagingService (call push or message push)
        val callId = intent.getStringExtra("callId")
        if (callId != null) {
            // The push arrived while the app was dead, so nothing in-process
            // knows about this call, and the caller stops re-ringing after a few
            // seconds. Hand the push to CallManager (it waits for sign-in if
            // needed), but not for an old notification: that call is over.
            val from = intent.getStringExtra("from")
            val pushedAt = intent.getStringExtra("pushedAt")?.toLongOrNull()
            val name = intent.getStringExtra("callerName") ?: "Disband call"
            intent.removeExtra("callId")
            if (from != null && pushedAt != null && System.currentTimeMillis() - pushedAt < 45_000) {
                val calls = (application as DisbandApp).container.calls
                lifecycleScope.launch { runCatching { calls.handleCallPush(callId, from, name) } }
            }
            return
        }
        // 3) Single "source" extra without URI (standard message push)
        val source = intent.getStringExtra("source")
        if (!source.isNullOrBlank()) {
            postPending(PendingNav(source = source))
            return
        }
    }
}