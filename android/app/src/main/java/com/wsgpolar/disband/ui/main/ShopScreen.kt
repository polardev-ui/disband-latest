package com.wsgpolar.disband.ui.main

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.data.Database
import com.wsgpolar.disband.data.ShopCheckout
import com.wsgpolar.disband.data.ShopDecoration
import com.wsgpolar.disband.data.ShopReturn
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.AvatarImage
import com.wsgpolar.disband.ui.components.Button
import com.wsgpolar.disband.ui.components.OutlinedButton
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/**
 * The shop's avatar decorations: try any of them on your picture, put on or
 * take off the ones you own, and buy the rest on Stripe's checkout in the
 * browser (disband.dev/shop/purchased gives the item and opens the app again).
 *
 * Buying shows only where Google Play allows linking out to it (US accounts,
 * once the app is enrolled in its external content links programme); Google
 * shows its own screen first, and the purchase is reported to it. See
 * StripeCheckout.kt.
 */
@Composable
fun ShopScreen(app: AppState, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val palette = LocalPalette.current
    val profile by app.profile.collectAsState()
    var items by remember { mutableStateOf<List<ShopDecoration>>(emptyList()) }
    var owned by remember { mutableStateOf<Set<String>>(emptySet()) }
    var selected by remember { mutableStateOf<String?>(null) }
    var ownedOnly by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var saveError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var buying by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val canBuy = rememberCanLinkOut()
    val worn = profile?.equippedRingEffect?.takeIf { it.isNotBlank() }
    val shown = if (ownedOnly) items.filter { it.id in owned } else items

    fun load() {
        val uid = app.currentUserId ?: return
        scope.launch {
            loading = true
            try {
                coroutineScope {
                    val all = async { Database.shopDecorations() }
                    val mine = async { Database.ownedShopItems(uid) }
                    items = all.await()
                    owned = mine.await()
                }
                if (selected == null) selected = worn ?: items.firstOrNull()?.id
                loadError = null
            } catch (e: Exception) {
                loadError = e.message ?: "Couldn't load the shop."
            }
            loading = false
        }
    }

    fun wear(item: String?) {
        val uid = app.currentUserId ?: return
        if (saving) return
        scope.launch {
            saving = true
            saveError = null
            try {
                Database.wearDecoration(item, uid)
                app.loadProfile()
            } catch (e: Exception) {
                saveError = "That didn't save. Please try again."
            }
            saving = false
        }
    }

    fun buy(item: ShopDecoration) {
        if (buying) return
        scope.launch {
            buying = true
            saveError = null
            val problem = checkoutThroughPlay(context) { token -> ShopCheckout.url(item.id, token) }
            if (problem != null) {
                saveError = problem
                // "You already own this": bought elsewhere since the shop loaded.
                load()
            }
            buying = false
        }
    }

    LaunchedEffect(Unit) { load() }

    // Back from the browser: whatever was bought is on the account now.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        var first = true
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) { if (first) first = false else load() }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    val returned by ShopReturn.item.collectAsState()
    LaunchedEffect(returned, items) {
        val item = returned ?: return@LaunchedEffect
        if (items.any { it.id == item }) {
            selected = item
            ShopReturn.item.value = null
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(palette.background)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = palette.textPrimary)
                }
                Text("Shop", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            }

            if (items.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    if (loading) CircularProgressIndicator()
                    else Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(loadError ?: "Couldn't load the shop.", color = palette.textSecondary, textAlign = TextAlign.Center)
                        Spacer(Modifier.height(10.dp))
                        Button(onClick = { load() }) { Text("Try again") }
                    }
                }
                return@Column
            }

            // Your picture, wearing the one you picked.
            val item = items.firstOrNull { it.id == selected }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(width = 150.dp, height = 168.dp), contentAlignment = Alignment.Center) {
                    AvatarImage(profile?.avatarUrl, profile?.name ?: "?", size = 84.dp, decoration = selected)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(item?.name ?: "Your decoration", color = palette.textPrimary, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                    item?.summary?.let {
                        Spacer(Modifier.height(4.dp))
                        Text(it, color = palette.textSecondary, fontSize = 13.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    }
                    saveError?.let { Text(it, color = Brand.dnd, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp)) }
                    Spacer(Modifier.height(10.dp))
                    val id = selected
                    when {
                        id == null -> {}
                        id == worn -> OutlinedButton(onClick = { wear(null) }, enabled = !saving) { Text("Take off") }
                        id in owned -> Button(onClick = { wear(id) }, enabled = !saving) { Text("Put on") }
                        canBuy && item != null -> Button(onClick = { buy(item) }, enabled = !buying) {
                            Text(if (buying) "Opening checkout…" else "Buy for ${item.price}")
                        }
                        else -> Text("You don't own this one", color = palette.textMuted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            Row(
                Modifier.padding(horizontal = 16.dp).padding(bottom = 10.dp).fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp)).background(palette.surface).padding(4.dp),
            ) {
                listOf(false to "All", true to "Owned").forEach { (value, label) ->
                    val on = ownedOnly == value
                    Box(
                        Modifier.weight(1f).clip(RoundedCornerShape(9.dp))
                            .background(if (on) palette.elevated else Color.Transparent)
                            .clickable(role = Role.Tab) { ownedOnly = value }
                            .semantics { this.selected = on }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(label, color = if (on) palette.textPrimary else palette.textSecondary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (shown.isEmpty()) {
                    item(span = { GridItemSpan(3) }) {
                        Text("You don't own any decorations yet.", color = palette.textMuted, textAlign = TextAlign.Center,
                            modifier = Modifier.padding(top = 40.dp))
                    }
                }
                items(shown, key = { it.id }) { deco ->
                    val on = deco.id == selected
                    val state = when (deco.id) { worn -> "Wearing"; in owned -> "Owned"; else -> null }
                    Box(
                        Modifier.clip(RoundedCornerShape(14.dp)).background(palette.surface)
                            .border(2.dp, if (on) palette.accent else Color.Transparent, RoundedCornerShape(14.dp))
                            .clickable(role = Role.Button) { saveError = null; selected = deco.id }
                            .semantics(mergeDescendants = true) {
                                contentDescription = listOfNotNull(deco.name, state).joinToString(", ")
                                this.selected = on
                            },
                    ) {
                        Column(Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, bottom = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Box(Modifier.height(92.dp).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                AvatarImage(profile?.avatarUrl, profile?.name ?: "?", size = 46.dp, decoration = deco.id)
                            }
                            Text(deco.name, color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                                textAlign = TextAlign.Center, maxLines = 2, minLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 15.sp)
                        }
                        if (state != null) {
                            Icon(Icons.Filled.CheckCircle, contentDescription = null,
                                tint = if (deco.id == worn) Brand.online else palette.textMuted,
                                modifier = Modifier.align(Alignment.TopEnd).padding(7.dp).size(16.dp))
                        }
                    }
                }
            }
        }
    }
}
