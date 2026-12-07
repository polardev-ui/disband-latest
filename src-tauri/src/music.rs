//! What Spotify is playing on this computer, for the "Listening to" status.
//!
//! Spotify's Web API only shares playback for the handful of accounts an
//! app in development mode lists by hand, so most people's connection is
//! refused. The desktop app doesn't need the Web API at all: it asks the
//! Spotify app running beside it, the way the operating system's own media
//! controls do.
//!
//! - macOS: AppleScript (Spotify's scripting dictionary). The first time,
//!   macOS asks "Disband wants to control Spotify"; see Info.plist.
//! - Windows: the system media controls (SMTC), which Spotify feeds.
//! - Linux: MPRIS over D-Bus, through `gdbus`, which ships with GLib.
//!
//! Only a track that is playing is reported; paused or closed is `None`.

use serde::Serialize;

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct NowPlaying {
    pub track: String,
    /// As Spotify gives it: one string, several artists comma-separated.
    pub artists: String,
    pub album: Option<String>,
    /// Cover art URL, when the platform hands one over (not on Windows).
    pub artwork: Option<String>,
    /// `https://open.spotify.com/track/…`, when known.
    pub track_url: Option<String>,
    pub duration_ms: Option<u64>,
    pub position_ms: Option<u64>,
}

/// Asked every few seconds by the webview while it is open.
#[tauri::command]
pub async fn spotify_now_playing() -> Option<NowPlaying> {
    tauri::async_runtime::spawn_blocking(read).await.ok().flatten()
}

/// `spotify:track:ID` → `https://open.spotify.com/track/ID`; web URLs pass.
#[allow(dead_code)]
fn web_url(uri: &str) -> Option<String> {
    let uri = uri.trim();
    if uri.starts_with("https://open.spotify.com/") {
        return Some(uri.to_string());
    }
    let mut parts = uri.split(':');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("spotify"), Some(kind), Some(id)) if !kind.is_empty() && !id.is_empty() => {
            Some(format!("https://open.spotify.com/{kind}/{id}"))
        }
        _ => None,
    }
}

