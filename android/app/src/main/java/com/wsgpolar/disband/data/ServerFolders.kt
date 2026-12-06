package com.wsgpolar.disband.data

import com.wsgpolar.disband.core.DisbandSupabase
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
data class ServerFolder(
    val id: String,
    val name: String = "Folder",
    val color: String = "#5865f2",
    val position: Int = 0,
)

@Serializable
data class ServerListState(
    @SerialName("server_id") val serverId: String,
    val position: Int = 0,
    @SerialName("folder_id") val folderId: String? = null,
)

/** The rail as the web arranges it: loose spaces first, then folders. */
data class RailLayout(
    val top: List<Server>,
    val folders: List<Pair<ServerFolder, List<Server>>>,
)

/** Where a space being moved would land. */
sealed interface SpaceDrop {
    data class Beside(val id: String, val before: Boolean) : SpaceDrop
    /** The end of a folder. */
    data class Folder(val id: String) : SpaceDrop
    /** The end of the loose spaces. */
    data object TopEnd : SpaceDrop
}

/**
 * Folders and the order of spaces, saved per account by the web and desktop
 * (server_folders and server_list_state). Android ignored both, so a phone
 * showed every space loose in join order and folders seemed not to sync.
 */
object ServerFolders {
    suspend fun load(): Pair<List<ServerFolder>, List<ServerListState>> {
        val client = DisbandSupabase.client
        val folders = client.from("server_folders")
            .select(Columns.list("id", "name", "color", "position")) { order("position", Order.ASCENDING) }
            .decodeList<ServerFolder>()
        val states = client.from("server_list_state")
            .select(Columns.list("server_id", "position", "folder_id"))
            .decodeList<ServerListState>()
        return folders to states
    }

    /** Same rules as computeRailLayout() on the web. */
    fun layout(servers: List<Server>, folders: List<ServerFolder>, states: List<ServerListState>): RailLayout {
        val byServer = states.associateBy { it.serverId }
        val live = folders.map { it.id }.toSet()
        val order = compareBy<Server>({ byServer[it.id]?.position ?: Int.MAX_VALUE }, { it.createdAt ?: "" })
        val top = servers.filter { s -> byServer[s.id]?.folderId.let { it == null || it !in live } }.sortedWith(order)
        val grouped = folders.sortedBy { it.position }.map { folder ->
            folder to servers.filter { byServer[it.id]?.folderId == folder.id }.sortedWith(order)
        }.filter { it.second.isNotEmpty() }
        return RailLayout(top, grouped)
    }

    /**
     * The new slots after dropping a space, as resolveServerDrop() on the web.
     * Null when that leaves everything where it was.
     */
    fun move(id: String, drop: SpaceDrop, layout: RailLayout): List<ServerListState>? {
        val top = layout.top.map { it.id }
        val members = layout.folders.associate { (folder, spaces) -> folder.id to spaces.map { it.id } }
        fun folderOf(space: String) = members.entries.firstOrNull { space in it.value }?.key
        fun ids(folder: String?) = if (folder == null) top else members[folder].orEmpty()

        val source = folderOf(id)
        val target: String?
        val list: List<String>
        when (drop) {
            is SpaceDrop.Beside -> {
                if (drop.id == id) return null
                target = folderOf(drop.id)
                list = ids(target).filter { it != id }.toMutableList().apply {
                    val index = indexOf(drop.id).takeIf { it >= 0 } ?: size
                    add(if (drop.before) index else minOf(index + 1, size), id)
                }
            }
            is SpaceDrop.Folder -> { target = drop.id; list = ids(target).filter { it != id } + id }
            SpaceDrop.TopEnd -> { target = null; list = top.filter { it != id } + id }
        }
        if (source == target && list == ids(source)) return null

        fun slots(ids: List<String>, folder: String?) = ids.mapIndexed { i, space -> ServerListState(space, i, folder) }
        return slots(list, target) + if (source == target) emptyList() else slots(ids(source).filter { it != id }, source)
    }

    suspend fun save(slots: List<ServerListState>) {
        val userId = DisbandSupabase.auth.currentUserOrNull()?.id ?: return
        val now = java.time.Instant.now().toString()
        val rows = slots.map {
            buildJsonObject {
                put("user_id", userId)
                put("server_id", it.serverId)
                put("position", it.position)
                put("folder_id", it.folderId) // null takes it out of its folder
                put("updated_at", now)
            }
        }
        DisbandSupabase.client.from("server_list_state").upsert(rows) { onConflict = "user_id,server_id" }
    }
}
