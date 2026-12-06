package com.wsgpolar.disband.data

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import com.wsgpolar.disband.core.DisbandSupabase
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Custom emoji and stickers from spaces, as on the web (`src/lib/expressions.ts`)
 * and iOS (`ExpressionStore.swift`).
 *
 * Every space you're in is loaded once, so its emoji and stickers can be used
 * in any chat. A message carries a custom emoji as `<:name:id>` (or
 * `<a:name:id>`) and a sticker as an `attachments` entry of type "sticker"
 * whose `url` is the sticker's id. Anything from a space you're not in is
 * looked up by id (migration 0283 lets anyone signed in read both).
 */
object ExpressionStore {
    @Serializable
    data class CustomEmoji(
        val id: Long,
        val name: String,
        val url: String,
        @SerialName("server_id") val serverId: String,
    ) {
        val key: String get() = id.toString()
        val animated: Boolean get() = Regex("""\.(gif|webp|apng)(\?|$)""", RegexOption.IGNORE_CASE).containsMatchIn(url)
    }

    @Serializable
    data class SpaceSticker(
        val id: String,
        @SerialName("server_id") val serverId: String,
        val name: String,
        val tags: String? = null,
        val url: String,
        val format: String,
    )

    @Serializable
    data class Space(
        val id: String,
        val name: String,
        @SerialName("icon_url") val iconUrl: String? = null,
    )

    /** The name the picker and composer use, with ~1, ~2… when another space has it too. */
    data class Choice(val emoji: CustomEmoji, val label: String)

    @Serializable
    private data class Membership(@SerialName("server_id") val serverId: String)

    val spaces = mutableStateListOf<Space>()
    val emojiBySpace = mutableStateMapOf<String, List<CustomEmoji>>()
    val stickersBySpace = mutableStateMapOf<String, List<SpaceSticker>>()
    private val emojiById = mutableStateMapOf<String, CustomEmoji>()
    private val stickerById = mutableStateMapOf<String, SpaceSticker>()
    private val missingEmoji = mutableStateMapOf<String, Boolean>()
    private val missingStickers = mutableStateMapOf<String, Boolean>()
    val loaded = mutableStateOf(false)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val pendingEmoji = mutableSetOf<String>()
    private val pendingStickers = mutableSetOf<String>()
    private var flushJob: Job? = null
    private var loading = false

    private val client get() = DisbandSupabase.client
    private fun columns(spec: String) = Columns.raw(spec)

    /** Load the emoji and stickers of every space you're in (once; `force` reloads). */
    suspend fun loadMySpaces(force: Boolean = false) {
        if (loading || (loaded.value && !force)) return
        val userId = runCatching { DisbandSupabase.auth.currentUserOrNull()?.id }.getOrNull() ?: return
        loading = true
        try {
            val ids = client.from("server_members")
                .select(columns("server_id")) { filter { eq("user_id", userId) } }
                .decodeList<Membership>().map { it.serverId }.distinct()
            if (ids.isEmpty()) { loaded.value = true; return }
            coroutineScope {
                val spaceRows = async {
                    client.from("servers").select(columns("id, name, icon_url")) {
                        filter { isIn("id", ids) }
                        order("created_at", Order.ASCENDING)
                    }.decodeList<Space>()
                }
                val emojiRows = async {
                    client.from("custom_emoji").select(columns("id, name, url, server_id")) {
                        filter { isIn("server_id", ids) }
                        order("name", Order.ASCENDING)
                    }.decodeList<CustomEmoji>()
                }
                // Empty until migration 0283 is applied.
                val stickerRows = async {
                    runCatching {
                        client.from("server_stickers").select(columns("id, server_id, name, tags, url, format")) {
                            filter { isIn("server_id", ids) }
                            order("created_at", Order.ASCENDING)
                        }.decodeList<SpaceSticker>()
                    }.getOrDefault(emptyList())
                }
                val s = spaceRows.await()
                val e = emojiRows.await()
                val st = stickerRows.await()
                spaces.clear(); spaces.addAll(s)
                emojiBySpace.clear(); emojiBySpace.putAll(e.groupBy { it.serverId })
                stickersBySpace.clear(); stickersBySpace.putAll(st.groupBy { it.serverId })
                e.forEach { emojiById[it.key] = it }
                st.forEach { stickerById[it.id] = it }
            }
            loaded.value = true
        } catch (_: Exception) {
            // Offline or signed out: try again next time.
        } finally {
            loading = false
        }
    }

