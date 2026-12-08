//! Game activity for the desktop app.
//!
//! Two sources, both reported to the webview as events; the webview decides
//! what to publish and respects the person's "share my activity" setting.
//!
//! 1. Detection. Every 15 seconds the running processes are checked against
//!    a list of known games, and anything launched from a Steam or Epic
//!    library folder counts as a game named after that folder.
//! 2. Rich Presence. Games built for Discord announce what the player is
//!    doing over a local socket named `discord-ipc-N`. We listen on the first
//!    free one, so with Discord closed those games talk to Disband instead,
//!    and developers can point any Discord RPC library at us. (macOS and
//!    Linux; Windows uses named pipes and is not wired up yet.)

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Serialize, Default)]
pub struct DetectedGame {
    pub name: String,
    /// Seconds since the Unix epoch when the game's process started.
    pub started_at: u64,
    /// Discord's application id for the game, when it is in their list.
    pub app_id: Option<String>,
    /// The game's logo (Discord's CDN), when known.
    pub icon: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct RpcActivity {
    pub client_id: String,
    pub pid: Option<u32>,
    /// The raw Discord `activity` object; `None` once the game clears it.
    pub activity: Option<Value>,
}

#[derive(Default)]
pub struct ActivityState {
    game: Mutex<Option<DetectedGame>>,
    rpc: Mutex<HashMap<u64, RpcActivity>>,
}

#[derive(Serialize)]
pub struct ActivitySnapshot {
    game: Option<DetectedGame>,
    rpc: Vec<RpcActivity>,
}

/// What is happening right now, for a webview that loaded after the events.
#[tauri::command]
pub fn current_activity(state: State<'_, Arc<ActivityState>>) -> ActivitySnapshot {
    ActivitySnapshot {
        game: state.game.lock().map(|g| g.clone()).unwrap_or(None),
        rpc: state
            .rpc
            .lock()
            .map(|m| m.values().filter(|a| a.activity.is_some()).cloned().collect())
            .unwrap_or_default(),
    }
}

pub fn start(app: &AppHandle) {
    let state = Arc::new(ActivityState::default());
    app.manage(state.clone());
    detect::spawn(app.clone(), state.clone());
    #[cfg(unix)]
    ipc::spawn(app.clone(), state);
}

mod detect {
    use super::{ActivityState, DetectedGame};
    use serde::{Deserialize, Serialize};
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::time::{Duration, SystemTime};
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System, UpdateKind};
    use tauri::{AppHandle, Emitter, Manager};

    /// Fallback names for when Discord's list hasn't downloaded yet.
    const KNOWN: &[(&str, &str)] = &[
        ("robloxplayerbeta", "Roblox"),
        ("robloxplayer", "Roblox"),
        ("fortniteclient-win64-shipping", "Fortnite"),
        ("valorant-win64-shipping", "VALORANT"),
        ("league of legends", "League of Legends"),
        ("cs2", "Counter-Strike 2"),
        ("dota2", "Dota 2"),
        ("rocketleague", "Rocket League"),
        ("r5apex", "Apex Legends"),
        ("terraria", "Terraria"),
    ];

    /// Things that live in a game folder but are not the game.
    const NOT_GAMES: &[&str] = &[
        "unitycrashhandler64", "unitycrashhandler32", "crashreportclient", "crashpad_handler",
        "steamwebhelper", "steamerrorreporter", "easyanticheat", "easyanticheat_eos", "battleye",
        "beservice", "launcher", "epicwebhelper", "vc_redist.x64", "dxsetup", "uninstall",
    ];

    #[cfg(target_os = "windows")]
    const OS: &str = "win32";
    #[cfg(target_os = "macos")]
    const OS: &str = "darwin";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    const OS: &str = "linux";

    /// One game from Discord's public list of detectable applications.
    #[derive(Deserialize, Serialize, Clone)]
    struct Game {
        id: String,
        name: String,
        #[serde(default, alias = "icon_hash")]
        icon: Option<String>,
        /// Lower-case executable paths for this OS ("robloxplayerbeta.exe", "roblox.app", "minecraft/java").
        #[serde(default)]
        exes: Vec<String>,
    }

