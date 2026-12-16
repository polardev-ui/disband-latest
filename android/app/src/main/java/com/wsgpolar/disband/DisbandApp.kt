package com.wsgpolar.disband

import android.app.Application
import com.wsgpolar.disband.core.DisbandSupabase
import com.wsgpolar.disband.data.PushRegistrar
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** Holds the app-wide services created once per process. */
class AppContainer(private val context: Application) {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val presence = com.wsgpolar.disband.data.PresenceService(appScope)
    val dmUnread = com.wsgpolar.disband.data.DmUnreadStore(context)
    val closedDms = com.wsgpolar.disband.data.ClosedDmStore(context)
    val themeManager = com.wsgpolar.disband.core.ThemeManager(context)
    val turnService = com.wsgpolar.disband.data.TurnService()
    val notes = com.wsgpolar.disband.data.NotesService(appScope)
    val calls = com.wsgpolar.disband.call.CallManager(appScope, context)
    val music = com.wsgpolar.disband.data.MusicPresenceService(appScope, presence)

    val appState = com.wsgpolar.disband.state.AppState(
        scope = appScope,
        context = context,
        themeManager = themeManager,
        presence = presence,
        dmUnread = dmUnread,
        closedDms = closedDms,
        notes = notes,
        turnService = turnService,
        calls = calls,
        music = music,
    )

    fun begin() {
        DisbandSupabase.initialize(context)
        appState.begin()
        PushRegistrar.initialize(context)
        com.wsgpolar.disband.data.MessagingService.configure(calls)
    }
}

class DisbandApp : Application() {
    lateinit var container: AppContainer
        private set

    /** True while the full app is loaded, also when Disband closed after it started. */
    val isRunning: Boolean get() = ::container.isInitialized

    override fun onCreate() {
        super.onCreate()
        // Closed: no container, so nothing signs in, connects or rings.
        if (Shutdown.isOn()) {
            Shutdown.stopNotifications(this)
            return
        }
        com.wsgpolar.disband.ui.chat.MediaAspects.init(this)
        com.wsgpolar.disband.ui.chat.ChatCache.init(this)
        container = AppContainer(this)
        container.begin()
    }
}