package com.wsgpolar.disband.data

import android.content.Context
import android.media.MediaPlayer
import com.wsgpolar.disband.R
import com.wsgpolar.disband.core.DisbandSupabase
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The card that drops in at the top when a DM, mention or reply arrives while
 * the app is open (MessageBanner.swift on iOS).
 *
 * The server decides what is worth a notification (mutes, Do Not Disturb,
 * blocked people, per-space settings), so this shows exactly the pushes it
 * sends, in the app's own style instead of the system's.
 */
object MessageBanners {
    const val DURATION_MS = 5_000

    data class Item(
        val id: Long,
        val source: String?,
        val name: String,
        /** Where it was said, or how it concerns you ("#general", "mentioned you"). */
        val context: String?,
        val text: String,
        val avatarUrl: String?,
    )

    val current = MutableStateFlow<Item?>(null)

    /** True while the main screen is in front and can draw the card. */
    @Volatile
    var onScreen = false

    private var nextId = 1L

    fun show(context: Context, title: String, body: String, source: String?) {
        MessagingService.callScope.launch {
            val found = source?.let { withTimeoutOrNull(1_200) { describe(title, body, it) } }
            // Opened while we were looking up who sent it.
            if (source != null && ActiveChat.isShowing(source)) return@launch
            current.value = (found ?: Item(0, source, title, null, body, null)).copy(id = nextId++)
            runCatching {
                MediaPlayer.create(context.applicationContext, R.raw.notificationpop)?.apply {
                    setOnCompletionListener { it.release() }
                    start()
                }
            }
        }
    }

    fun dismiss(id: Long) {
        if (current.value?.id == id) current.value = null
    }

    @Serializable
    private data class Row(@SerialName("author_id") val authorId: String, val content: String? = null)

    /** A push says "Alex mentioned you"; the card shows Alex, and the words. */
    private suspend fun describe(title: String, body: String, source: String): Item? = try {
        coroutineScope {
            val me = DisbandSupabase.auth.currentUserOrNull()?.id.orEmpty()
            suspend fun latest(table: String, column: String): List<Row> = try {
                DisbandSupabase.client.from(table).select(Columns.raw("author_id, content")) {
                    filter { eq(column, source); neq("author_id", me) }
                    newestFirst()
                    limit(6)
                }.decodeList()
            } catch (e: CancellationException) { throw e } catch (_: Exception) { emptyList() }
            val dms = async { latest("dm_messages", "thread_id") }
            val groups = async { latest("group_messages", "group_id") }
            val channels = async { latest("messages", "channel_id") }
            val dm = dms.await()
            val rows = dm.ifEmpty { groups.await() + channels.await() }
            if (rows.isEmpty()) return@coroutineScope null
            val people = Database.profiles(rows.map { it.authorId })
            // The newest message by the person the push names.
            val match = rows.firstOrNull { row ->
                val name = people[row.authorId]?.name ?: return@firstOrNull false
                title == name || body.startsWith(name)
            } ?: rows.first()
            val author = people[match.authorId] ?: return@coroutineScope null
            val words = ExpressionStore.plain(match.content.orEmpty()).trim()
            Item(
                id = 0, source = source, name = author.name,
                context = when (title) {
                    "New mention" -> "mentioned you"
                    "New reply" -> "replied to you"
                    else -> title.takeIf { dm.isEmpty() }
                },
                text = words.ifEmpty { "Sent an attachment" },
                avatarUrl = author.avatarUrl,
            )
        }
    } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
}
