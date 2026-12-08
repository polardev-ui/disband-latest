package com.wsgpolar.disband.core

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.user.UserSession
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.realtime.Realtime
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.realtime
import io.ktor.client.engine.okhttp.OkHttp
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Process-wide shared Supabase client.
 *
 * Sessions are persisted encrypted (see [PrefsSessionManager]) so a
 * signed-in user stays signed in across app launches.
 */
object DisbandSupabase {
    lateinit var client: SupabaseClient
        private set

    /** Json used for persisting the auth session. */
    val sessionJson = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    /** Must be called once from Application.onCreate. */
    fun initialize(context: Context) {
        if (::client.isInitialized) return
        client = createSupabaseClient(AppConfig.SUPABASE_URL, AppConfig.SUPABASE_ANON_KEY) {
            httpEngine = OkHttp.create()
            install(Auth) {
                autoLoadFromStorage = true
                autoSaveToStorage = true
                sessionManager = PrefsSessionManager(context.applicationContext)
            }
            install(Postgrest)
            install(Realtime)
        }
    }

    val auth: Auth
        get() = client.auth
    val postgrest: Postgrest
        get() = client.postgrest
    val realtime: Realtime
        get() = client.realtime
}

/**
 * Persists the Supabase session in EncryptedSharedPreferences (AES-256, key
 * in the Android Keystore), so the refresh/access tokens are not sitting in
 * plaintext XML. The one pre-encryption entry is migrated on first read so
 * existing installs stay signed in; the plaintext copy is deleted after a
 * successful move. If the encrypted file can't be opened (a Keystore key
 * lost after a restore, say) it is reset and opened again; only if the
 * Keystore is unusable altogether (broken hardware, some emulators) does it
 * fall back to app-private plaintext, and says so in the log, rather than
 * crash at launch or lock the user out.
 */
class PrefsSessionManager(context: Context) : SessionManager {
    private val appContext = context.applicationContext
    private val key = "supabase.session"

    private val encrypted: SharedPreferences by lazy {
        try {
            openEncrypted()
        } catch (first: Exception) {
            // A corrupt file or a key that no longer opens it: start it again.
            // The session in it is lost either way; signing in once fixes it.
            android.util.Log.w("PrefsSessionManager", "Resetting encrypted session storage", first)
            appContext.deleteSharedPreferences("disband_sessions_enc")
            openEncrypted()
        }
    }

    private fun openEncrypted(): SharedPreferences {
        val masterKey = MasterKey.Builder(appContext, MasterKey.DEFAULT_MASTER_KEY_ALIAS)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            appContext,
            "disband_sessions_enc",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    private fun legacyStore(): SharedPreferences =
        appContext.getSharedPreferences("disband_sessions", Context.MODE_PRIVATE)

    private fun store(): SharedPreferences {
        return try {
            val store = encrypted
            // One-time migration from the legacy plaintext file.
            val legacy = legacyStore()
            legacy.getString(key, null)?.let { raw ->
                if (!store.contains(key)) store.edit().putString(key, raw).apply()
                legacy.edit().remove(key).apply()
            }
            store
        } catch (e: Exception) {
            android.util.Log.e("PrefsSessionManager", "Encrypted session storage unavailable; using app-private storage", e)
            legacyStore()
        }
    }

    override suspend fun saveSession(session: UserSession) {
        val raw = DisbandSupabase.sessionJson.encodeToString(UserSession.serializer(), session)
        store().edit().putString(key, raw).apply()
    }

    override suspend fun loadSession(): UserSession {
        val raw = store().getString(key, null) ?: error("No stored session")
        return DisbandSupabase.sessionJson.decodeFromString(UserSession.serializer(), raw)
    }

    override suspend fun deleteSession() {
        runCatching { encrypted.edit().remove(key).apply() }
        runCatching { legacyStore().edit().remove(key).apply() }
    }
}

val MainDispatcher = Dispatchers.Default

/**
 * Unsubscribe and forget the channel.
 *
 * `unsubscribe()` alone leaves the channel registered with the client, and
 * `channel(topic)` hands back a registered channel instead of building a new
 * one. So a later join of the same topic got the dead instance, and anything
 * that briefly opened a topic the app was already listening on — a call's
 * "handled" to your own devices, a typing ping — was given the listener and
 * then shut it. Calls stopped ringing after the first one you answered, and
 * typing stopped showing after you typed.
 */
suspend fun RealtimeChannel.leave() {
    DisbandSupabase.realtime.removeChannel(this)
}