    #[derive(Deserialize)]
    struct RawExe {
        name: String,
        os: String,
        #[serde(default)]
        is_launcher: bool,
    }

    #[derive(Deserialize)]
    struct RawGame {
        id: String,
        name: String,
        #[serde(default)]
        icon_hash: Option<String>,
        #[serde(default)]
        executables: Option<Vec<RawExe>>,
    }

    /// Discord's ~25,000 detectable games, cut down to this OS and cached for a week.
    struct Catalogue {
        games: Vec<Game>,
        /// Last path segment of each executable → indices into `games`.
        by_file: HashMap<String, Vec<usize>>,
    }

    impl Catalogue {
        fn new(games: Vec<Game>) -> Self {
            let mut by_file: HashMap<String, Vec<usize>> = HashMap::new();
            for (i, g) in games.iter().enumerate() {
                for exe in &g.exes {
                    let file = exe.rsplit('/').next().unwrap_or(exe).to_string();
                    by_file.entry(file).or_default().push(i);
                }
            }
            Catalogue { games, by_file }
        }

        /// The game whose executable this path ends with (or, on macOS, whose .app bundle it sits in).
        fn lookup(&self, path: &str) -> Option<&Game> {
            let path = path.to_lowercase();
            let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
            for (i, seg) in segments.iter().enumerate().rev() {
                let Some(candidates) = self.by_file.get(*seg) else { continue };
                let prefix = segments[..=i].join("/");
                for &c in candidates {
                    let game = &self.games[c];
                    if game.exes.iter().any(|e| prefix.ends_with(e.as_str()) && (prefix.len() == e.len() || prefix.as_bytes()[prefix.len() - e.len() - 1] == b'/')) {
                        return Some(game);
                    }
                }
            }
            None
        }
    }

