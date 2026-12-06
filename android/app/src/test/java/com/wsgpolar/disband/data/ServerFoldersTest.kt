package com.wsgpolar.disband.data

import org.junit.Assert.assertEquals
import org.junit.Test

class ServerFoldersTest {
    private fun space(id: String, created: String = "2026-01-0${id.last()}") = Server(id = id, name = id, ownerId = "o", createdAt = created)

    @Test
    fun loose_spaces_follow_saved_order_and_folders_come_after() {
        val servers = listOf(space("a1"), space("b2"), space("c3"), space("d4"))
        val folders = listOf(ServerFolder(id = "f2", position = 1), ServerFolder(id = "f1", position = 0))
        val states = listOf(
            ServerListState("c3", position = 0),
            ServerListState("a1", position = 1),
            ServerListState("b2", position = 1, folderId = "f1"),
            ServerListState("d4", position = 0, folderId = "f1"),
        )
        val layout = ServerFolders.layout(servers, folders, states)
        assertEquals(listOf("c3", "a1"), layout.top.map { it.id })
        // Empty folder f2 is hidden; f1 lists its spaces in their own order.
        assertEquals(listOf("f1"), layout.folders.map { it.first.id })
        assertEquals(listOf("d4", "b2"), layout.folders[0].second.map { it.id })
    }

    @Test
    fun a_space_in_a_deleted_folder_falls_back_to_the_top() {
        val layout = ServerFolders.layout(
            listOf(space("a1"), space("b2")),
            emptyList(),
            listOf(ServerListState("b2", position = 0, folderId = "gone")),
        )
        assertEquals(listOf("b2", "a1"), layout.top.map { it.id })
    }

    private val rail = RailLayout(
        top = listOf(space("a1"), space("b2"), space("c3")),
        folders = listOf(ServerFolder(id = "f1") to listOf(space("d4"), space("e5"))),
    )

    private fun moved(id: String, drop: SpaceDrop) =
        ServerFolders.move(id, drop, rail)?.groupBy({ it.folderId }, { it.position to it.serverId })
            ?.mapValues { (_, slots) -> slots.sortedBy { it.first }.map { it.second } }

    @Test
    fun a_space_moves_within_its_list() {
        assertEquals(mapOf(null to listOf("c3", "a1", "b2")), moved("c3", SpaceDrop.Beside("a1", before = true)))
        assertEquals(mapOf(null to listOf("b2", "c3", "a1")), moved("a1", SpaceDrop.TopEnd))
    }

    @Test
    fun a_space_moves_in_and_out_of_a_folder() {
        assertEquals(
            mapOf("f1" to listOf("d4", "e5", "a1"), null to listOf("b2", "c3")),
            moved("a1", SpaceDrop.Folder("f1")),
        )
        assertEquals(
            mapOf(null to listOf("a1", "d4", "b2", "c3"), "f1" to listOf("e5")),
            moved("d4", SpaceDrop.Beside("a1", before = false)),
        )
    }

    @Test
    fun dropping_a_space_where_it_was_saves_nothing() {
        assertEquals(null, moved("a1", SpaceDrop.Beside("a1", before = true)))
        assertEquals(null, moved("a1", SpaceDrop.Beside("b2", before = true)))
        assertEquals(null, moved("e5", SpaceDrop.Folder("f1")))
    }
}
