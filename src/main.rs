#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod recommendations;
mod twitch;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

#[cfg(windows)]
fn no_window(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000)
}

#[cfg(not(windows))]
fn no_window(cmd: &mut Command) -> &mut Command {
    cmd
}

#[cfg(windows)]
fn focus_existing_instance_if_running() -> bool {
    extern "system" {
        fn CreateMutexW(
            attrs: *const std::ffi::c_void,
            initial_owner: i32,
            name: *const u16,
        ) -> *mut std::ffi::c_void;
        fn GetLastError() -> u32;
        fn FindWindowW(class_name: *const u16, window_name: *const u16) -> *mut std::ffi::c_void;
        fn ShowWindow(hwnd: *mut std::ffi::c_void, cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: *mut std::ffi::c_void) -> i32;
    }
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;

    let mutex_name: Vec<u16> = "Local\\AmoriaPlayerSingleInstance\0".encode_utf16().collect();
    let title: Vec<u16> = "Amoria\0".encode_utf16().collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr());
        if !handle.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if !hwnd.is_null() {
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
            return true;
        }
    }
    false
}

#[cfg(not(windows))]
fn focus_existing_instance_if_running() -> bool {
    false
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct AppConfig {
    player_mode: String,     // "builtin" | "mpv"
    codec_pref: String,      // "auto" | "av1" | "vp9" | "avc"
    max_height: u64,         // 0 = uncapped, 2160, 1440, 1080
    cookies_browser: String, // "none" | "firefox" | "chrome" | "edge" | "brave"
    cookies_file: String,    // optional path to Netscape cookies.txt
    auto_mpv_long: bool,     // opt-in: auto-use mpv for >30m videos and live streams
    #[serde(default)]
    anime_mode: bool,        // real-time mpv GPU shaders (Anime4K + deband)
    #[serde(default)]
    download_dir: String,    // optional custom download folder
    #[serde(default)]
    config_version: u32,     // schema version for clean default migrations
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            player_mode: "builtin".to_string(),
            codec_pref: "auto".to_string(),
            max_height: 0,
            cookies_browser: "none".to_string(),
            cookies_file: String::new(),
            auto_mpv_long: false,
            anime_mode: false,
            download_dir: String::new(),
            config_version: 2,
        }
    }
}

fn resolved_download_dir(cfg: &AppConfig) -> PathBuf {
    let dir = if !cfg.download_dir.trim().is_empty() {
        PathBuf::from(cfg.download_dir.trim())
    } else {
        dirs::download_dir()
            .unwrap_or_else(data_dir)
            .join("Amoria")
    };
    let _ = fs::create_dir_all(&dir);
    dir
}

const SHADER_CLAMP: &str = include_str!("../shaders/Anime4K_Clamp_Highlights.glsl");
const SHADER_RESTORE: &str = include_str!("../shaders/Anime4K_Restore_CNN_M.glsl");
const SHADER_UPSCALE: &str = include_str!("../shaders/Anime4K_Upscale_CNN_x2_M.glsl");

fn ensure_anime_shaders() -> Option<String> {
    let dir = data_dir().join("shaders");
    fs::create_dir_all(&dir).ok()?;
    let specs = [
        ("Anime4K_Clamp_Highlights.glsl", SHADER_CLAMP),
        ("Anime4K_Restore_CNN_M.glsl", SHADER_RESTORE),
        ("Anime4K_Upscale_CNN_x2_M.glsl", SHADER_UPSCALE),
    ];
    let mut paths: Vec<String> = Vec::with_capacity(specs.len());
    for (name, body) in specs {
        let p = dir.join(name);
        if !p.is_file() || fs::metadata(&p).map(|m| m.len() as usize != body.len()).unwrap_or(true) {
            fs::write(&p, body).ok()?;
        }
        paths.push(p.to_string_lossy().to_string());
    }
    let sep = if cfg!(windows) { ";" } else { ":" };
    Some(paths.join(sep))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct SavedChannel {
    name: String,
    url: String,
    saved_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct WatchHistoryItem {
    id: String,
    url: String,
    title: String,
    channel: String,
    channel_url: String,
    thumbnail: Option<String>,
    duration: f64,
    stream_label: String,
    watched_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct VideoStream {
    format_id: String,
    height: u64,
    width: u64,
    fps: f64,
    vcodec: String,
    codec_family: String,
    vbr_kbps: f64,
    ext: String,
    url: String,
    label: String,
    has_audio: bool,
    is_hls: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct AudioStream {
    format_id: String,
    acodec: String,
    abr_kbps: f64,
    ext: String,
    url: String,
    label: String,
    is_hls: bool,
    is_original: bool,
    is_dubbed: bool,
}

fn data_dir() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Amoria");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn config_file() -> PathBuf {
    data_dir().join("config.json")
}

fn channels_file() -> PathBuf {
    data_dir().join("channels.json")
}

fn history_file() -> PathBuf {
    data_dir().join("history.json")
}

fn builtin_cookies_file() -> PathBuf {
    data_dir().join("youtube_session.txt")
}

fn has_builtin_session() -> bool {
    let p = builtin_cookies_file();
    p.is_file() && p.metadata().map(|m| m.len() > 80).unwrap_or(false)
}

fn load_config() -> AppConfig {
    let mut cfg = AppConfig::default();
    if let Ok(raw) = fs::read_to_string(config_file()) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            if let Some(s) = v.get("player_mode").and_then(|x| x.as_str()) {
                cfg.player_mode = s.to_string();
            }
            if let Some(s) = v.get("codec_pref").and_then(|x| x.as_str()) {
                cfg.codec_pref = s.to_string();
            }
            if let Some(n) = v.get("max_height").and_then(|x| x.as_u64()) {
                cfg.max_height = n;
            }
            if let Some(s) = v.get("cookies_browser").and_then(|x| x.as_str()) {
                cfg.cookies_browser = s.to_string();
            }
            if let Some(s) = v.get("cookies_file").and_then(|x| x.as_str()) {
                cfg.cookies_file = s.to_string();
            }
            if let Some(b) = v.get("anime_mode").and_then(|x| x.as_bool()) {
                cfg.anime_mode = b;
            }
            if let Some(s) = v.get("download_dir").and_then(|x| x.as_str()) {
                cfg.download_dir = s.to_string();
            }
            let ver = v.get("config_version").and_then(|x| x.as_u64()).unwrap_or(1) as u32;
            if ver < 2 {
                // v1 defaulted auto_mpv_long to true; migrate to opt-in (false) so videos stay in-app
                cfg.auto_mpv_long = false;
                cfg.config_version = 2;
                save_config_struct(&cfg);
            } else {
                cfg.config_version = ver;
                if let Some(b) = v.get("auto_mpv_long").and_then(|x| x.as_bool()) {
                    cfg.auto_mpv_long = b;
                }
            }
        }
    }
    cfg
}

fn apply_cookies_args(cmd: &mut Command, cookies_file: &str, cookies_browser: &str) -> bool {
    let builtin = builtin_cookies_file();
    if has_builtin_session() {
        cmd.arg("--cookies").arg(&builtin);
        return true;
    }
    let cf = cookies_file.trim();
    if !cf.is_empty() && PathBuf::from(cf).is_file() {
        cmd.arg("--cookies").arg(cf);
        return true;
    }
    let cb = cookies_browser.trim().to_lowercase();
    if !cb.is_empty() && cb != "none" {
        cmd.arg("--cookies-from-browser").arg(&cb);
        return true;
    }
    false
}

fn save_config_struct(cfg: &AppConfig) {
    if let Ok(s) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(config_file(), s);
    }
}