    // --- Sticker packs every build ships with (BUILT_IN_PACKS in src/lib/stickers.ts) ---

    private fun pack(id: String, name: String, vararg stickers: Triple<String, String, String>): Pair<Space, List<SpaceSticker>> {
        val list = stickers.map { (key, label, tags) ->
            SpaceSticker(
                id = "$id-$key", serverId = "builtin:$id", name = label, tags = tags,
                url = "https://www.disband.dev/stickers/$id/$id-$key.webp", format = "image",
            )
        }
        return Space(id = "builtin:$id", name = name, iconUrl = still(list.first())) to list
    }

    /** A small still picture for the picker, so opening it doesn't fetch 25 MB of animation. */
    fun still(sticker: SpaceSticker): String =
        if (sticker.serverId.startsWith("builtin:")) sticker.url.replace(".webp", "-still.webp") else sticker.url

    private val builtInPacks: List<Pair<Space, List<SpaceSticker>>> = listOf(
        pack(
            "spectre", "Spectre",
            Triple("hello", "Hello", "hello hi hey wave greetings 👋"),
            Triple("lol", "LOL", "lol laugh haha funny lmao 😂"),
            Triple("sad", "Sad", "sad cry crying tears upset 😢 😭"),
            Triple("love", "Love", "love heart hearts crush adore 😍 ❤️"),
            Triple("party", "Party", "party celebrate yay hype confetti jump 🎉"),
            Triple("typing", "Typing", "typing type keyboard laptop mash busy working coding ⌨️ 💻"),
            Triple("sleepy", "Sleepy", "sleepy sleep tired zzz night goodnight bed 😴 💤"),
            Triple("thinking", "Hmm", "hmm think thinking wonder confused question 🤔"),
            Triple("shocked", "Shocked", "shocked shock omg wow surprised scared what 😱 😮"),
            Triple("angry", "Angry", "angry mad rage furious grr 😠 😡 💢"),
            Triple("cool", "Cool", "cool sunglasses shades chill swag 😎"),
            Triple("dance", "Dance", "dance dancing groove vibe music disco 🕺 💃 🎶"),
            Triple("shrug", "Shrug", "shrug idk dunno whatever meh 🤷"),
        ),
        pack(
            "wisp", "Wisp",
            Triple("hi", "Hi", "hi hello hey wave 👋"),
            Triple("yay", "Yay", "yay hooray celebrate excited jump 🎉 ✨"),
            Triple("thanks", "Thanks", "thanks thank you ty grateful bow 🙏"),
            Triple("shy", "Shy", "shy blush embarrassed cute flustered 😳 ☺️"),
            Triple("sad", "Sad", "sad cry crying tears upset 😢 😭"),
            Triple("love", "Love", "love heart hug adore crush ❤️ 🥰"),
            Triple("please", "Please", "please pleading beg pretty please puppy eyes 🥺"),
            Triple("pout", "Pout", "pout hmph angry mad sulk grumpy 😤 😠"),
            Triple("sleepy", "Sleepy", "sleepy sleep tired zzz night goodnight 😴 💤"),
            Triple("wink", "Wink", "wink flirt cheeky playful 😉"),
        ),
    )
    private val builtInById = builtInPacks.flatMap { it.second }.associateBy { it.id }

    // --- Favourite and recent stickers ---

    /** Newest first. Both follow the account. */
    val favourites = mutableStateListOf<String>()
    val recent = mutableStateListOf<String>()
    private var prefsUser: String? = null