    const LIST_URL: &str = "https://discord.com/api/v10/applications/detectable";
    const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);

    fn cache_file(app: &AppHandle) -> Option<PathBuf> {
        let dir = app.path().app_cache_dir().ok()?;
        let _ = std::fs::create_dir_all(&dir);
        Some(dir.join("detectable-games.json"))
    }

    fn load(app: &AppHandle) -> Option<Catalogue> {
        let file = cache_file(app)?;
        let fresh = std::fs::metadata(&file).ok()?.modified().ok()
            .and_then(|m| SystemTime::now().duration_since(m).ok())
            .map_or(false, |age| age < MAX_AGE);
        if fresh {
            if let Some(games) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Vec<Game>>(&b).ok()) {
                return Some(Catalogue::new(games));
            }
        }
        let games = download().or_else(|| {
            // Offline: an old list beats none.
            std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Vec<Game>>(&b).ok())
        })?;
        if let Ok(bytes) = serde_json::to_vec(&games) {
            let _ = std::fs::write(&file, bytes);
        }
        Some(Catalogue::new(games))
    }

    fn download() -> Option<Vec<Game>> {
        let mut res = ureq::get(LIST_URL).header("User-Agent", "Disband (https://www.disband.dev)").call().ok()?;
        let body = res.body_mut().with_config().limit(64 * 1024 * 1024).read_to_vec().ok()?;
        let raw: Vec<RawGame> = serde_json::from_slice(&body).ok()?;
        Some(
            raw.into_iter()
                .filter_map(|g| {
                    let exes: Vec<String> = g.executables.unwrap_or_default().into_iter()
                        .filter(|e| e.os == OS && !e.is_launcher)
                        .map(|e| e.name.to_lowercase().replace('\\', "/").trim_start_matches('>').to_string())
                        .collect();
                    (!exes.is_empty()).then(|| Game { id: g.id, name: g.name, icon: g.icon_hash, exes })
                })
                .collect(),
        )
    }

    pub fn spawn(app: AppHandle, state: Arc<ActivityState>) {
        std::thread::spawn(move || {
            // No process list on this system (a locked-down sandbox): no detection.
            let Ok(mut sys) = System::new_with_specifics(RefreshKind::nothing()) else { return };
            let mut catalogue: Option<Catalogue> = None;
            let mut tried_at: Option<SystemTime> = None;
            let mut last: Option<String> = None;
            loop {
                // (Re)load the list now and then; detection runs on the fallback names meanwhile.
                if catalogue.is_none() && tried_at.map_or(true, |t| t.elapsed().map_or(true, |e| e > Duration::from_secs(1800))) {
                    tried_at = Some(SystemTime::now());
                    catalogue = load(&app);
                }
                let game = scan(&mut sys, catalogue.as_ref());
                let key = game.as_ref().map(|g| g.name.clone());
                if key != last {
                    last = key;
                    if let Ok(mut slot) = state.game.lock() {
                        *slot = game.clone();
                    }
                    let _ = app.emit("activity://game", game);
                }
                std::thread::sleep(Duration::from_secs(15));
            }
        });
    }

    fn scan(sys: &mut System, catalogue: Option<&Catalogue>) -> Option<DetectedGame> {
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet).with_cmd(UpdateKind::OnlyIfNotSet),
        );
        let mut best: Option<DetectedGame> = None;
        for process in sys.processes().values() {
            let Some(mut game) = identify(process, catalogue) else { continue };
            game.started_at = process.start_time();
            // The longest-running match is the game itself rather than a helper it spawned.
            if best.as_ref().map_or(true, |b| game.started_at < b.started_at) {
                best = Some(game);
            }
        }
        best
    }

    fn named(name: String) -> DetectedGame {
        DetectedGame { name, started_at: 0, app_id: None, icon: None }
    }

    fn identify(process: &sysinfo::Process, catalogue: Option<&Catalogue>) -> Option<DetectedGame> {
        let exe_name = process.name().to_string_lossy().to_lowercase();
        let stem = exe_name.strip_suffix(".exe").unwrap_or(&exe_name).to_string();
        if NOT_GAMES.contains(&stem.as_str()) {
            return None;
        }
        let path = process.exe().map(|p| p.to_string_lossy().replace('\\', "/"));
        if let (Some(catalogue), Some(path)) = (catalogue, path.as_deref()) {
            if let Some(g) = catalogue.lookup(path) {
                return Some(DetectedGame {
                    name: g.name.clone(),
                    started_at: 0,
                    app_id: Some(g.id.clone()),
                    icon: g.icon.as_ref().map(|h| format!("https://cdn.discordapp.com/app-icons/{}/{}.png?size=160", g.id, h)),
                });
            }
        }
        if let Some((_, title)) = KNOWN.iter().find(|(exe, _)| *exe == stem) {
            return Some(named((*title).to_string()));
        }
        // Minecraft runs inside Java.
        if stem == "java" || stem == "javaw" {
            let is_minecraft = process.cmd().iter().any(|arg| arg.to_string_lossy().contains("net.minecraft"));
            return is_minecraft.then(|| named("Minecraft".to_string()));
        }
        let path = path?;
        for marker in ["/steamapps/common/", "/Epic Games/"] {
            if let Some(at) = path.find(marker) {
                let folder = path[at + marker.len()..].split('/').next()?.trim();
                if folder.is_empty()
                    || folder.eq_ignore_ascii_case("Steamworks Shared")
                    || folder.eq_ignore_ascii_case("SteamVR")
                    || folder.eq_ignore_ascii_case("Launcher")
                {
                    return None;
                }
                return Some(named(folder.to_string()));
            }
        }
        None
    }
}