fn load_channels() -> Vec<SavedChannel> {
    fs::read_to_string(channels_file())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_channels(items: &[SavedChannel]) {
    if let Ok(s) = serde_json::to_string_pretty(items) {
        let _ = fs::write(channels_file(), s);
    }
}

fn load_history() -> Vec<WatchHistoryItem> {
    fs::read_to_string(history_file())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_history(items: &[WatchHistoryItem]) {
    let slice = if items.len() > 80 { &items[..80] } else { items };
    if let Ok(s) = serde_json::to_string_pretty(slice) {
        let _ = fs::write(history_file(), s);
    }
}

fn push_history(item: WatchHistoryItem) {
    let mut items: Vec<WatchHistoryItem> = load_history()
        .into_iter()
        .filter(|x| x.id != item.id)
        .collect();
    items.insert(0, item);
    save_history(&items);
}

fn which_on_path(bin: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let cand = dir.join(bin);
        if cand.is_file() {
            return Some(cand);
        }
        #[cfg(windows)]
        {
            let exe = dir.join(format!("{bin}.exe"));
            if exe.is_file() {
                return Some(exe);
            }
        }
    }
    None
}

#[derive(Clone)]
enum YtDlpBin {
    Direct(PathBuf),
    PythonModule(PathBuf),
}

impl YtDlpBin {
    fn command(&self) -> Command {
        match self {
            YtDlpBin::Direct(p) => Command::new(p),
            YtDlpBin::PythonModule(py) => {
                let mut c = Command::new(py);
                c.args(["-m", "yt_dlp"]);
                c
            }
        }
    }
}

fn find_ytdlp() -> Option<YtDlpBin> {
    if let Some(p) = which_on_path("yt-dlp") {
        return Some(YtDlpBin::Direct(p));
    }
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let py_root = PathBuf::from(appdata).join("Python");
            if let Ok(entries) = fs::read_dir(&py_root) {
                for ent in entries.flatten() {
                    let cand = ent.path().join("Scripts").join("yt-dlp.exe");
                    if cand.is_file() {
                        return Some(YtDlpBin::Direct(cand));
                    }
                }
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let link = PathBuf::from(&local)
                .join("Microsoft")
                .join("WinGet")
                .join("Links")
                .join("yt-dlp.exe");
            if link.is_file() {
                return Some(YtDlpBin::Direct(link));
            }
        }
        if let Some(py) = which_on_path("python") {
            return Some(YtDlpBin::PythonModule(py));
        }
    }
    #[cfg(not(windows))]
    {
        for p in ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(YtDlpBin::Direct(pb));
            }
        }
        if let Some(py) = which_on_path("python3").or_else(|| which_on_path("python")) {
            return Some(YtDlpBin::PythonModule(py));
        }
    }
    None
}

fn find_mpv() -> Option<PathBuf> {
    if let Some(p) = which_on_path("mpv") {
        return Some(p);
    }
    #[cfg(windows)]
    {
        let mut candidates = vec![
            PathBuf::from(r"C:\Program Files\MPV Player\mpv.exe"),
            PathBuf::from(r"C:\Program Files (x86)\MPV Player\mpv.exe"),
            PathBuf::from(r"C:\Program Files\mpv\mpv.exe"),
            PathBuf::from(r"C:\Program Files (x86)\mpv\mpv.exe"),
            PathBuf::from(r"C:\mpv\mpv.exe"),
        ];
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let l = PathBuf::from(&local);
            candidates.push(l.join("Programs").join("mpv").join("mpv.exe"));
            candidates.push(l.join("mpv").join("mpv.exe"));
            candidates.push(l.join("Microsoft").join("WinGet").join("Links").join("mpv.exe"));
            let pkgs = l.join("Microsoft").join("WinGet").join("Packages");
            if let Ok(entries) = fs::read_dir(&pkgs) {
                for ent in entries.flatten() {
                    if ent.file_name().to_string_lossy().to_lowercase().contains("mpv") {
                        let direct = ent.path().join("mpv.exe");
                        if direct.is_file() {
                            return Some(direct);
                        }
                    }
                }
            }
        }
        for c in candidates {
            if c.is_file() {
                return Some(c);
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        for p in [
            "/opt/homebrew/bin/mpv",
            "/usr/local/bin/mpv",
            "/Applications/mpv.app/Contents/MacOS/mpv",
        ] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(pb);
            }
        }
    }
    None
}

fn find_ffmpeg() -> Option<PathBuf> {
    if let Some(p) = which_on_path("ffmpeg") {
        return Some(p);
    }
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let l = PathBuf::from(&local);
            let link = l.join("Microsoft").join("WinGet").join("Links").join("ffmpeg.exe");
            if link.is_file() {
                return Some(link);
            }
            let pkgs = l.join("Microsoft").join("WinGet").join("Packages");
            if let Ok(entries) = fs::read_dir(&pkgs) {
                for ent in entries.flatten() {
                    if ent.file_name().to_string_lossy().to_lowercase().contains("ffmpeg") {
                        if let Ok(sub) = fs::read_dir(ent.path()) {
                            for s in sub.flatten() {
                                let cand = s.path().join("bin").join("ffmpeg.exe");
                                if cand.is_file() {
                                    return Some(cand);
                                }
                            }
                        }
                        let direct = ent.path().join("bin").join("ffmpeg.exe");
                        if direct.is_file() {
                            return Some(direct);
                        }
                    }
                }
            }
        }
        for p in [r"C:\ffmpeg\bin\ffmpeg.exe", r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(pb);
            }
        }
    }
    #[cfg(not(windows))]
    {
        for p in ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(pb);
            }
        }
    }
    None
}

fn get_ffmpeg_version() -> Option<String> {
    let bin = find_ffmpeg()?;
    let mut cmd = Command::new(bin);
    cmd.arg("-version");
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let first = String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .to_string();
    first
        .split_whitespace()
        .nth(2)
        .map(|s| s.split('-').next().unwrap_or(s).to_string())
}

fn get_ytdlp_version() -> Option<String> {
    let bin = find_ytdlp()?;
    let mut cmd = bin.command();
    cmd.arg("--version");
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if v.is_empty() { None } else { Some(v) }
}

fn get_mpv_version() -> Option<String> {
    let exe = find_mpv()?;
    let mut cmd = Command::new(exe);
    cmd.arg("--version");
    no_window(&mut cmd);
    let out = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next().unwrap_or("");
    let ver = first
        .strip_prefix("mpv ")
        .and_then(|r| r.split_whitespace().next())
        .unwrap_or("Installed")
        .to_string();
    Some(ver)
}

