package com.wsgpolar.disband.ui.main

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.Squircle
import com.wsgpolar.disband.core.TimeFormat
import com.wsgpolar.disband.core.accentText
import com.wsgpolar.disband.data.AttachmentType
import com.wsgpolar.disband.data.Note
import com.wsgpolar.disband.data.StoredAttachment
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.chat.MediaViewer
import com.wsgpolar.disband.ui.chat.formatFileSize
import com.wsgpolar.disband.ui.components.TextButton
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The whole note, as on iOS: its picture or file, the words (tap them to
 * change them), and any links it mentions.
 */
@Composable
internal fun NoteEditor(app: AppState, note: Note, onClose: () -> Unit, onDelete: () -> Unit) {
    val palette = LocalPalette.current
    val uris = LocalUriHandler.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    // What it said when it was opened, to tell whether anything has changed.
    val original = rememberSaveable(note.id) { note.content }
    var text by rememberSaveable(note.id) { mutableStateOf(note.content) }
    var saving by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var discarding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var viewing by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val changed = text != original
    val canSave = changed && !saving && (text.isNotBlank() || note.attachmentUrl != null)

    LaunchedEffect(copied) { if (copied) { delay(1500); copied = false } }

    fun close() { if (changed) discarding = true else onClose() }
    fun openAttachment() { note.attachmentUrl?.let { runCatching { uris.openUri(it) } } }

    Dialog(
        onDismissRequest = ::close,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Column(
            Modifier.fillMaxSize().background(palette.background).statusBarsPadding().navigationBarsPadding().imePadding(),
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                EditorButton(Icons.Filled.Close, "Close", onClick = ::close)
                Text("Note", color = palette.textPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.weight(1f))
                EditorButton(Icons.Filled.Check, "Save", filled = canSave, enabled = canSave, busy = saving) {
                    saving = true
                    problem = null
                    scope.launch {
                        problem = app.notes.edit(note, text)
                        saving = false
                        if (problem == null) onClose()
                    }
                }
            }

            Column(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    // The empty space under a short note is part of the page:
                    // tapping it starts writing.
                    .clickable(remember { MutableInteractionSource() }, indication = null) { focus.requestFocus() }
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                if (note.isPicture) {
                    NotePicture(
                        note, tallest = 0.5f,
                        modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClickLabel = "Open") {
                            if (note.attachmentType == AttachmentType.Video) openAttachment() else viewing = true
                        },
                    )
                }
                note.fileLabel?.let { label ->
                    PageRow(Icons.Filled.Description, label, formatFileSize(note.attachmentSize), ::openAttachment)
                }
                BasicTextField(
                    value = text,
                    onValueChange = { text = it },
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "Note" },
                    textStyle = TextStyle(color = palette.textPrimary, fontSize = 17.sp, lineHeight = 25.sp),
                    cursorBrush = SolidColor(palette.accent),
                    decorationBox = { inner ->
                        Box {
                            if (text.isEmpty()) {
                                Text(if (note.attachmentUrl == null) "Write a note…" else "Add some words…",
                                    color = palette.textMuted, fontSize = 17.sp)
                            }
                            inner()
                        }
                    },
                )
                val links = remember(text) { NoteLinks.all(text) }
                if (links.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    links.forEach { link ->
                        PageRow(Icons.AutoMirrored.Filled.OpenInNew, NoteLinks.site(link), NoteLinks.path(link)) {
                            runCatching { uris.openUri(link) }
                        }
                    }
                }
            }

            problem?.let {
                Text(it, color = Brand.dnd, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 20.dp))
            }
            Row(
                Modifier.fillMaxWidth().padding(start = 20.dp, end = 14.dp, top = 6.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    TimeFormat.short(note.createdAt) + if (note.editedAt != null) " · edited" else "",
                    color = palette.textMuted, fontSize = 13.sp, modifier = Modifier.weight(1f),
                )
                if (text.isNotBlank()) {
                    EditorButton(if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy, if (copied) "Copied" else "Copy text") {
                        clipboard.setText(AnnotatedString(text))
                        copied = true
                    }
                }
                EditorButton(
                    if (note.pinned) Icons.Filled.PushPin else Icons.Outlined.PushPin,
                    if (note.pinned) "Unpin" else "Pin to top", filled = note.pinned,
                ) { scope.launch { app.notes.togglePin(note) } }
                EditorButton(Icons.Filled.DeleteOutline, "Delete") { deleting = true }
            }
        }

        if (viewing && note.attachmentUrl != null) {
            MediaViewer(
                StoredAttachment(url = note.attachmentUrl.orEmpty(), type = "image", name = note.attachmentName),
                onDismiss = { viewing = false },
                onOpenExternally = ::openAttachment,
            )
        }
        if (deleting) DeleteNoteDialog(onDismiss = { deleting = false }, onDelete = onDelete)
        if (discarding) AlertDialog(
            onDismissRequest = { discarding = false },
            title = { Text("Discard your changes?") },
            confirmButton = { TextButton(onClick = { discarding = false; onClose() }) { Text("Discard", color = Brand.dnd) } },
            dismissButton = { TextButton(onClick = { discarding = false }) { Text("Keep writing") } },
        )
    }
}

/** A squircle button, 36dp to look at and 48dp to touch. */
@Composable
private fun EditorButton(
    icon: ImageVector,
    label: String,
    filled: Boolean = false,
    enabled: Boolean = true,
    busy: Boolean = false,
    onClick: () -> Unit,
) {
    val palette = LocalPalette.current
    Box(
        Modifier.size(48.dp).clickable(
            remember { MutableInteractionSource() }, indication = null,
            enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick,
        ),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(38.dp).clip(Squircle).background(if (filled) palette.accent else palette.surface),
            contentAlignment = Alignment.Center,
        ) {
            if (busy) CircularProgressIndicator(Modifier.size(16.dp), color = palette.textSecondary, strokeWidth = 2.dp)
            else Icon(icon, label, modifier = Modifier.size(19.dp),
                tint = if (filled) Color.White else if (enabled) palette.textPrimary else palette.textMuted)
        }
    }
}

/** A link or a file, as a row to tap. */
@Composable
private fun PageRow(icon: ImageVector, title: String, detail: String?, onClick: () -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(palette.surface)
            .clickable(role = Role.Button, onClickLabel = "Open", onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = palette.accentText, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            detail?.let { Text(it, color = palette.textMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}
