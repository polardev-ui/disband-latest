package com.wsgpolar.disband.ui

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.R

private val Background = Color(0xFF131417)
private val Body = Color(0xFFB9BBC2)
private val Muted = Color(0xFF8E9099)

/** The announcement, worded like the one on disband.dev (src/app/shutdown/page.tsx). */
@Composable
fun ShutdownScreen() {
    val context = LocalContext.current
    BoxWithConstraints(Modifier.fillMaxSize().background(Background).safeDrawingPadding()) {
        Box(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                Modifier
                    .widthIn(max = 656.dp)
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 32.dp),
            ) {
                Image(painterResource(R.drawable.disband_mark), contentDescription = null, Modifier.size(34.dp))
                Spacer(Modifier.height(36.dp))
                Text(
                    "Disband has shut down.",
                    // First in line for focus. Otherwise the button takes it when there is a
                    // keyboard or remote, and the page opens scrolled to the bottom.
                    Modifier.semantics { heading() }.focusable(),
                    color = Color.White,
                    fontSize = 40.sp,
                    lineHeight = 44.sp,
                    letterSpacing = (-1).sp,
                    fontWeight = FontWeight.ExtraBold,
                )
                Spacer(Modifier.height(24.dp))
                Text(
                    "We couldn't raise the money to keep it running.",
                    color = Color.White,
                    fontSize = 19.sp,
                    lineHeight = 28.sp,
                )
                Spacer(Modifier.height(18.dp))
                Paragraph(
                    "Disband was always meant to be run by its community: kept online by the people who used it. " +
                        "Plenty of you were here, talking every day. But the funding we received came nowhere near " +
                        "what it takes to keep a place that active alive.",
                )
                Spacer(Modifier.height(18.dp))
                Paragraph(
                    "To everyone who chipped in, reported a bug, built a bot or just brought their friends along: " +
                        "thank you. You're the reason it lasted as long as it did.",
                )
                Spacer(Modifier.height(22.dp))
                Text("The Disband team", color = Muted, fontSize = 15.sp)
                Spacer(Modifier.height(30.dp))
                // Out to the browser, which can save the file; signing in happens there.
                Button(
                    onClick = {
                        runCatching {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://disband.dev/")))
                        }.onFailure {
                            Toast.makeText(context, "Open disband.dev in your browser", Toast.LENGTH_LONG).show()
                        }
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                    shape = RoundedCornerShape(8.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Background),
                    contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
                ) {
                    Text("Export my data on disband.dev", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun Paragraph(text: String) {
    Text(text, color = Body, fontSize = 17.sp, lineHeight = 27.sp)
}