    @Serializable
    private data class StickerPrefsRow(
        @SerialName("user_id") val userId: String,
        @SerialName("favourite_stickers") val favouriteStickers: List<String>? = null,
        @SerialName("recent_stickers") val recentStickers: List<String>? = null,
    )

    private fun prefs(context: android.content.Context) =
        context.applicationContext.getSharedPreferences("disband_stickers", android.content.Context.MODE_PRIVATE)

    private fun read(context: android.content.Context, key: String): List<String> =
        prefs(context).getString("$key.$prefsUser", "").orEmpty().split(',').filter { it.isNotEmpty() }

    private fun write(context: android.content.Context, key: String, ids: List<String>) {
        prefs(context).edit().putString("$key.$prefsUser", ids.joinToString(",")).apply()
    }

    /** Shows what this phone remembers at once, then the account's own list. */
    suspend fun loadStickerPrefs(context: android.content.Context) {
        val uid = runCatching { DisbandSupabase.auth.currentUserOrNull()?.id }.getOrNull() ?: return
        if (prefsUser != uid) {
            prefsUser = uid
            favourites.clear(); favourites.addAll(read(context, "favourites"))
            recent.clear(); recent.addAll(read(context, "recent"))
        }
        val rows = runCatching {
            client.from("user_appearance").select(columns("user_id, favourite_stickers, recent_stickers")) {
                filter { eq("user_id", uid) }
            }.decodeList<StickerPrefsRow>()
        }.getOrNull() ?: return
        if (prefsUser != uid) return
        val saved = rows.firstOrNull()?.favouriteStickers
        if (saved != null) {
            favourites.clear(); favourites.addAll(saved)
            write(context, "favourites", saved)
        } else if (favourites.isNotEmpty()) savePrefs("favourite_stickers", favourites)
        val savedRecent = rows.firstOrNull()?.recentStickers
        if (savedRecent != null) {
            recent.clear(); recent.addAll(savedRecent)
            write(context, "recent", savedRecent)
        } else if (recent.isNotEmpty()) savePrefs("recent_stickers", recent)
    }

    fun toggleFavourite(context: android.content.Context, id: String) {
        if (!favourites.remove(id)) favourites.add(0, id)
        while (favourites.size > 200) favourites.removeAt(favourites.lastIndex)
        write(context, "favourites", favourites.toList())
        scope.launch { savePrefs("favourite_stickers", favourites) }
    }

    fun recordUse(context: android.content.Context, id: String) {
        recent.remove(id)
        recent.add(0, id)
        while (recent.size > 12) recent.removeAt(recent.lastIndex)
        write(context, "recent", recent.toList())
        scope.launch { savePrefs("recent_stickers", recent) }
    }

    private suspend fun savePrefs(column: String, ids: List<String>) {
        val uid = prefsUser ?: return
        // Not saved (offline, say): they're still on this phone.
        runCatching {
            client.from("user_appearance").upsert(
                kotlinx.serialization.json.buildJsonObject {
                    put("user_id", kotlinx.serialization.json.JsonPrimitive(uid))
                    put(column, kotlinx.serialization.json.JsonArray(ids.map { kotlinx.serialization.json.JsonPrimitive(it) }))
                },
            ) { onConflict = "user_id" }
        }
    }

    /** The built-in packs, then spaces that have stickers, in your space list's order. */
    fun stickerSpaces(): List<Pair<Space, List<SpaceSticker>>> =
        builtInPacks + spaces.mapNotNull { space -> stickersBySpace[space.id]?.takeIf { it.isNotEmpty() }?.let { space to it } }

    fun choices(): List<Choice> {
        val seen = HashMap<String, Int>()
        return spaces.flatMap { space ->
            (emojiBySpace[space.id] ?: emptyList()).map { emoji ->
                val n = seen.getOrDefault(emoji.name.lowercase(), 0)
                seen[emoji.name.lowercase()] = n + 1
                Choice(emoji, if (n == 0) emoji.name else "${emoji.name}~$n")
            }
        }
    }

