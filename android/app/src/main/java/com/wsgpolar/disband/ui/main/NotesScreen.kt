package com.wsgpolar.disband.ui.main

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridItemSpan
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Audiotrack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.core.Squircle
import com.wsgpolar.disband.core.TimeFormat
import com.wsgpolar.disband.core.accentText
import com.wsgpolar.disband.core.dockClearance
import com.wsgpolar.disband.data.AttachmentType
import com.wsgpolar.disband.data.MediaService
import com.wsgpolar.disband.data.Note
import com.wsgpolar.disband.data.OutgoingAttachment
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.chat.AttachmentSender
import com.wsgpolar.disband.ui.chat.SheetAction
import com.wsgpolar.disband.ui.chat.SheetGroup
import com.wsgpolar.disband.ui.chat.pastedMedia
import com.wsgpolar.disband.ui.chat.rememberAnimatedImageLoader
import com.wsgpolar.disband.ui.collectAsStateValue
import com.wsgpolar.disband.ui.components.CapsuleSearchField
import com.wsgpolar.disband.ui.components.ScreenHeader
import com.wsgpolar.disband.ui.components.SectionCaption
import com.wsgpolar.disband.ui.components.TextButton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Private notes, on a board, as on iOS: pinned ones first, then newest first.
 * The box at the bottom is for jotting, since most notes are only a word or
 * two; tapping a note opens the whole of it.
 */
@Composable
fun NotesScreen(app: AppState) {
    val palette = LocalPalette.current
    val notes by app.notes.notes.collectAsStateValue()
    val loading by app.notes.loading.collectAsStateValue()
    val hasMore by app.notes.hasMore.collectAsStateValue()
    val userId = app.currentUserId
    val scope = rememberCoroutineScope()
    var search by rememberSaveable { mutableStateOf("") }
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    var menuFor by remember { mutableStateOf<Note?>(null) }
    var deleting by remember { mutableStateOf<Note?>(null) }
    val query = search.trim()

    LaunchedEffect(userId) {
        if (userId != null) app.notes.start(userId)
    }
    LaunchedEffect(query) {
        if (query.isEmpty()) return@LaunchedEffect
        delay(300)
        app.notes.search(query)
    }

    val shown = remember(notes, query) { notes.filter { it.matches(query) } }
    val pinned = remember(shown) { shown.filter { it.pinned } }
    val rest = remember(shown) { shown.filterNot { it.pinned } }

    val grid = rememberLazyStaggeredGridState()
    // Page in older notes as the board nears its end.
    val nearEnd by remember {
        derivedStateOf {
            val info = grid.layoutInfo
            val last = info.visibleItemsInfo.maxOfOrNull { it.index } ?: 0
            info.totalItemsCount > 0 && last >= info.totalItemsCount - 4
        }
    }
    LaunchedEffect(nearEnd, hasMore, query, notes.size) {
        if (nearEnd && hasMore && query.isEmpty()) app.notes.loadMore()
    }

    Column(Modifier.fillMaxSize().background(palette.background)) {
        LazyVerticalStaggeredGrid(
            columns = StaggeredGridCells.Adaptive(132.dp),
            state = grid,
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalItemSpacing = 10.dp,
        ) {
            // These bring their own margins, so they reach past the grid's.
            item(key = "header", span = StaggeredGridItemSpan.FullLine) {
                ScreenHeader("Notes", subtitle = "Only you can see these", modifier = Modifier.pastMargins())
            }
            if (notes.isNotEmpty()) item(key = "search", span = StaggeredGridItemSpan.FullLine) {
                CapsuleSearchField(search, { search = it }, prompt = "Search notes", modifier = Modifier.pastMargins())
            }
            when {
                loading && notes.isEmpty() -> item(key = "loading", span = StaggeredGridItemSpan.FullLine) {
                    Box(Modifier.fillMaxWidth().padding(top = 60.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = palette.accent)
                    }
                }

                shown.isEmpty() -> item(key = "empty", span = StaggeredGridItemSpan.FullLine) { EmptyNotes(query) }

                else -> {
                    if (pinned.isNotEmpty()) {
                        item(key = "cap-pinned", span = StaggeredGridItemSpan.FullLine) {
                            SectionCaption("Pinned", Modifier.pastMargins())
                        }
                        items(pinned, key = { it.id }) { note ->
                            NoteCard(note, { openId = note.id }, { menuFor = note }, Modifier.animateItem())
                        }
                        if (rest.isNotEmpty()) item(key = "cap-rest", span = StaggeredGridItemSpan.FullLine) {
                            SectionCaption("Everything else", Modifier.pastMargins())
                        }
                    }
                    items(rest, key = { it.id }) { note ->
                        NoteCard(note, { openId = note.id }, { menuFor = note }, Modifier.animateItem())
                    }
                }
            }
        }

        // Always composed, so what's in it survives a search.
        NoteJotter(app, visible = query.isEmpty())
    }

    menuFor?.let { note ->
        NoteMenu(
            note,
            onDismiss = { menuFor = null },
            onTogglePin = { scope.launch { app.notes.togglePin(note) } },
            onDelete = { deleting = note },
        )
    }
    deleting?.let { note ->
        DeleteNoteDialog(onDismiss = { deleting = null }) { scope.launch { app.notes.delete(note) } }
    }
    openId?.let { id ->
        val note = notes.firstOrNull { it.id == id }
        if (note != null) NoteEditor(
            app, note,
            onClose = { openId = null },
            onDelete = {
                openId = null
                scope.launch { app.notes.delete(note) }
            },
        )
        else LaunchedEffect(id, loading) { if (!loading) openId = null }
    }
}