fn classify_vcodec(vcodec: &str) -> String {
    let low = vcodec.to_lowercase();
    if low.starts_with("av01") || low.contains("av1") {
        "av1".to_string()
    } else if low.starts_with("vp9") || low.starts_with("vp09") {
        "vp9".to_string()
    } else if low.starts_with("avc") || low.contains("264") {
        "avc".to_string()
    } else {
        "other".to_string()
    }
}

fn pretty_vcodec(family: &str) -> &'static str {
    match family {
        "av1" => "AV1",
        "vp9" => "VP9",
        "avc" => "H.264",
        _ => "VID",
    }
}

fn pretty_acodec(acodec: &str) -> &'static str {
    let low = acodec.to_lowercase();
    if low.contains("opus") {
        "Opus"
    } else if low.contains("mp4a") || low.contains("aac") {
        "AAC"
    } else {
        "Audio"
    }
}

fn format_bitrate(kbps: f64) -> String {
    if kbps >= 1000.0 {
        format!("{:.1} Mbps", kbps / 1000.0)
    } else if kbps > 0.0 {
        format!("{:.0} kbps", kbps)
    } else {
        "Auto".to_string()
    }
}

fn parse_flat_entries(raw: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let Some(entries) = raw.get("entries").and_then(|e| e.as_array()) else {
        return out;
    };
    let parent_channel = raw
        .get("channel")
        .or_else(|| raw.get("uploader"))
        .and_then(|x| x.as_str())
        .unwrap_or("YouTube");
    let parent_channel_url = raw
        .get("channel_url")
        .or_else(|| raw.get("uploader_url"))
        .and_then(|x| x.as_str())
        .unwrap_or("");

    for e in entries {
        let id = e.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let title = e.get("title").and_then(|x| x.as_str()).unwrap_or("Untitled");
        if title == "[Deleted video]" || title == "[Private video]" {
            continue;
        }
        let url = e
            .get("webpage_url")
            .or_else(|| e.get("url"))
            .and_then(|x| x.as_str())
            .map(|u| {
                if u.starts_with("http") {
                    u.to_string()
                } else {
                    format!("https://www.youtube.com/watch?v={id}")
                }
            })
            .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={id}"));

        let channel = e
            .get("channel")
            .or_else(|| e.get("uploader"))
            .and_then(|x| x.as_str())
            .unwrap_or(parent_channel)
            .to_string();
        let channel_url = e
            .get("channel_url")
            .or_else(|| e.get("uploader_url"))
            .and_then(|x| x.as_str())
            .unwrap_or(parent_channel_url)
            .to_string();

        let thumb = e
            .get("thumbnails")
            .and_then(|t| t.as_array())
            .and_then(|a| a.last())
            .and_then(|t| t.get("url"))
            .and_then(|u| u.as_str())
            .map(|s| s.to_string())
            .or_else(|| {
                e.get("thumbnail")
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));

        out.push(json!({
            "id": id,
            "url": url,
            "title": title,
            "channel": channel,
            "channel_url": channel_url,
            "duration": e.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0),
            "view_count": e.get("view_count").and_then(|x| x.as_u64()).unwrap_or(0),
            "thumbnail": thumb,
        }));
    }
    out
}