#[allow(dead_code)]
fn non_empty(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

/* ------------------------------------------------------------- macOS */

#[cfg(target_os = "macos")]
fn read() -> Option<NowPlaying> {
    use std::process::Command;

    // `tell application "Spotify"` would launch Spotify (or, if it isn't
    // installed, pop a "Where is Spotify?" dialog), so check first.
    let running = Command::new("/usr/bin/pgrep")
        .args(["-x", "Spotify"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !running {
        return None;
    }

    // Fields joined by the unit separator, which no title contains. The
    // position is turned into whole milliseconds inside the script, so the
    // decimal separator of the person's locale never matters.
    const SCRIPT: &str = r#"
if application "Spotify" is running then
  tell application "Spotify"
    if player state is playing then
      set t to current track
      set s to character id 31
      return (name of t) & s & (artist of t) & s & (album of t) & s & ((duration of t) as text) & s & (((player position) * 1000) as integer as text) & s & (artwork url of t) & s & (spotify url of t)
    end if
  end tell
end if
return ""
"#;
    let out = Command::new("/usr/bin/osascript").args(["-e", SCRIPT]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    parse_applescript(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(any(target_os = "macos", test))]
fn parse_applescript(out: &str) -> Option<NowPlaying> {
    let out = out.trim_end_matches(['\n', '\r']);
    if out.is_empty() {
        return None;
    }
    let f: Vec<&str> = out.split('\u{1f}').collect();
    if f.len() < 7 {
        return None;
    }
    let track = non_empty(f[0])?;
    Some(NowPlaying {
        track,
        artists: f[1].trim().to_string(),
        album: non_empty(f[2]),
        duration_ms: f[3].trim().parse::<f64>().ok().filter(|d| *d > 0.0).map(|d| d as u64),
        position_ms: f[4].trim().parse::<f64>().ok().filter(|p| *p >= 0.0).map(|p| p as u64),
        artwork: non_empty(f[5]).filter(|u| u.starts_with("https://")),
        track_url: web_url(f[6]),
    })
}

/* ----------------------------------------------------------- Windows */

#[cfg(target_os = "windows")]
fn read() -> Option<NowPlaying> {
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    let manager = Manager::RequestAsync().ok()?.join().ok()?;
    let sessions = manager.GetSessions().ok()?;
    for i in 0..sessions.Size().ok()? {
        let Ok(session) = sessions.GetAt(i) else { continue };
        let app = session.SourceAppUserModelId().map(|s| s.to_string_lossy()).unwrap_or_default();
        if !app.to_lowercase().contains("spotify") {
            continue;
        }
        let playing = session
            .GetPlaybackInfo()
            .and_then(|p| p.PlaybackStatus())
            .map(|s| s == Status::Playing)
            .unwrap_or(false);
        if !playing {
            return None;
        }
        let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let track = non_empty(&props.Title().ok()?.to_string_lossy())?;
        let artists = props.Artist().map(|s| s.to_string_lossy()).unwrap_or_default();
        let album = props.AlbumTitle().ok().and_then(|s| non_empty(&s.to_string_lossy()));

        // TimeSpan and DateTime count 100 ns ticks. Spotify updates the
        // position only now and then, so add the time since it last did.
        let (mut position_ms, mut duration_ms) = (None, None);
        if let Ok(tl) = session.GetTimelineProperties() {
            let ticks = |t: i64| (t > 0).then(|| (t / 10_000) as u64);
            duration_ms = tl.EndTime().ok().and_then(|t| ticks(t.Duration));
            let since = tl.LastUpdatedTime().ok().and_then(|u| {
                // 1601-01-01 → 1970-01-01, in ticks.
                let unix_ms = (u.UniversalTime - 116_444_736_000_000_000) / 10_000;
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()?
                    .as_millis() as i64;
                (unix_ms > 0 && now_ms >= unix_ms).then(|| (now_ms - unix_ms) as u64)
            });
            // An empty timeline (no end time) means the position is
            // meaningless too; leave both out.
            position_ms = duration_ms.and_then(|d| {
                let p = tl.Position().ok()?;
                let at = (p.Duration.max(0) / 10_000) as u64 + since.unwrap_or(0);
                Some(at.min(d))
            });
        }

        return Some(NowPlaying {
            track,
            artists: artists.trim().to_string(),
            album,
            artwork: None,
            track_url: None,
            duration_ms,
            position_ms,
        });
    }
    None
}

/* ------------------------------------------------------------- Linux */

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn read() -> Option<NowPlaying> {
    use std::process::Command;

    let get = |property: &str| -> Option<String> {
        let out = Command::new("gdbus")
            .args([
                "call",
                "--session",
                "--dest",
                "org.mpris.MediaPlayer2.spotify",
                "--object-path",
                "/org/mpris/MediaPlayer2",
                "--method",
                "org.freedesktop.DBus.Properties.Get",
                "org.mpris.MediaPlayer2.Player",
                property,
            ])
            .output()
            .ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };

    // `(<'Playing'>,)`
    if !get("PlaybackStatus")?.contains("'Playing'") {
        return None;
    }
    let mut now = parse_mpris_metadata(&get("Metadata")?)?;
    // `(<int64 81234000>,)`, in microseconds.
    now.position_ms = get("Position").and_then(|p| gvariant_number(p.split_once('<')?.1)).map(|us| us / 1000);
    Some(now)
}

/// A GVariant number up to the value's closing `>`, with or without its
/// type in front: `uint64 215000000>` or `1>`.
#[cfg(any(not(any(target_os = "macos", target_os = "windows")), test))]
fn gvariant_number(v: &str) -> Option<u64> {
    v.split('>').next()?.split_whitespace().last()?.parse().ok()
}

/// The text `gdbus` prints for the MPRIS `Metadata` dictionary, e.g.
/// `(<{'mpris:length': <uint64 215000000>, 'xesam:artist': <['A', 'B']>,
/// 'xesam:title': <"Don't Stop">, …}>,)`.
#[cfg(any(not(any(target_os = "macos", target_os = "windows")), test))]
fn parse_mpris_metadata(text: &str) -> Option<NowPlaying> {
    /// The value after `'key': <`, up to its closing `>`.
    fn value<'a>(text: &'a str, key: &str) -> Option<&'a str> {
        let start = text.find(&format!("'{key}': <"))? + key.len() + 5;
        Some(&text[start..])
    }
    /// GVariant string literals, in order, from the start of `s` until the
    /// value ends: `'…'` or `"…"`, with backslash escapes.
    fn strings(s: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut chars = s.chars();
        while let Some(c) = chars.next() {
            match c {
                '\'' | '"' => {
                    let quote = c;
                    let mut cur = String::new();
                    while let Some(c) = chars.next() {
                        match c {
                            '\\' => {
                                if let Some(n) = chars.next() {
                                    cur.push(n);
                                }
                            }
                            c if c == quote => break,
                            c => cur.push(c),
                        }
                    }
                    out.push(cur);
                }
                '>' => break,
                _ => {}
            }
        }
        out
    }
    let first = |key: &str| value(text, key).and_then(|v| strings(v).into_iter().next());

    let track = first("xesam:title").and_then(|t| non_empty(&t))?;
    let artists = value(text, "xesam:artist").map(|v| strings(v).join(", ")).unwrap_or_default();
    let duration_ms = value(text, "mpris:length")
        .and_then(gvariant_number)
        .filter(|us| *us > 0)
        .map(|us| us / 1000);
    let track_url = first("xesam:url")
        .and_then(|u| web_url(&u))
        .or_else(|| {
            // Older clients: `/com/spotify/track/ID` as the track id.
            let id = first("mpris:trackid")?;
            let id = id.strip_prefix("/com/spotify/track/")?;
            Some(format!("https://open.spotify.com/track/{id}"))
        });
    // Some versions still hand out the old open.spotify.com/image host.
    let artwork = first("mpris:artUrl")
        .map(|u| u.replace("https://open.spotify.com/image/", "https://i.scdn.co/image/"))
        .filter(|u| u.starts_with("https://"));

    Some(NowPlaying {
        track,
        artists,
        album: first("xesam:album").and_then(|a| non_empty(&a)),
        artwork,
        track_url,
        duration_ms,
        position_ms: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applescript_fields() {
        let out = "Song\u{1f}A, B\u{1f}Album\u{1f}215000\u{1f}81234\u{1f}https://i.scdn.co/image/x\u{1f}spotify:track:abc\n";
        let now = parse_applescript(out).unwrap();
        assert_eq!(now.track, "Song");
        assert_eq!(now.artists, "A, B");
        assert_eq!(now.album.as_deref(), Some("Album"));
        assert_eq!(now.duration_ms, Some(215000));
        assert_eq!(now.position_ms, Some(81234));
        assert_eq!(now.track_url.as_deref(), Some("https://open.spotify.com/track/abc"));
        assert_eq!(parse_applescript("\n"), None);
    }

    #[test]
    fn mpris_metadata() {
        let text = r#"(<{'mpris:trackid': <'/com/spotify/track/7ouMYWpwJ422jRcDASZB7P'>, 'mpris:length': <uint64 215000000>, 'mpris:artUrl': <'https://i.scdn.co/image/ab67616d'>, 'xesam:album': <'Hits, Vol. 2'>, 'xesam:albumArtist': <['Someone']>, 'xesam:artist': <['Tyler, The Creator', "Don't Quote"]>, 'xesam:autoRating': <0.56000000000000005>, 'xesam:discNumber': <1>, 'xesam:title': <"It's \"Fine\"">, 'xesam:trackNumber': <3>, 'xesam:url': <'https://open.spotify.com/track/7ouMYWpwJ422jRcDASZB7P'>}>,)"#;
        let now = parse_mpris_metadata(text).unwrap();
        assert_eq!(now.track, "It's \"Fine\"");
        assert_eq!(now.artists, "Tyler, The Creator, Don't Quote");
        assert_eq!(now.album.as_deref(), Some("Hits, Vol. 2"));
        assert_eq!(now.duration_ms, Some(215000));
        assert_eq!(now.artwork.as_deref(), Some("https://i.scdn.co/image/ab67616d"));
        assert_eq!(now.track_url.as_deref(), Some("https://open.spotify.com/track/7ouMYWpwJ422jRcDASZB7P"));
        assert_eq!(gvariant_number("int64 81234000>,)"), Some(81234000));
    }
}