private fun Note.matches(query: String): Boolean =
    query.isEmpty() || content.contains(query, ignoreCase = true) ||
        attachmentName?.contains(query, ignoreCase = true) == true

/** Undoes the board's 20dp side margins for pieces that bring their own. */
private fun Modifier.pastMargins(): Modifier = layout { measurable, constraints ->
    val extra = 20.dp.roundToPx()
    val width = constraints.maxWidth + extra * 2
    val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
    layout(constraints.maxWidth, placeable.height) { placeable.place(-extra, 0) }
}

// MARK: - A note on the board

/** Its picture, the start of its words, and when it was written. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun NoteCard(note: Note, onOpen: () -> Unit, onMenu: () -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val link = remember(note.content) { NoteLinks.only(note.content) }
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(palette.surface)
            .combinedClickable(
                onClickLabel = "Open note",
                onClick = onOpen,
                onLongClickLabel = "Note options",
                onLongClick = onMenu,
            ),
    ) {
        if (note.isPicture) NotePicture(note, tallest = 0.75f)
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            note.fileLabel?.let { label ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(34.dp).clip(Squircle).background(palette.elevated),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            if (note.attachmentType == AttachmentType.Audio) Icons.Filled.Audiotrack else Icons.Filled.Description,
                            contentDescription = null, tint = palette.accentText, modifier = Modifier.size(17.dp),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Text(label, color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            if (link != null) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(NoteLinks.site(link), color = palette.accentText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    NoteLinks.path(link)?.let {
                        Text(it, color = palette.textMuted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            } else if (note.content.isNotBlank()) {
                // Most notes are a word or two, so those are set larger.
                val short = note.content.length <= 28 && note.attachmentUrl == null
                val emoji = short && note.content.length <= 12 && note.content.none { it.isLetterOrDigit() || it.code < 128 }
                Text(
                    note.content,
                    color = palette.textPrimary,
                    fontSize = if (emoji) 36.sp else if (short) 20.sp else 15.sp,
                    lineHeight = if (emoji) 42.sp else if (short) 25.sp else 20.sp,
                    fontWeight = if (short) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 10,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(TimeFormat.compact(note.createdAt), color = palette.textMuted, fontSize = 12.sp)
        }
    }
}

/** Shapes of pictures seen so far, so scrolling back never makes the board jump. */
private val pictureShapes = mutableStateMapOf<String, Float>()

/** A picture, or a video's first frame, in its own shape: cropped only when it is very tall. */
@Composable
internal fun NotePicture(note: Note, tallest: Float, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val url = note.attachmentUrl ?: return
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio((pictureShapes[url] ?: 1f).coerceAtLeast(tallest))
            .background(palette.elevated),
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            model = url,
            imageLoader = rememberAnimatedImageLoader(),
            contentDescription = if (note.attachmentType == AttachmentType.Video) "Video" else "Picture",
            contentScale = ContentScale.Crop,
            onSuccess = { state ->
                val drawable = state.result.drawable
                if (drawable.intrinsicWidth > 0 && drawable.intrinsicHeight > 0) {
                    pictureShapes[url] = drawable.intrinsicWidth.toFloat() / drawable.intrinsicHeight
                }
            },
            modifier = Modifier.fillMaxSize(),
        )
        if (note.attachmentType == AttachmentType.Video) {
            Box(
                Modifier.size(48.dp).clip(Squircle).background(Color.Black.copy(alpha = 0.55f)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.PlayArrow, null, tint = Color.White, modifier = Modifier.size(26.dp)) }
        }
    }
}

