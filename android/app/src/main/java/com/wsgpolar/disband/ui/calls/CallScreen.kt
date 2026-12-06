package com.wsgpolar.disband.ui.calls

import com.wsgpolar.disband.core.Squircle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.activity.compose.BackHandler
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.wsgpolar.disband.call.CallPhase
import com.wsgpolar.disband.core.Brand
import com.wsgpolar.disband.core.LocalPalette
import com.wsgpolar.disband.state.AppState
import com.wsgpolar.disband.ui.main.hidesDock
import com.wsgpolar.disband.ui.AvatarImage
import com.wsgpolar.disband.ui.collectAsStateValue
import com.wsgpolar.disband.ui.main.ShellChromeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Full-screen FaceTime-style call UI, drawn over everything in [com.wsgpolar.disband.ui.main.MainScreen].
 */
@Composable
fun CallOverlay(app: AppState, shellChrome: ShellChromeState? = null) {
    val phase by app.calls.phase.collectAsStateValue()
    if (phase == CallPhase.Idle) return

    // System back should end/hang-up, not just pop the overlay and leave the
    // call in a phantom "connecting" state where the other side shows Active.
    val scopeBack = rememberCoroutineScope()
    BackHandler(enabled = phase != CallPhase.Idle) {
        when (phase) {
            CallPhase.Incoming -> {
                val c = app.calls.incoming.value ?: return@BackHandler
                scopeBack.launch { app.calls.rejectCall(c) }
            }
            else -> scopeBack.launch { app.calls.endCall() }
        }
    }

    val incoming by app.calls.incoming.collectAsStateValue()
    val peer by app.calls.activePeer.collectAsStateValue()
    val notice by app.calls.callNotice.collectAsStateValue()
    val error by app.calls.error.collectAsStateValue()
    val micMuted by app.calls.micMuted.collectAsStateValue()
    val deafened by app.calls.deafened.collectAsStateValue()
    val speakerOn by app.calls.speakerOn.collectAsStateValue()
    val connectedAt by app.calls.connectedAt.collectAsStateValue()
    val localVideo by app.calls.localVideo.collectAsStateValue()
    val remoteVideo by app.calls.remoteVideo.collectAsStateValue()
    val toggleCamera = rememberPermissionTrigger(android.Manifest.permission.CAMERA) { app.calls.toggleCamera() }

    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var elapsed by remember { mutableLongStateOf(0L) }
    var controlsVisible by remember { mutableStateOf(true) }
    var micRefused by remember { mutableStateOf(false) }

    // Answering asks for the microphone first, as placing a call does:
    // without it the call connected and the other side heard nothing.
    val answer = rememberAudioPermissionTrigger(onDenied = { micRefused = true }) {
        micRefused = false
        app.calls.incoming.value?.let { call -> scope.launch { app.calls.acceptCall(call) } }
    }
    val answerRequested by app.calls.answerRequested.collectAsStateValue()
    LaunchedEffect(answerRequested, phase) {
        if (answerRequested && phase == CallPhase.Incoming) {
            app.calls.consumeAnswerRequest()
            answer()
        }
    }

    LaunchedEffect(phase, connectedAt) {
        while (phase == CallPhase.Active && connectedAt != null) {
            val since = connectedAt ?: break
            elapsed = (System.currentTimeMillis() - since) / 1000
            delay(1_000)
        }
    }

    LaunchedEffect(Unit) {
        while (phase == CallPhase.Active) {
            delay(3_000)
            controlsVisible = false
            delay(2_000)
            controlsVisible = true
        }
    }

    val name = when (phase) {
        CallPhase.Incoming -> incoming?.callerName ?: "Incoming call"
        CallPhase.Outgoing -> peer?.name ?: "Calling…"
        else -> peer?.name ?: "Call"
    }
    val avatarUrl = when (phase) {
        CallPhase.Incoming -> incoming?.profile?.avatarUrl
        else -> peer?.avatarUrl
    }
    val avatarName = name

    Box(
        Modifier.fillMaxSize()
            .background(Color.Black.copy(alpha = if (remoteVideo != null) 1f else 0.85f)),
    ) {
        // Their camera fills the screen; yours is a small picture in the corner.
        remoteVideo?.let { VideoTrackView(it, Modifier.fillMaxSize()) }
        localVideo?.let {
            Box(
                Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(12.dp)
                    .size(width = 108.dp, height = 152.dp)
                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(16.dp)),
            ) { VideoTrackView(it, Modifier.fillMaxSize(), mirrored = true) }
        }
    Box(
        Modifier.fillMaxSize()
            .statusBarsPadding(),
    ) {
        if (phase == CallPhase.Active && shellChrome != null) {
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(12.dp)
                    .then(Modifier.hidesDock(shellChrome)),
            ) {
                IconButton(onClick = { scope.launch { app.calls.endCall() } }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "End call",
                        tint = Color.White)
                }
            }
        }

        Column(
            Modifier.fillMaxSize()
                .padding(horizontal = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.size(60.dp))
            if (remoteVideo == null) {
                AvatarImage(url = avatarUrl, name = avatarName, size = 120.dp)
                Spacer(Modifier.size(28.dp))
            }
            Text(name, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.size(10.dp))
            Text(
                when (phase) {
                    CallPhase.Incoming -> "${incoming?.callerName ?: "Caller"} is calling you"
                    CallPhase.Outgoing -> "Ringing…"
                    CallPhase.Active -> formatElapsed(elapsed)
                    else -> ""
                },
                color = Color.White.copy(alpha = 0.7f),
                fontSize = 15.sp,
            )
            notice?.let {
                Spacer(Modifier.size(12.dp))
                Text(it, color = Color.White.copy(alpha = 0.9f), fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
            if (micRefused && phase == CallPhase.Incoming) {
                Spacer(Modifier.size(12.dp))
                Text(
                    "Allow the microphone in Settings to answer calls.",
                    color = Color.White.copy(alpha = 0.9f),
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
            error?.let {
                Spacer(Modifier.size(12.dp))
                Text(it, color = Brand.danger, fontSize = 14.sp)
            }
            Spacer(Modifier.weight(1f))
            when (phase) {
                CallPhase.Incoming -> {
                    val call = incoming
                    if (call != null) {
                        Row {
                            RoundControl(label = "Decline", color = Brand.danger,
                                icon = { Icon(Icons.Filled.CallEnd, contentDescription = null, tint = Color.White) },
                                onClick = { scope.launch { app.calls.rejectCall(call) } })
                            Spacer(Modifier.width(48.dp))
                            RoundControl(label = "Accept", color = Brand.online,
                                icon = { Icon(Icons.Filled.Call, contentDescription = null, tint = Color.White) },
                                onClick = answer)
                        }
                    }
                }
                else -> {
                    if (controlsVisible) {
                        Row {
                            RoundControl(label = if (micMuted) "Unmute" else "Mute",
                                color = if (micMuted) palette.accent else Color.White.copy(alpha = 0.2f),
                                icon = {
                                    Icon(
                                        if (micMuted) Icons.Filled.MicOff else Icons.Filled.Mic,
                                        contentDescription = null,
                                        tint = Color.White,
                                    )
                                },
                                onClick = { app.calls.toggleMic() })
                            Spacer(Modifier.width(20.dp))
                            RoundControl(label = if (deafened) "Undeafen" else "Deafen",
                                color = if (deafened) palette.accent else Color.White.copy(alpha = 0.2f),
                                icon = {
                                    Icon(
                                        if (deafened) Icons.AutoMirrored.Filled.VolumeOff else Icons.AutoMirrored.Filled.VolumeUp,
                                        contentDescription = null,
                                        tint = Color.White,
                                    )
                                },
                                onClick = { app.calls.toggleDeafen() })
                            Spacer(Modifier.width(20.dp))
                            RoundControl(label = if (speakerOn) "Speaker" else "Earpiece",
                                color = if (speakerOn) palette.accent else Color.White.copy(alpha = 0.2f),
                                icon = {
                                    Icon(
                                        if (speakerOn) Icons.AutoMirrored.Filled.VolumeUp else Icons.AutoMirrored.Filled.VolumeOff,
                                        contentDescription = null,
                                        tint = Color.White,
                                    )
                                },
                                onClick = { app.calls.toggleSpeaker() })
                        }
                        if (phase == CallPhase.Active) {
                            Spacer(Modifier.size(16.dp))
                            Row {
                                RoundControl(label = if (localVideo != null) "Camera on" else "Camera",
                                    color = if (localVideo != null) palette.accent else Color.White.copy(alpha = 0.2f),
                                    icon = {
                                        Icon(if (localVideo != null) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                                            contentDescription = null, tint = Color.White)
                                    },
                                    onClick = { toggleCamera() })
                                if (localVideo != null) {
                                    Spacer(Modifier.width(20.dp))
                                    RoundControl(label = "Flip", color = Color.White.copy(alpha = 0.2f),
                                        icon = { Icon(Icons.Filled.Cameraswitch, contentDescription = null, tint = Color.White) },
                                        onClick = { app.calls.switchCamera() })
                                }
                            }
                        }
                        Spacer(Modifier.size(28.dp))
                        RoundControl(label = "End", color = Brand.danger, big = true,
                            icon = { Icon(Icons.Filled.CallEnd, contentDescription = null, tint = Color.White) },
                            onClick = { scope.launch { app.calls.endCall() } })
                    } else {
                        Spacer(Modifier.size(48.dp))
                    }
                }
            }
            Spacer(Modifier.size(36.dp))
        }
    }
    }
}

@Composable
private fun RoundControl(
    label: String,
    color: Color,
    icon: @Composable () -> Unit,
    onClick: () -> Unit,
    big: Boolean = false,
) {
    val palette = LocalPalette.current
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        IconButton(
            onClick = onClick,
            modifier = Modifier
                .size(if (big) 64.dp else 52.dp)
                .clip(Squircle)
                .background(color),
        ) {
            icon()
        }
        Spacer(Modifier.size(6.dp))
        Text(label, color = palette.textSecondary, fontSize = 12.sp)
    }
}

private fun formatElapsed(seconds: Long): String {
    val m = seconds / 60
    val s = seconds % 60
    return "%02d:%02d".format(m, s)
}
