package com.wsgpolar.disband.ui.main

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.Palette
import com.wsgpolar.disband.core.Squircle
import com.wsgpolar.disband.data.GooglePlayLinks
import com.wsgpolar.disband.data.ShopCheckout
import com.wsgpolar.disband.ui.components.Button
import com.wsgpolar.disband.ui.components.OutlinedButton
import kotlinx.coroutines.launch

/*
 * Paying with Stripe from the app, in the US only.
 *
 * Google Play lets an app send US buyers to its own web checkout through its
 * external content links programme ([GooglePlayLinks]): Google first shows
 * its own information screen, and every purchase made that way is reported
 * to Google, which takes its fee. Where Google says the programme isn't open
 * (outside the US, or before the app is enrolled in Play Console), these
 * buttons don't show and the plan card keeps its plain "Available on
 * disband.dev".
 *
 * The buyer pays on a page Stripe hosts, in the browser; Stripe sends them to
 * disband.dev/shop/purchased, which gives what was bought and has a button
 * back into the app (disband://purchased).
 */

/** US dollars from cents: only US buyers pay this way. */
internal fun dollars(cents: Int): String =
    if (cents % 100 == 0) "\$${cents / 100}" else "\$%d.%02d".format(cents / 100, cents % 100)

/** Whether Google Play lets this user buy through the Stripe checkout. False until it has answered. */
@Composable
internal fun rememberCanLinkOut(): Boolean {
    val context = LocalContext.current
    val available by produceState(false, context) { value = GooglePlayLinks.available(context) }
    return available
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

/**
 * Starts a Stripe checkout the way Google Play requires: a fresh token from
 * Google, the checkout made with it ([makeUrl]), then Google's information
 * screen, after which Google opens the checkout in the browser. Returns why
 * it couldn't, or null (also when the buyer backs out of Google's screen).
 */
internal suspend fun checkoutThroughPlay(context: Context, makeUrl: suspend (playToken: String) -> String): String? {
    val activity = context.findActivity() ?: return "Couldn't open the checkout. Please try again."
    val token = GooglePlayLinks.token(context)
        ?: return "Google Play couldn't start the checkout. Please try again."
    val url = try {
        makeUrl(token)
    } catch (e: ShopCheckout.Failed) {
        return e.message
    }
    return when (GooglePlayLinks.launch(activity, url)) {
        GooglePlayLinks.Launch.Opened, GooglePlayLinks.Launch.Cancelled -> null
        GooglePlayLinks.Launch.Failed -> "Google Play couldn't open the checkout. Please try again."
    }
}

/** Calls [onReturn] each time the app comes back to the front, after the first. */
@Composable
internal fun OnReturnToApp(onReturn: () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        var first = true
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) { if (first) first = false else onReturn() }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
}

/**
 * Aero or Lite, monthly or yearly, for the Free plan card. The plan turns on
 * by itself once paid: the purchase page writes it, and [onReturn] reloads
 * the plan when the app comes back.
 */
@Composable
internal fun StripePlanPicker(palette: Palette, onReturn: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var prices by remember { mutableStateOf(ShopCheckout.PlanPrices.fallback) }
    var yearly by remember { mutableStateOf(false) }
    var opening by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) { prices = ShopCheckout.planPrices() }
    OnReturnToApp(onReturn)

    fun buy(plan: String) {
        if (opening != null) return
        scope.launch {
            opening = plan
            error = null
            error = checkoutThroughPlay(context) { token -> ShopCheckout.planUrl(plan, yearly, token) }
            opening = null
        }
    }

    val aero = if (yearly) prices.aeroYear else prices.aeroMonth
    val lite = if (yearly) prices.liteYear else prices.liteMonth
    val per = if (yearly) "/yr" else "/mo"
    val twelve = prices.aeroMonth * 12
    val saving = if (twelve > 0 && prices.aeroYear < twelve) (twelve - prices.aeroYear) * 100 / twelve else 0

    Column(Modifier.fillMaxWidth()) {
        // Monthly or yearly.
        Row(
            Modifier
                .fillMaxWidth()
                .clip(Squircle)
                .background(palette.elevated)
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            listOf(false to "Monthly", true to (if (saving > 0) "Yearly · save $saving%" else "Yearly")).forEach { (option, label) ->
                val selected = yearly == option
                Text(
                    label,
                    color = if (selected) palette.textPrimary else palette.textMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .weight(1f)
                        .clip(Squircle)
                        .background(if (selected) palette.surfaceRaised else Color.Transparent)
                        .clickable { yearly = option }
                        .padding(vertical = 8.dp),
                )
            }
        }
        Spacer(Modifier.height(10.dp))
        Button(
            onClick = { buy("aero") },
            enabled = opening == null,
            modifier = Modifier.fillMaxWidth().height(48.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Brand.gold, contentColor = Color.Black),
        ) {
            if (opening == "aero") {
                CircularProgressIndicator(Modifier.size(18.dp), color = Color.Black, strokeWidth = 2.dp)
            } else {
                Text("Get Aero · ${dollars(aero)}$per", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(
            onClick = { buy("lite") },
            enabled = opening == null,
            modifier = Modifier.fillMaxWidth().height(44.dp),
        ) {
            if (opening == "lite") {
                CircularProgressIndicator(Modifier.size(16.dp), color = palette.textPrimary, strokeWidth = 2.dp)
            } else {
                Text(
                    "Get Lite · ${dollars(lite)}$per",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "Lite: 100 MB uploads, 1080p video and 1 Catalyst a month. You pay with Stripe on " +
                "disband.dev, then come straight back. It renews until you cancel, which you " +
                "can do any time at disband.dev in Settings.",
            color = palette.textMuted,
            fontSize = 12.sp,
        )
        error?.let {
            Spacer(Modifier.height(6.dp))
            Text(it, color = Brand.danger, fontSize = 13.sp)
        }
    }
}