internal val Note.isPicture: Boolean
    get() = attachmentUrl != null &&
        (attachmentType == null || attachmentType == AttachmentType.Image ||
            attachmentType == AttachmentType.Gif || attachmentType == AttachmentType.Video)

/** The name to show for something that isn't a picture or a video. */
internal val Note.fileLabel: String?
    get() {
        val url = attachmentUrl ?: return null
        if (isPicture) return null
        if (attachmentType == AttachmentType.Poll) return "Poll"
        return attachmentName?.ifBlank { null } ?: Uri.parse(url).lastPathSegment ?: "File"
    }

/** Finding the web addresses in a note. */
internal object NoteLinks {
    private val address = Regex("https?://[^\\s<>\"]+", RegexOption.IGNORE_CASE)

    fun all(text: String): List<String> =
        address.findAll(text).map { it.value.trimEnd('.', ',', ')', '!', '?', ';', ':', '\'') }.distinct().toList()

    /** The address, when it is all the note says. */
    fun only(text: String): String? = text.trim().takeIf { address.matches(it) }

    fun site(link: String): String = Uri.parse(link).host?.removePrefix("www.") ?: link

    fun path(link: String): String? = Uri.parse(link).path?.takeIf { it.isNotEmpty() && it != "/" }
}

@Composable
private fun EmptyNotes(query: String) {
    val palette = LocalPalette.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(top = 60.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(if (query.isEmpty()) "Nothing here yet" else "No notes found",
            color = palette.textPrimary, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        Text(
            if (query.isEmpty()) "Jot down a thought or save a photo below. Your notes are on your computer too."
            else "Nothing you've written mentions “$query”.",
            color = palette.textMuted, fontSize = 14.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
    }
}

// MARK: - Options

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoteMenu(note: Note, onDismiss: () -> Unit, onTogglePin: () -> Unit, onDelete: () -> Unit) {
    val palette = LocalPalette.current
    val clipboard = LocalClipboardManager.current
    val uris = LocalUriHandler.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.surface,
    ) {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 20.dp).navigationBarsPadding()) {
            SheetGroup {
                SheetAction(if (note.pinned) "Unpin" else "Pin to top", Icons.Filled.PushPin, palette) { onTogglePin(); onDismiss() }
                if (note.content.isNotBlank()) {
                    SheetAction("Copy text", Icons.Filled.ContentCopy, palette) {
                        clipboard.setText(AnnotatedString(note.content)); onDismiss()
                    }
                }
                NoteLinks.only(note.content)?.let { link ->
                    SheetAction("Open link", Icons.AutoMirrored.Filled.OpenInNew, palette) {
                        runCatching { uris.openUri(link) }; onDismiss()
                    }
                }
                SheetAction("Delete", Icons.Filled.Delete, palette, destructive = true) { onDelete(); onDismiss() }
            }
        }
    }
}