#[tauri::command]
async fn get_state() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let cfg = load_config();
        let mpv_path = find_mpv();
        let mpv_ver = get_mpv_version();
        let ytdlp_ver = get_ytdlp_version();
        let ffmpeg_ver = get_ffmpeg_version();
        let dl_dir = resolved_download_dir(&cfg);
        json!({
            "ok": true,
            "config": cfg,
            "download_dir": dl_dir.to_string_lossy().to_string(),
            "signed_in": has_builtin_session(),
            "channels": load_channels(),
            "history": load_history(),
            "engines": {
                "ytdlp_version": ytdlp_ver,
                "mpv_available": mpv_path.is_some(),
                "mpv_version": mpv_ver,
                "mpv_path": mpv_path.map(|p| p.to_string_lossy().to_string()),
                "ffmpeg_version": ffmpeg_ver,
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_youtube(query: String, limit: Option<u32>) -> Result<Value, String> {
    let q = query.trim().to_string();
    if q.is_empty() {
        return Err("Enter a search term or YouTube URL.".to_string());
    }
    let count = limit.unwrap_or(16).clamp(4, 24);

    tauri::async_runtime::spawn_blocking(move || {
        let bin = find_ytdlp().ok_or_else(|| "yt-dlp is not installed.".to_string())?;
        let target = if q.starts_with("http://") || q.starts_with("https://") {
            q.clone()
        } else {
            format!("ytsearch{count}:{q}")
        };

        let mut cmd = bin.command();
        cmd.args([
            "--flat-playlist",
            "--dump-single-json",
            "--no-warnings",
            "--playlist-end",
            &count.to_string(),
            &target,
        ]);
        no_window(&mut cmd);

        let out = cmd.output().map_err(|e| format!("Search failed: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(err.lines().last().unwrap_or("YouTube search failed.").to_string());
        }

        let val: Value =
            serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid search data: {e}"))?;
        let items = parse_flat_entries(&val);
        Ok(json!({ "ok": true, "items": items }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_feed(
    feed: String,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
    limit: Option<u32>,
) -> Result<Value, String> {
    let cfg = load_config();
    let cb = cookies_browser.unwrap_or(cfg.cookies_browser);
    let cf = cookies_file.unwrap_or(cfg.cookies_file);
    let has_builtin = has_builtin_session();
    let has_file = !cf.trim().is_empty() && PathBuf::from(cf.trim()).is_file();
    let has_browser = !cb.trim().is_empty() && cb.trim().to_lowercase() != "none";
    if !has_builtin && !has_file && !has_browser {
        return Err("Sign in to YouTube first to load your personal feeds.".to_string());
    }
    let count = limit.unwrap_or(20).clamp(6, 30);
    let (target, label) = match feed.to_lowercase().as_str() {
        "recommended" | "home" => (":ytrecommended", "RECOMMENDED"),
        "subscriptions" | "subs" => (":ytsubs", "SUBSCRIPTIONS"),
        "watchlater" | "wl" => (":ytwatchlater", "WATCH LATER"),
        _ => return Err("Unknown feed type.".to_string()),
    };
    let label_str = label.to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = find_ytdlp().ok_or_else(|| "yt-dlp is not installed.".to_string())?;
        let mut cmd = bin.command();
        cmd.args([
            "--flat-playlist",
            "--dump-single-json",
            "--no-warnings",
            "--playlist-end",
            &count.to_string(),
        ]);
        apply_cookies_args(&mut cmd, &cf, &cb);
        cmd.arg(target);
        no_window(&mut cmd);

        let out = cmd.output().map_err(|e| format!("Failed to load feed: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let last = err.lines().last().unwrap_or("Could not load feed.").to_string();
            if last.to_lowercase().contains("cookie") || last.to_lowercase().contains("dpapi") || last.to_lowercase().contains("locked") {
                return Err("Chrome/Edge locks its cookie database on Windows while open. Export YouTube cookies to a cookies.txt file in Settings (works while Chrome stays open) or use Firefox.".to_string());
            }
            return Err(last);
        }

        let val: Value =
            serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid feed data: {e}"))?;
        let items = parse_flat_entries(&val);
        Ok(json!({ "ok": true, "label": label_str, "items": items }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn browse_twitch(
    query: Option<String>,
    category: Option<String>,
    limit: Option<u32>,
) -> Result<Value, String> {
    let count = limit.unwrap_or(18);
    tauri::async_runtime::spawn_blocking(move || twitch::browse_twitch_sync(query, category, count))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_twitch_channel(channel: String, tab: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || twitch::load_twitch_channel_sync(channel, tab))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn check_twitch_live_status(logins: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || twitch::check_twitch_live_status_sync(logins))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_twitch_emotes(channel_login: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || twitch::fetch_twitch_emotes_sync(channel_login))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_recommendations(
    platform: String,
    video_id: Option<String>,
    channel_login: Option<String>,
    content_kind: Option<String>,
    current_url: Option<String>,
    limit: Option<u32>,
) -> Result<Value, String> {
    let cap = limit.unwrap_or(16).clamp(4, 24) as usize;
    let plat = platform.trim().to_lowercase();
    tauri::async_runtime::spawn_blocking(move || {
        if plat == "twitch" {
            twitch::fetch_twitch_recommendations_sync(channel_login, content_kind, current_url, cap)
        } else {
            let vid = video_id.unwrap_or_default();
            recommendations::fetch_youtube_recommendations_sync(&vid, cap)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_channel(channel_url: String, tab: Option<String>) -> Result<Value, String> {
    let raw = channel_url.trim().to_string();
    if raw.is_empty() {
        return Err("Channel URL or @handle is missing.".to_string());
    }
    if twitch::is_twitch_url(&raw) {
        return tauri::async_runtime::spawn_blocking(move || {
            twitch::load_twitch_channel_sync(raw, tab)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    let section = match tab.as_deref() {
        Some("streams") | Some("live") => "streams",
        _ => "videos",
    };

    let base_url = if raw.starts_with('@') {
        format!("https://www.youtube.com/{raw}")
    } else if raw.starts_with("http://") || raw.starts_with("https://") {
        let trimmed = raw.trim_end_matches('/');
        trimmed
            .strip_suffix("/videos")
            .or_else(|| trimmed.strip_suffix("/streams"))
            .or_else(|| trimmed.strip_suffix("/shorts"))
            .or_else(|| trimmed.strip_suffix("/featured"))
            .unwrap_or(trimmed)
            .to_string()
    } else {
        format!("https://www.youtube.com/@{raw}")
    };

    let url = if base_url.contains("/playlist") {
        base_url.clone()
    } else {
        format!("{base_url}/{section}")
    };
    let canonical_channel_url = base_url.clone();
    let cfg = load_config();
    let cookies = cfg.cookies_browser.to_lowercase();
    let cookies_file = cfg.cookies_file.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = find_ytdlp().ok_or_else(|| "yt-dlp is not installed.".to_string())?;
        let mut cmd = bin.command();
        cmd.args([
            "--flat-playlist",
            "--dump-single-json",
            "--no-warnings",
            "--playlist-end",
            "20",
        ]);
        apply_cookies_args(&mut cmd, &cookies_file, &cookies);
        cmd.arg(&url);
        no_window(&mut cmd);

        let out = cmd.output().map_err(|e| format!("Channel load failed: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(err.lines().last().unwrap_or("Could not load channel.").to_string());
        }

        let val: Value =
            serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid channel data: {e}"))?;
        let channel_name = val
            .get("channel")
            .or_else(|| val.get("uploader"))
            .or_else(|| val.get("title"))
            .and_then(|x| x.as_str())
            .unwrap_or("Channel")
            .to_string();
        let items = parse_flat_entries(&val);
        Ok(json!({
            "ok": true,
            "channel": channel_name,
            "channel_url": canonical_channel_url,
            "tab": section,
            "items": items
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn resolve_video(
    url: String,
    codec_pref: Option<String>,
    max_height: Option<u64>,
    cookies_browser: Option<String>,
) -> Result<Value, String> {
    let trimmed_url = url.trim().to_string();
    if trimmed_url.is_empty() {
        return Err("Video URL is required.".to_string());
    }
    let raw_url = twitch::normalize_twitch_input(&trimmed_url).unwrap_or(trimmed_url);
    let is_twitch_input = twitch::is_twitch_url(&raw_url);
    let cfg = load_config();
    let pref = codec_pref.unwrap_or(cfg.codec_pref).to_lowercase();
    let cap_h = max_height.unwrap_or(cfg.max_height);
    let cookies = cookies_browser.unwrap_or(cfg.cookies_browser).to_lowercase();
    let cookies_file = cfg.cookies_file.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let bin = find_ytdlp().ok_or_else(|| "yt-dlp is not installed.".to_string())?;
        let mut cmd = bin.command();
        cmd.args([
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--skip-download",
        ]);
        if !is_twitch_input {
            apply_cookies_args(&mut cmd, &cookies_file, &cookies);
        }
        cmd.arg(&raw_url);
        no_window(&mut cmd);

        let out = cmd.output().map_err(|e| format!("Failed to resolve video: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(err.lines().last().unwrap_or("Failed to inspect video.").to_string());
        }

        let info: Value =
            serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid video JSON: {e}"))?;

        let formats = info
            .get("formats")
            .and_then(|f| f.as_array())
            .cloned()
            .unwrap_or_default();

        let extractor = info
            .get("extractor")
            .or_else(|| info.get("extractor_key"))
            .and_then(|x| x.as_str())
            .unwrap_or("");
        let is_twitch = is_twitch_input || extractor.to_lowercase().starts_with("twitch");
        let info_is_live = info.get("is_live").and_then(|x| x.as_bool()).unwrap_or(false)
            || info.get("live_status").and_then(|x| x.as_str()) == Some("is_live");
        let content_kind = if is_twitch {
            twitch::detect_twitch_content_kind(&raw_url, extractor)
        } else if info_is_live {
            "live"
        } else {
            "video"
        };
        let is_live = if is_twitch {
            content_kind == "live"
        } else {
            info_is_live
        };

        let has_landscape_clip = is_twitch
            && content_kind == "clip"
            && formats.iter().any(|f| {
                let fid = f.get("format_id").and_then(|x| x.as_str()).unwrap_or("");
                let h = f.get("height").and_then(|x| x.as_u64()).unwrap_or(0);
                h > 0 && !fid.to_lowercase().starts_with("portrait")
            });

        let mut https_videos: Vec<VideoStream> = Vec::new();
        let mut hls_videos: Vec<VideoStream> = Vec::new();
        let mut https_audios: Vec<AudioStream> = Vec::new();
        let mut hls_audios: Vec<AudioStream> = Vec::new();

        for f in &formats {
            let Some(furl) = f.get("url").and_then(|x| x.as_str()) else {
                continue;
            };
            let proto = f.get("protocol").and_then(|x| x.as_str()).unwrap_or("");
            let is_hls = proto.contains("m3u8");
            if proto.contains("dash") {
                continue;
            }
            let vcodec_opt = f.get("vcodec").and_then(|x| x.as_str());
            let acodec_opt = f.get("acodec").and_then(|x| x.as_str());
            let ext = f.get("ext").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let fid = f.get("format_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let note = f.get("format_note").and_then(|x| x.as_str()).unwrap_or("");
            let lang = f.get("language").and_then(|x| x.as_str()).unwrap_or("");
            let note_low = note.to_lowercase();
            let h = f.get("height").and_then(|x| x.as_u64()).unwrap_or(0);
            let w = f.get("width").and_then(|x| x.as_u64()).unwrap_or(0);

            if has_landscape_clip && fid.to_lowercase().starts_with("portrait") {
                continue;
            }

            let is_video_fmt = match vcodec_opt {
                Some(vc) => vc != "none",
                None => h > 0,
            };

            if is_video_fmt {
                if h == 0 {
                    continue;
                }
                let vcodec = vcodec_opt.unwrap_or("avc1");
                let has_audio = match acodec_opt {
                    Some(ac) => ac != "none",
                    None => is_twitch,
                };
                let fps = f.get("fps").and_then(|x| x.as_f64()).unwrap_or(30.0);
                let vbr = f
                    .get("vbr")
                    .or_else(|| f.get("tbr"))
                    .and_then(|x| x.as_f64())
                    .unwrap_or(0.0);
                let fam = classify_vcodec(vcodec);
                let fps_tag = if fps >= 48.0 {
                    format!("{}", fps.round() as u32)
                } else {
                    String::new()
                };
                let source_tag = if fid.to_lowercase().contains("source") {
                    " (Source)"
                } else {
                    ""
                };
                let label = format!(
                    "{h}p{fps_tag}{source_tag} · {} · {}{}",
                    pretty_vcodec(&fam),
                    format_bitrate(vbr),
                    if is_hls { " · HLS" } else { "" }
                );
                let stream = VideoStream {
                    format_id: fid,
                    height: h,
                    width: w,
                    fps,
                    vcodec: vcodec.to_string(),
                    codec_family: fam,
                    vbr_kbps: vbr,
                    ext,
                    url: furl.to_string(),
                    label,
                    has_audio,
                    is_hls,
                };
                if is_hls {
                    hls_videos.push(stream);
                } else {
                    https_videos.push(stream);
                }
            } else {
                let acodec = acodec_opt.unwrap_or("none");
                // Audio-only stream: includes both direct https (140, 251) and HLS (234, 233, audio_only)
                let is_hls_audio = is_hls && (fid.starts_with("234") || fid.starts_with("233") || acodec != "none");
                if !is_hls_audio && acodec == "none" {
                    continue;
                }
                let abr = f
                    .get("abr")
                    .or_else(|| f.get("tbr"))
                    .and_then(|x| x.as_f64())
                    .unwrap_or_else(|| if fid.starts_with("234") { 128.0 } else if fid.starts_with("233") { 48.0 } else { 0.0 });
                let is_dubbed = note_low.contains("dubbed");
                let is_original = !is_dubbed && (note_low.contains("original") || note_low.contains("default"));
                let lang_tag = if !lang.is_empty() {
                    if is_original {
                        format!(" · {lang} (Orig)")
                    } else if is_dubbed {
                        format!(" · {lang} (Dub)")
                    } else {
                        format!(" · {lang}")
                    }
                } else {
                    String::new()
                };
                let codec_name = if is_hls && acodec == "none" {
                    "AAC HLS"
                } else {
                    pretty_acodec(acodec)
                };
                let label = format!("{codec_name} · {}{lang_tag}", format_bitrate(abr));
                let astream = AudioStream {
                    format_id: fid,
                    acodec: if is_hls && acodec == "none" { "aac".to_string() } else { acodec.to_string() },
                    abr_kbps: abr,
                    ext,
                    url: furl.to_string(),
                    label,
                    is_hls,
                    is_original,
                    is_dubbed,
                };
                if is_hls {
                    hls_audios.push(astream);
                } else {
                    https_audios.push(astream);
                }
            }
        }

        let sort_videos = |list: &mut Vec<VideoStream>| {
            list.sort_by(|a, b| {
                b.height
                    .cmp(&a.height)
                    .then_with(|| b.vbr_kbps.partial_cmp(&a.vbr_kbps).unwrap_or(std::cmp::Ordering::Equal))
                    .then_with(|| b.fps.partial_cmp(&a.fps).unwrap_or(std::cmp::Ordering::Equal))
            });
        };
        sort_videos(&mut https_videos);
        sort_videos(&mut hls_videos);

        let sort_audios = |list: &mut Vec<AudioStream>| {
            list.sort_by(|a, b| {
                b.is_original
                    .cmp(&a.is_original)
                    .then_with(|| a.is_dubbed.cmp(&b.is_dubbed))
                    .then_with(|| b.abr_kbps.partial_cmp(&a.abr_kbps).unwrap_or(std::cmp::Ordering::Equal))
                    .then_with(|| {
                        let a_opus = a.acodec.to_lowercase().contains("opus");
                        let b_opus = b.acodec.to_lowercase().contains("opus");
                        b_opus.cmp(&a_opus)
                    })
            });
        };
        sort_audios(&mut https_audios);
        sort_audios(&mut hls_audios);

        if https_videos.is_empty() && hls_videos.is_empty() {
            return Err("No playable video streams found for this link.".to_string());
        }

        let pick_best_video = |src: &[VideoStream]| -> Option<VideoStream> {
            if src.is_empty() {
                return None;
            }
            let eligible: Vec<&VideoStream> = src
                .iter()
                .filter(|s| cap_h == 0 || s.height <= cap_h)
                .collect();
            let pool: Vec<&VideoStream> = if eligible.is_empty() {
                src.iter().collect()
            } else {
                eligible
            };
            if matches!(pref.as_str(), "av1" | "vp9" | "avc") {
                let max_avail_h = pool.first().map(|s| s.height).unwrap_or(0);
                pool.iter()
                    .find(|s| s.height == max_avail_h && s.codec_family == pref)
                    .or_else(|| pool.iter().find(|s| s.codec_family == pref))
                    .copied()
                    .or_else(|| pool.first().copied())
                    .cloned()
            } else {
                pool.first().copied().cloned()
            }
        };

        // Built-in HTML5 player prefers direct HTTPS; mpv prefers fast unthrottled HLS when available
        let selected_https_video = pick_best_video(&https_videos);
        let selected_hls_video = pick_best_video(&hls_videos);

        let selected_video: VideoStream = if is_live {
            selected_hls_video
                .clone()
                .or_else(|| selected_https_video.clone())
                .ok_or_else(|| "No playable video streams found for this link.".to_string())?
        } else {
            selected_https_video
                .clone()
                .or_else(|| selected_hls_video.clone())
                .ok_or_else(|| "No playable video streams found for this link.".to_string())?
        };

        let selected_mpv_video: VideoStream = selected_hls_video
            .clone()
            .or_else(|| selected_https_video.clone())
            .ok_or_else(|| "No playable video streams found for this link.".to_string())?;

        let selected_audio: Option<AudioStream> = https_audios
            .first()
            .cloned()
            .or_else(|| hls_audios.first().cloned());

        let selected_mpv_audio: Option<AudioStream> = hls_audios
            .first()
            .cloned()
            .or_else(|| https_audios.first().cloned());

        // Combine unique streams for dropdown (HTTPS first for built-in, plus top HLS for mpv)
        let mut combined_videos: Vec<VideoStream> = Vec::new();
        for s in https_videos.iter().chain(hls_videos.iter()) {
            let exists = combined_videos.iter().any(|d| {
                d.height == s.height
                    && d.codec_family == s.codec_family
                    && d.is_hls == s.is_hls
                    && (d.fps >= 48.0) == (s.fps >= 48.0)
            });
            if !exists {
                combined_videos.push(s.clone());
            }
            if combined_videos.len() >= 18 {
                break;
            }
        }
        let mut combined_audios: Vec<AudioStream> = Vec::new();
        for a in https_audios.iter().take(4).chain(hls_audios.iter().take(3)) {
            combined_audios.push(a.clone());
        }
        let dedup_videos = combined_videos;
        let audio_streams = combined_audios;

        // Extract English VTT subtitle URL if available
        let mut subtitle_url: Option<String> = None;
        for key in ["subtitles", "automatic_captions"] {
            if subtitle_url.is_some() {
                break;
            }
            if let Some(obj) = info.get(key).and_then(|x| x.as_object()) {
                for lang in ["en", "en-orig", "en-US"] {
                    if let Some(tracks) = obj.get(lang).and_then(|x| x.as_array()) {
                        if let Some(vtt) = tracks
                            .iter()
                            .find(|t| t.get("ext").and_then(|e| e.as_str()) == Some("vtt"))
                            .and_then(|t| t.get("url"))
                            .and_then(|u| u.as_str())
                        {
                            subtitle_url = Some(vtt.to_string());
                            break;
                        }
                    }
                }
            }
        }

        let id = info.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let title = info
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("Untitled")
            .to_string();
        let webpage_url = info
            .get("webpage_url")
            .and_then(|x| x.as_str())
            .unwrap_or(&raw_url)
            .to_string();
        let channel = info
            .get("channel")
            .or_else(|| info.get("uploader"))
            .and_then(|x| x.as_str())
            .unwrap_or(if is_twitch { "Twitch" } else { "YouTube" })
            .to_string();

        let twitch_login: Option<String> = if is_twitch {
            twitch::extract_twitch_login(&webpage_url)
                .or_else(|| twitch::extract_twitch_login(&raw_url))
                .or_else(|| {
                    if content_kind != "clip" {
                        info.get("uploader_id")
                            .and_then(|x| x.as_str())
                            .map(|s| s.to_lowercase())
                            .filter(|s| twitch::is_valid_twitch_login(s))
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    let cand: String = channel
                        .to_lowercase()
                        .chars()
                        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                        .collect();
                    twitch::is_valid_twitch_login(&cand).then_some(cand)
                })
        } else {
            None
        };

        let mut channel_url = info
            .get("channel_url")
            .or_else(|| info.get("uploader_url"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        if channel_url.is_empty() {
            if let Some(ref login) = twitch_login {
                channel_url = format!("https://www.twitch.tv/{login}");
            }
        }
        let duration = info.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0);
        let view_count = info
            .get("concurrent_view_count")
            .or_else(|| info.get("view_count"))
            .and_then(|x| x.as_u64())
            .unwrap_or(0);
        let description = info
            .get("description")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .chars()
            .take(1200)
            .collect::<String>();
        let thumbnail = info
            .get("thumbnail")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string());

        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        push_history(WatchHistoryItem {
            id: id.clone(),
            url: webpage_url.clone(),
            title: title.clone(),
            channel: channel.clone(),
            channel_url: channel_url.clone(),
            thumbnail: thumbnail.clone(),
            duration,
            stream_label: selected_video.label.clone(),
            watched_at: now,
        });

        Ok(json!({
            "ok": true,
            "video": {
                "id": id,
                "url": webpage_url,
                "title": title,
                "channel": channel,
                "channel_url": channel_url,
                "twitch_channel": twitch_login,
                "platform": if is_twitch { "twitch" } else { "youtube" },
                "content_kind": content_kind,
                "duration": duration,
                "is_live": is_live,
                "view_count": view_count,
                "description": description,
                "thumbnail": thumbnail,
                "subtitle_url": subtitle_url,
                "selected_video": selected_video,
                "selected_audio": selected_audio,
                "selected_mpv_video": selected_mpv_video,
                "selected_mpv_audio": selected_mpv_audio,
                "video_streams": dedup_videos,
                "audio_streams": audio_streams,
            }
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn play_in_mpv(
    title: String,
    video_url: String,
    audio_url: Option<String>,
    subtitle_url: Option<String>,
    stream_label: Option<String>,
    start_seconds: Option<f64>,
    anime_mode: Option<bool>,
) -> Result<Value, String> {
    let mpv = find_mpv().ok_or_else(|| "mpv is not installed on this system.".to_string())?;
    let use_anime = anime_mode.unwrap_or_else(|| load_config().anime_mode);
    let win_title = match stream_label {
        Some(lbl) if !lbl.is_empty() && use_anime => format!("{title} [{lbl} · Anime4K]"),
        Some(lbl) if !lbl.is_empty() => format!("{title} [{lbl}]"),
        _ if use_anime => format!("{title} [Anime4K]"),
        _ => title,
    };

    let referrer = if video_url.contains("ttvnw.net") || video_url.contains("twitch.tv") {
        "--referrer=https://www.twitch.tv/"
    } else {
        "--referrer=https://www.youtube.com/"
    };

    let mut cmd = Command::new(mpv);
    cmd.args([
        "--force-window=immediate",
        "--hwdec=auto-safe",
        "--profile=high-quality",
        "--cache=yes",
        "--demuxer-max-bytes=128MiB",
        "--demuxer-max-back-bytes=32MiB",
        "--demuxer-readahead-secs=30",
        "--cache-pause-initial=no",
        "--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
        referrer,
        &format!("--force-media-title={win_title}"),
    ]);
    if use_anime {
        cmd.args([
            "--deband=yes",
            "--deband-iterations=2",
            "--deband-threshold=48",
            "--deband-range=16",
            "--scale=ewa_lanczossharp",
            "--cscale=ewa_lanczossharp",
        ]);
        if let Some(shader_list) = ensure_anime_shaders() {
            cmd.arg(format!("--glsl-shaders={shader_list}"));
        }
    }
    if let Some(secs) = start_seconds {
        if secs >= 1.0 {
            cmd.arg(format!("--start={:.0}", secs));
        }
    }
    if let Some(aurl) = audio_url.filter(|s| !s.is_empty()) {
        cmd.arg(format!("--audio-file={aurl}"));
    }
    if let Some(surl) = subtitle_url.filter(|s| !s.is_empty()) {
        cmd.arg(format!("--sub-file={surl}"));
        cmd.arg("--sub-visibility=no");
    }
    cmd.arg(&video_url);
    no_window(&mut cmd);

    cmd.spawn().map_err(|e| format!("Failed to launch mpv: {e}"))?;
    Ok(json!({ "ok": true, "anime_mode": use_anime }))
}

#[tauri::command]
fn toggle_channel(name: String, url: String) -> Result<Value, String> {
    let clean_url = url.trim().to_string();
    if clean_url.is_empty() {
        return Err("Channel URL is missing.".to_string());
    }
    let mut list = load_channels();
    let existed = list.iter().any(|c| c.url == clean_url);
    if existed {
        list.retain(|c| c.url != clean_url);
    } else {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        list.insert(
            0,
            SavedChannel {
                name: if name.trim().is_empty() {
                    "Channel".to_string()
                } else {
                    name.trim().to_string()
                },
                url: clean_url,
                saved_at: now,
            },
        );
    }
    save_channels(&list);
    Ok(json!({ "ok": true, "saved": !existed, "channels": list }))
}

#[tauri::command]
fn clear_history() -> Result<Value, String> {
    save_history(&[]);
    Ok(json!({ "ok": true, "history": [] }))
}

#[tauri::command]
fn save_settings(payload: Value) -> Result<Value, String> {
    let mut cfg = load_config();
    if let Some(s) = payload.get("player_mode").and_then(|x| x.as_str()) {
        if matches!(s, "builtin" | "mpv") {
            cfg.player_mode = s.to_string();
        }
    }
    if let Some(s) = payload.get("codec_pref").and_then(|x| x.as_str()) {
        if matches!(s, "auto" | "av1" | "vp9" | "avc") {
            cfg.codec_pref = s.to_string();
        }
    }
    if let Some(n) = payload.get("max_height").and_then(|x| x.as_u64()) {
        cfg.max_height = n;
    }
    if let Some(s) = payload.get("cookies_browser").and_then(|x| x.as_str()) {
        let low = s.trim().to_lowercase();
        if matches!(low.as_str(), "none" | "firefox" | "chrome" | "edge" | "brave") {
            cfg.cookies_browser = low;
        }
    }
    if let Some(s) = payload.get("cookies_file").and_then(|x| x.as_str()) {
        cfg.cookies_file = s.trim().to_string();
    }
    if let Some(b) = payload.get("auto_mpv_long").and_then(|x| x.as_bool()) {
        cfg.auto_mpv_long = b;
    }
    if let Some(b) = payload.get("anime_mode").and_then(|x| x.as_bool()) {
        cfg.anime_mode = b;
    }
    if let Some(s) = payload.get("download_dir").and_then(|x| x.as_str()) {
        cfg.download_dir = s.trim().to_string();
    }
    cfg.config_version = 2;
    save_config_struct(&cfg);
    let dl_dir = resolved_download_dir(&cfg);
    Ok(json!({ "ok": true, "config": cfg, "download_dir": dl_dir.to_string_lossy().to_string() }))
}

#[tauri::command]
async fn download_video(
    app: AppHandle,
    url: String,
    video_format_id: Option<String>,
    audio_format_id: Option<String>,
    stream_label: Option<String>,
) -> Result<Value, String> {
    let raw_url = url.trim().to_string();
    if raw_url.is_empty() {
        return Err("Missing video URL.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let bin = find_ytdlp().ok_or_else(|| "yt-dlp is not installed.".to_string())?;
        let cfg = load_config();
        let out_dir = resolved_download_dir(&cfg);
        let out_tmpl = out_dir.join("%(title).120B [%(id)s].%(ext)s");

        let vf = video_format_id.unwrap_or_default().trim().to_string();
        let af = audio_format_id.unwrap_or_default().trim().to_string();
        let fmt_spec = match (vf.is_empty(), af.is_empty()) {
            (false, false) => format!("{vf}+{af}/{vf}+bestaudio/bestvideo+bestaudio/best"),
            (false, true) => format!("{vf}+bestaudio/{vf}/best"),
            (true, false) => format!("bestvideo+{af}/bestvideo+bestaudio/best"),
            (true, true) => "bestvideo+bestaudio/best".to_string(),
        };

        let mut cmd = bin.command();
        cmd.args([
            "-f",
            &fmt_spec,
            "--no-playlist",
            "--no-warnings",
            "--newline",
            "--progress",
            "--merge-output-format",
            "mp4",
            "--progress-template",
            "download:AMORIA_PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
            "--print",
            "after_move:AMORIA_FILE|%(filepath)s",
            "-o",
            &out_tmpl.to_string_lossy(),
        ]);

        if let Some(ff) = find_ffmpeg() {
            if let Some(parent) = ff.parent() {
                cmd.args(["--ffmpeg-location", &parent.to_string_lossy()]);
            }
        }

        if !twitch::is_twitch_url(&raw_url) {
            apply_cookies_args(&mut cmd, &cfg.cookies_file, &cfg.cookies_browser);
        }

        cmd.arg(&raw_url);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        no_window(&mut cmd);

        let _ = app.emit(
            "download-progress",
            json!({
                "stage": "starting",
                "percent": "0%",
                "speed": "",
                "eta": "",
                "label": stream_label.clone().unwrap_or_default(),
            }),
        );

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start yt-dlp download: {e}"))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let stderr_handle = std::thread::spawn(move || {
            let mut buf = String::new();
            if let Some(err) = stderr {
                let reader = BufReader::new(err);
                for line in reader.lines().map_while(Result::ok) {
                    if !buf.is_empty() {
                        buf.push('\n');
                    }
                    buf.push_str(&line);
                }
            }
            buf
        });

        let mut saved_path: Option<String> = None;
        if let Some(out) = stdout {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("AMORIA_PROG|") {
                    let parts: Vec<&str> = rest.split('|').collect();
                    let pct = parts.first().copied().unwrap_or("").trim();
                    let spd = parts.get(1).copied().unwrap_or("").trim();
                    let eta = parts.get(2).copied().unwrap_or("").trim();
                    let _ = app.emit(
                        "download-progress",
                        json!({
                            "stage": "downloading",
                            "percent": pct,
                            "speed": spd,
                            "eta": eta,
                        }),
                    );
                } else if let Some(fp) = trimmed.strip_prefix("AMORIA_FILE|") {
                    let f = fp.trim();
                    if !f.is_empty() {
                        saved_path = Some(f.to_string());
                    }
                } else if trimmed.contains("[Merger]") || trimmed.contains("Merging formats") {
                    let _ = app.emit(
                        "download-progress",
                        json!({
                            "stage": "merging",
                            "percent": "100%",
                            "speed": "",
                            "eta": "",
                        }),
                    );
                }
            }
        }

        let status = child
            .wait()
            .map_err(|e| format!("Download interrupted: {e}"))?;
        let err_text = stderr_handle.join().unwrap_or_default();

        if !status.success() {
            let msg = err_text
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("Video download failed.")
                .to_string();
            return Err(msg);
        }

        let filename = saved_path
            .as_deref()
            .and_then(|p| PathBuf::from(p).file_name().map(|n| n.to_string_lossy().to_string()))
            .unwrap_or_else(|| "video.mp4".to_string());

        Ok(json!({
            "ok": true,
            "path": saved_path,
            "filename": filename,
            "dir": out_dir.to_string_lossy().to_string(),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn browse_download_dir() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let chosen = rfd::FileDialog::new()
            .set_title("Choose Amoria download folder")
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string());
        if let Some(ref p) = chosen {
            let mut cfg = load_config();
            cfg.download_dir = p.clone();
            save_config_struct(&cfg);
        }
        Ok(json!({ "ok": true, "path": chosen }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_download_folder() -> Result<Value, String> {
    let cfg = load_config();
    let dir = resolved_download_dir(&cfg);
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    Ok(json!({ "ok": true, "dir": dir.to_string_lossy().to_string() }))
}

#[tauri::command]
async fn browse_cookies_file() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let chosen = rfd::FileDialog::new()
            .set_title("Select YouTube cookies.txt file")
            .add_filter("Cookies text file", &["txt"])
            .pick_file()
            .map(|p| p.to_string_lossy().to_string());
        if let Some(ref p) = chosen {
            let mut cfg = load_config();
            cfg.cookies_file = p.clone();
            save_config_struct(&cfg);
        }
        json!({ "ok": true, "path": chosen })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn update_ytdlp() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        if let Some(YtDlpBin::Direct(p)) = find_ytdlp() {
            let mut cmd = Command::new(&p);
            cmd.arg("-U");
            no_window(&mut cmd);
            if let Ok(out) = cmd.output() {
                if out.status.success() {
                    let ver = get_ytdlp_version();
                    return Ok(json!({ "ok": true, "message": "yt-dlp updated.", "version": ver }));
                }
            }
        }
        if let Some(py) = which_on_path("python").or_else(|| which_on_path("python3")) {
            let mut cmd = Command::new(py);
            cmd.args(["-m", "pip", "install", "--user", "-U", "yt-dlp"]);
            no_window(&mut cmd);
            let out = cmd.output().map_err(|e| format!("Update failed: {e}"))?;
            if out.status.success() {
                let ver = get_ytdlp_version();
                return Ok(json!({ "ok": true, "message": "yt-dlp updated.", "version": ver }));
            }
        }
        Err("Could not update yt-dlp automatically.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_youtube_login(app: AppHandle) -> Result<Value, String> {
    if let Some(existing) = app.get_webview_window("yt-login") {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(json!({ "ok": true }));
    }
    let login_url = Url::parse(
        "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
    )
    .map_err(|e| e.to_string())?;

    let mut builder = WebviewWindowBuilder::new(&app, "yt-login", WebviewUrl::External(login_url))
        .title("Sign in to YouTube")
        .inner_size(540.0, 680.0)
        .center()
        .resizable(true);

    #[cfg(windows)]
    {
        builder = builder.user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
    }

    builder.build().map_err(|e| format!("Could not open sign-in window: {e}"))?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
async fn check_youtube_login(app: AppHandle) -> Result<Value, String> {
    let Some(win) = app.get_webview_window("yt-login") else {
        return Ok(json!({
            "ok": true,
            "open": false,
            "signed_in": has_builtin_session(),
        }));
    };

    let on_youtube = win
        .url()
        .map(|u| u.host_str().unwrap_or("").contains("youtube.com"))
        .unwrap_or(false);

    if !on_youtube {
        return Ok(json!({
            "ok": true,
            "open": true,
            "signed_in": false,
        }));
    }

    let yt_url = Url::parse("https://www.youtube.com/").map_err(|e| e.to_string())?;
    let cookies = win.cookies_for_url(yt_url).unwrap_or_default();

    let has_auth = cookies.iter().any(|c| {
        matches!(
            c.name(),
            "SAPISID" | "__Secure-3PAPISID" | "SID" | "__Secure-1PSID"
        )
    }) && cookies.iter().any(|c| c.name() == "LOGIN_INFO");

    if has_auth {
        let mut lines = vec![
            "# Netscape HTTP Cookie File".to_string(),
            "# Generated by Amoria".to_string(),
        ];
        for c in &cookies {
            let domain = c.domain().unwrap_or(".youtube.com");
            let inc_sub = if domain.starts_with('.') { "TRUE" } else { "FALSE" };
            let path = c.path().unwrap_or("/");
            let secure = if c.secure().unwrap_or(true) { "TRUE" } else { "FALSE" };
            let expiry = c
                .expires_datetime()
                .map(|dt| dt.unix_timestamp().max(0))
                .unwrap_or(0);
            lines.push(format!(
                "{domain}\t{inc_sub}\t{path}\t{secure}\t{expiry}\t{}\t{}",
                c.name(),
                c.value()
            ));
        }
        let content = lines.join("\n") + "\n";
        fs::write(builtin_cookies_file(), content)
            .map_err(|e| format!("Failed to save session: {e}"))?;
        let _ = win.close();
        return Ok(json!({
            "ok": true,
            "open": false,
            "signed_in": true,
            "just_signed_in": true,
        }));
    }

    Ok(json!({
        "ok": true,
        "open": true,
        "signed_in": false,
    }))
}

#[tauri::command]
async fn sign_out_youtube(app: AppHandle) -> Result<Value, String> {
    let _ = fs::remove_file(builtin_cookies_file());
    if let Some(win) = app.get_webview_window("yt-login") {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    } else if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.clear_all_browsing_data();
    }
    Ok(json!({ "ok": true, "signed_in": false }))
}

#[tauri::command]
fn window_minimize(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn window_close(window: tauri::Window) {
    let _ = window.close();
}

#[tauri::command]
fn window_start_drag(window: tauri::Window) {
    let _ = window.start_dragging();
}

fn main() {
    if focus_existing_instance_if_running() {
        return;
    }

    let _ = tauri::Builder::default()
        .setup(|app| {
            #[cfg(windows)]
            {
                use tauri::Manager as _;
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
                use windows_core::Interface as _;
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.with_webview(|wv| unsafe {
                        if let Ok(core) = wv.controller().CoreWebView2() {
                            if let Ok(settings) = core.Settings() {
                                if let Ok(s4) = settings.cast::<ICoreWebView2Settings4>() {
                                    let _ = s4.SetIsGeneralAutofillEnabled(false);
                                    let _ = s4.SetIsPasswordAutosaveEnabled(false);
                                }
                            }
                        }
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            search_youtube,
            browse_twitch,
            load_twitch_channel,
            check_twitch_live_status,
            get_twitch_emotes,
            get_recommendations,
            load_feed,
            load_channel,
            resolve_video,
            play_in_mpv,
            download_video,
            browse_download_dir,
            open_download_folder,
            toggle_channel,
            clear_history,
            save_settings,
            browse_cookies_file,
            open_youtube_login,
            check_youtube_login,
            sign_out_youtube,
            update_ytdlp,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_start_drag,
        ])
        .run(tauri::generate_context!());
}