    /** A custom emoji by id, or null while it's looked up (see [isEmojiMissing]). */
    fun emoji(id: String): CustomEmoji? {
        emojiById[id]?.let { return it }
        if (missingEmoji[id] != true) request(pendingEmoji, id)
        return null
    }

    fun isEmojiMissing(id: String) = missingEmoji[id] == true

    /** A space sticker by id, or null while it's looked up (see [isStickerMissing]). */
    fun sticker(id: String): SpaceSticker? {
        (builtInById[id] ?: stickerById[id])?.let { return it }
        if (missingStickers[id] != true) request(pendingStickers, id)
        return null
    }

    fun isStickerMissing(id: String) = missingStickers[id] == true

    private fun request(set: MutableSet<String>, id: String) {
        if (!set.add(id)) return
        if (flushJob?.isActive == true) return
        flushJob = scope.launch {
            delay(30)
            val emojiIds = pendingEmoji.toList(); pendingEmoji.clear()
            val stickerIds = pendingStickers.toList(); pendingStickers.clear()
            if (emojiIds.isNotEmpty()) {
                val numeric = emojiIds.mapNotNull { it.toLongOrNull() }
                val rows = runCatching {
                    if (numeric.isEmpty()) emptyList()
                    else client.from("custom_emoji").select(columns("id, name, url, server_id")) {
                        filter { isIn("id", numeric) }
                    }.decodeList<CustomEmoji>()
                }.getOrDefault(emptyList())
                rows.forEach { emojiById[it.key] = it }
                emojiIds.filter { emojiById[it] == null }.forEach { missingEmoji[it] = true }
            }
            if (stickerIds.isNotEmpty()) {
                val uuids = stickerIds.filter { Regex("^[0-9a-fA-F-]{36}$").matches(it) }
                val rows = runCatching {
                    if (uuids.isEmpty()) emptyList()
                    else client.from("server_stickers").select(columns("id, server_id, name, tags, url, format")) {
                        filter { isIn("id", uuids) }
                    }.decodeList<SpaceSticker>()
                }.getOrDefault(emptyList())
                rows.forEach { stickerById[it.id] = it }
                stickerIds.filter { stickerById[it] == null }.forEach { missingStickers[it] = true }
            }
        }
    }

    val TOKEN = Regex("""<a?:([a-zA-Z0-9_]{2,32}):(\d+)>""")
    private val CODE = Regex("```[\\s\\S]*?```|`[^`\\n]*`")
    private val LABEL = Regex("""(?<![<\w])(?<!<a):([a-zA-Z0-9_]{2,32}(?:~\d+)?):(?!\d)""")

    /** `:name:` and `:name~1:` in a message about to be sent become `<:name:id>` (code left alone). */
    fun encode(text: String): String {
        if (!text.contains(':')) return text
        val byLabel = choices().associateBy({ it.label.lowercase() }, { it.emoji })
        if (byLabel.isEmpty()) return text
        return mapOutsideCode(text) { part ->
            LABEL.replace(part) { m ->
                val emoji = byLabel[m.groupValues[1].lowercase()] ?: return@replace m.value
                "<${if (emoji.animated) "a" else ""}:${emoji.name}:${emoji.id}>"
            }
        }
    }

    /** The other way, for editing: `<:name:id>` back to what you'd type. */
    fun decode(text: String): String {
        val byId = choices().associateBy({ it.emoji.key }, { it.label })
        return TOKEN.replace(text) { m -> ":${byId[m.groupValues[2]] ?: m.groupValues[1]}:" }
    }

    /** For one-line previews: `<:name:id>` reads as `:name:`. */
    fun plain(text: String): String = TOKEN.replace(text) { ":${it.groupValues[1]}:" }

    private fun mapOutsideCode(text: String, transform: (String) -> String): String {
        val out = StringBuilder()
        var last = 0
        for (m in CODE.findAll(text)) {
            out.append(transform(text.substring(last, m.range.first)))
            out.append(m.value)
            last = m.range.last + 1
        }
        out.append(transform(text.substring(last)))
        return out.toString()
    }
}