@Composable
internal fun DeleteNoteDialog(onDismiss: () -> Unit, onDelete: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Delete this note?") },
        text = { Text("It can't be brought back.") },
        confirmButton = { TextButton(onClick = { onDismiss(); onDelete() }) { Text("Delete", color = Brand.dnd) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// MARK: - Writing

/**
 * The writing box: the chat's message box, for yourself. A photo or video
 * waits in it until the note is saved.
 */
@Composable
private fun NoteJotter(app: AppState, visible: Boolean) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val error by app.notes.error.collectAsStateValue()
    val field = rememberSaveable(saver = TextFieldState.Saver) { TextFieldState() }
    val text = field.text.toString()
    val media = remember { AttachmentSender("note", "") }
    var focused by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    val staged = media.staged.lastOrNull()
    val canSave = !saving && (text.isNotBlank() || staged != null)
    val border by androidx.compose.animation.animateColorAsState(
        if (focused) palette.accent.copy(alpha = 0.7f) else Color.White.copy(alpha = 0.07f), label = "noteFocus",
    )
    // A note holds one picture: a new one takes the old one's place.
    LaunchedEffect(media.staged) { media.staged.dropLast(1).forEach { media.unstage(it) } }
    LaunchedEffect(field) {
        var first = true
        snapshotFlow { field.text.toString() }.collect {
            if (!first && it.isNotEmpty()) app.notes.report(null)
            first = false
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) media.stage(listOf(uri))
    }

    fun save() {
        if (!canSave) return
        saving = true
        val sent = text
        scope.launch {
            try {
                val attachment = staged?.let { uploadForNote(context, it, app.subscriptions.entitlements.maxUploadBytes) }
                // Kept in the box until it is safely saved.
                if (app.notes.send(sent, attachment)) {
                    if (field.text.toString() == sent) field.clearText()
                    media.clear()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.notes.report(e.message ?: "Couldn't save that note.")
            } finally {
                saving = false
            }
        }
    }

    if (!visible) return
    Column(
        Modifier
            .fillMaxWidth()
            .background(palette.background)
            // Above the dock, or above the keyboard once it's up: never both.
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets(bottom = dockClearance())))
            .padding(top = 6.dp, bottom = 8.dp),
    ) {
        error?.let {
            Text(it, color = Brand.dnd, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp))
        }
        Column(
            Modifier
                .padding(horizontal = 12.dp)
                .fillMaxWidth()
                .animateContentSize()
                .clip(RoundedCornerShape(24.dp))
                .background(palette.elevated)
                .border(1.dp, border, RoundedCornerShape(24.dp)),
        ) {
            if (staged != null) StagedPicture(staged, enabled = !saving) { media.unstage(staged) }
            Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.Bottom) {
                IconButton(
                    onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
                    enabled = !saving,
                    modifier = Modifier.size(width = 46.dp, height = 52.dp),
                ) { Icon(Icons.Outlined.Image, "Add a photo or video", tint = palette.textSecondary, modifier = Modifier.size(22.dp)) }
                BasicTextField(
                    state = field,
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 52.dp)
                        .onFocusChanged { focused = it.isFocused }
                        .pastedMedia(media.takeIf { !saving }, context)
                        .padding(vertical = 15.dp, horizontal = 4.dp)
                        .semantics { contentDescription = "Write a note" },
                    textStyle = TextStyle(color = palette.textPrimary, fontSize = 17.sp, lineHeight = 22.sp),
                    cursorBrush = SolidColor(palette.accent),
                    lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = 6),
                    decorator = { inner ->
                        Box {
                            if (text.isEmpty()) Text("Write a note…", color = palette.textMuted, fontSize = 17.sp, maxLines = 1)
                            inner()
                        }
                    },
                )
                AnimatedVisibility(visible = canSave || saving) {
                    IconButton(onClick = ::save, enabled = canSave, modifier = Modifier.size(width = 50.dp, height = 52.dp)) {
                        Box(
                            Modifier.size(width = 44.dp, height = 36.dp).clip(RoundedCornerShape(12.dp)).background(palette.accent),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (saving) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                            else Icon(Icons.Filled.Check, "Save note", tint = Color.White, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StagedPicture(uri: Uri, enabled: Boolean, onRemove: () -> Unit) {
    val palette = LocalPalette.current
    Box(Modifier.padding(start = 12.dp, top = 12.dp).size(84.dp).clip(RoundedCornerShape(14.dp)).background(palette.surface)) {
        AsyncImage(
            model = uri,
            imageLoader = rememberAnimatedImageLoader(),
            contentDescription = "Added picture",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        IconButton(onClick = onRemove, enabled = enabled, modifier = Modifier.align(Alignment.TopEnd).size(36.dp)) {
            Box(
                Modifier.size(24.dp).clip(Squircle).background(Color.Black.copy(alpha = 0.6f)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Filled.Close, "Remove", tint = Color.White, modifier = Modifier.size(14.dp)) }
        }
    }
}

/** Uploads the picture or video a note is being saved with. Throws with words fit to show. */
private suspend fun uploadForNote(context: Context, uri: Uri, limit: Long): OutgoingAttachment {
    val resolver = context.contentResolver
    val (name, declared) = withContext(Dispatchers.IO) {
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
                if (row.moveToFirst()) row.getString(0) to (if (row.isNull(1)) null else row.getLong(1)) else null
            }
        }.getOrNull() ?: (uri.lastPathSegment to null)
    }
    val tooBig = "That file is over your ${limit / (1024 * 1024)} MB upload limit."
    // Checked before reading: a huge video read into memory can crash the app.
    if (declared != null && declared > limit) error(tooBig)
    val bytes = withContext(Dispatchers.IO) { runCatching { resolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull() }
        ?: error("Couldn't open that file.")
    if (bytes.size > limit) error(tooBig)
    val filename = name?.ifBlank { null } ?: "note.jpg"
    val mime = resolver.getType(uri)
        ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(filename.substringAfterLast('.', "").lowercase())
        ?: "image/jpeg"
    val result = MediaService.uploadImage(bytes, filename, mime)
    val type = when {
        mime.startsWith("video/") -> "video"
        mime == "image/gif" -> "gif"
        else -> "image"
    }
    return OutgoingAttachment(url = result.url, type = type, key = result.key)
}