#[cfg(unix)]
mod ipc {
    use super::{ActivityState, RpcActivity};
    use serde_json::{json, Value};
    use std::fs::{self, DirBuilder, Permissions};
    use std::io::{ErrorKind, Read, Write};
    use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, PermissionsExt};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;
    use tauri::{AppHandle, Emitter};

    const HANDSHAKE: u32 = 0;
    const FRAME: u32 = 1;
    const CLOSE: u32 = 2;
    const PING: u32 = 3;
    const PONG: u32 = 4;
    const MAX_FRAME: u32 = 64 * 1024;
    const MAX_CONNS: usize = 16;
    const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
    const WRITE_TIMEOUT: Duration = Duration::from_secs(10);

    static NEXT_CONN: AtomicU64 = AtomicU64::new(1);
    static ACTIVE_CONNS: AtomicUsize = AtomicUsize::new(0);

    struct ConnGuard;

    impl ConnGuard {
        fn try_acquire() -> Option<Self> {
            ACTIVE_CONNS
                .fetch_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                    (n < MAX_CONNS).then_some(n + 1)
                })
                .ok()
                .map(|_| Self)
        }
    }

    impl Drop for ConnGuard {
        fn drop(&mut self) {
            ACTIVE_CONNS.fetch_sub(1, Ordering::AcqRel);
        }
    }

    /// Where Discord's own client (and every RPC library) looks for the socket.
    fn socket_dir() -> PathBuf {
        for var in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
            if let Ok(dir) = std::env::var(var) {
                if !dir.is_empty() && std::path::Path::new(&dir).is_dir() {
                    return PathBuf::from(dir);
                }
            }
        }
        PathBuf::from("/tmp")
    }

    /// The first `discord-ipc-N` nobody is listening on. A stale socket left
    /// behind by our own user after a crash is replaced safely without
    /// following symlinks or exposing looser permissions.
    fn bind() -> Option<(UnixListener, PathBuf)> {
        let dir = socket_dir();
        let pid = std::process::id();
        let stage_dir = dir.join(format!(".disband-ipc-{pid}"));
        let _ = fs::remove_dir_all(&stage_dir);
        let mut builder = DirBuilder::new();
        builder.mode(0o700);
        let our_uid = if builder.create(&stage_dir).is_ok() {
            fs::symlink_metadata(&stage_dir).ok().map(|m| m.uid())
        } else {
            None
        };

        let result = (|| {
            for i in 0..10 {
                let path = dir.join(format!("discord-ipc-{i}"));
                match fs::symlink_metadata(&path) {
                    Ok(meta) => {
                        if !meta.file_type().is_socket() {
                            continue;
                        }
                        if let Some(uid) = our_uid {
                            if meta.uid() != uid {
                                continue;
                            }
                        }
                        if UnixStream::connect(&path).is_ok() {
                            continue;
                        }
                        if fs::remove_file(&path).is_err() {
                            continue;
                        }
                    }
                    Err(err) if err.kind() == ErrorKind::NotFound => {}
                    Err(_) => continue,
                }

                // Bind in the 0700 staging dir, restrict the socket to 0600,
                // then move it atomically into place so it is never exposed
                // with wider permissions.
                if our_uid.is_some() {
                    let staged = stage_dir.join(format!("discord-ipc-{i}"));
                    let _ = fs::remove_file(&staged);
                    if let Ok(listener) = UnixListener::bind(&staged) {
                        if fs::set_permissions(&staged, Permissions::from_mode(0o600)).is_ok()
                            && fs::rename(&staged, &path).is_ok()
                        {
                            return Some((listener, path));
                        }
                        let _ = fs::remove_file(&staged);
                    }
                }

                if let Ok(listener) = UnixListener::bind(&path) {
                    if fs::set_permissions(&path, Permissions::from_mode(0o600)).is_err() {
                        let _ = fs::remove_file(&path);
                        continue;
                    }
                    return Some((listener, path));
                }
            }
            None
        })();

        let _ = fs::remove_dir_all(&stage_dir);
        result
    }

    pub fn spawn(app: AppHandle, state: Arc<ActivityState>) {
        std::thread::spawn(move || {
            let Some((listener, _path)) = bind() else { return };
            for stream in listener.incoming().flatten() {
                let Some(guard) = ConnGuard::try_acquire() else {
                    drop(stream);
                    continue;
                };
                let app = app.clone();
                let state = state.clone();
                std::thread::spawn(move || {
                    let _guard = guard;
                    let id = NEXT_CONN.fetch_add(1, Ordering::Relaxed);
                    let mut client_id = String::new();
                    let _ = serve(stream, &app, &state, id, &mut client_id);
                    // Disconnected: whatever it was showing ends with it.
                    let was = state.rpc.lock().ok().and_then(|mut m| m.remove(&id));
                    if let Some(prev) = was {
                        if prev.activity.is_some() {
                            let _ = app.emit("activity://rpc", RpcActivity { activity: None, ..prev });
                        }
                    }
                });
            }
        });
    }

    fn read_frame(stream: &mut UnixStream) -> std::io::Result<(u32, Value)> {
        let mut header = [0u8; 8];
        stream.read_exact(&mut header)?;
        let op = u32::from_le_bytes(header[0..4].try_into().unwrap());
        let len = u32::from_le_bytes(header[4..8].try_into().unwrap());
        if len > MAX_FRAME {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "frame too large"));
        }
        let mut body = vec![0u8; len as usize];
        stream.read_exact(&mut body)?;
        Ok((op, serde_json::from_slice(&body).unwrap_or(Value::Null)))
    }

    fn write_frame(stream: &mut UnixStream, op: u32, payload: &Value) -> std::io::Result<()> {
        let body = serde_json::to_vec(payload).unwrap_or_default();
        let mut out = Vec::with_capacity(8 + body.len());
        out.extend_from_slice(&op.to_le_bytes());
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        stream.write_all(&out)
    }

    fn serve(
        mut stream: UnixStream,
        app: &AppHandle,
        state: &Arc<ActivityState>,
        id: u64,
        client_id: &mut String,
    ) -> std::io::Result<()> {
        stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT))?;
        stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
        loop {
            let (op, msg) = read_frame(&mut stream)?;
            match op {
                HANDSHAKE => {
                    *client_id = msg.get("client_id").and_then(Value::as_str).unwrap_or_default().chars().take(40).collect();
                    let ready = json!({
                        "cmd": "DISPATCH",
                        "evt": "READY",
                        "data": {
                            "v": 1,
                            "config": { "cdn_host": "cdn.discordapp.com", "api_endpoint": "//discord.com/api", "environment": "production" },
                            "user": { "id": "0", "username": "disband", "discriminator": "0", "global_name": "Disband", "avatar": null, "bot": false, "flags": 0, "premium_type": 0 }
                        },
                        "nonce": null
                    });
                    write_frame(&mut stream, FRAME, &ready)?;
                    // Games may set their status once and then stay quiet for
                    // hours; the protocol has no keepalive, so no idle limit.
                    stream.set_read_timeout(None)?;
                }
                FRAME => {
                    let cmd = msg.get("cmd").and_then(Value::as_str).unwrap_or_default().to_string();
                    let nonce = msg.get("nonce").cloned().unwrap_or(Value::Null);
                    let mut data = Value::Null;
                    if cmd == "SET_ACTIVITY" {
                        let args = msg.get("args").cloned().unwrap_or(Value::Null);
                        let activity = args.get("activity").filter(|a| !a.is_null()).cloned();
                        let pid = args.get("pid").and_then(Value::as_u64).map(|p| p as u32);
                        data = activity.clone().unwrap_or(Value::Null);
                        let update = RpcActivity { client_id: client_id.clone(), pid, activity };
                        if let Ok(mut map) = state.rpc.lock() {
                            map.insert(id, update.clone());
                        }
                        let _ = app.emit("activity://rpc", update);
                    }
                    // Everything else (subscriptions, invites) is acknowledged and ignored.
                    write_frame(&mut stream, FRAME, &json!({ "cmd": cmd, "data": data, "evt": null, "nonce": nonce }))?;
                }
                PING => write_frame(&mut stream, PONG, &msg)?,
                CLOSE => return Ok(()),
                _ => {}
            }
        }
    }
}
