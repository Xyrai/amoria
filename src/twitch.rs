use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

const TWITCH_GQL_URL: &str = "https://gql.twitch.tv/gql";
const TWITCH_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";

#[cfg(windows)]
fn no_window(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000)
}

#[cfg(not(windows))]
fn no_window(cmd: &mut Command) -> &mut Command {
    cmd
}

pub fn is_twitch_url(raw: &str) -> bool {
    let s = raw.trim().to_lowercase();
    if s.starts_with("tw:") {
        return true;
    }
    let stripped = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("http://"))
        .unwrap_or(&s);
    stripped.starts_with("twitch.tv/")
        || stripped.starts_with("www.twitch.tv/")
        || stripped.starts_with("m.twitch.tv/")
        || stripped.starts_with("clips.twitch.tv/")
        || stripped == "twitch.tv"
        || stripped == "www.twitch.tv"
}

pub fn normalize_twitch_input(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed
        .strip_prefix("tw:")
        .or_else(|| trimmed.strip_prefix("TW:"))
        .or_else(|| trimmed.strip_prefix("Tw:"))
    {
        let login = rest.trim().trim_start_matches('@').trim_matches('/');
        if !login.is_empty() {
            return Some(format!("https://www.twitch.tv/{login}"));
        }
        return None;
    }
    let low = trimmed.to_lowercase();
    if low.starts_with("https://") || low.starts_with("http://") {
        if is_twitch_url(trimmed) {
            return Some(trimmed.to_string());
        }
        return None;
    }
    if low.starts_with("twitch.tv/")
        || low.starts_with("www.twitch.tv/")
        || low.starts_with("m.twitch.tv/")
        || low.starts_with("clips.twitch.tv/")
    {
        return Some(format!("https://{trimmed}"));
    }
    None
}

fn is_reserved_twitch_segment(seg: &str) -> bool {
    matches!(
        seg,
        "videos"
            | "directory"
            | "downloads"
            | "jobs"
            | "p"
            | "settings"
            | "search"
            | "subscriptions"
            | "inventory"
            | "drops"
            | "wallet"
            | "clips"
            | "popout"
            | "moderator"
            | "u"
    )
}

pub fn is_valid_twitch_login(s: &str) -> bool {
    let len = s.len();
    if !(2..=25).contains(&len) {
        return false;
    }
    if is_reserved_twitch_segment(s) {
        return false;
    }
    s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub fn extract_twitch_login(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed
        .strip_prefix("tw:")
        .or_else(|| trimmed.strip_prefix("TW:"))
        .or_else(|| trimmed.strip_prefix("Tw:"))
    {
        let login = rest
            .trim()
            .trim_start_matches('@')
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("")
            .to_lowercase();
        return is_valid_twitch_login(&login).then_some(login);
    }
    let low = trimmed.to_lowercase();
    let stripped = low
        .strip_prefix("https://")
        .or_else(|| low.strip_prefix("http://"))
        .unwrap_or(&low);

    if stripped.starts_with("clips.twitch.tv/") {
        return None;
    }

    for prefix in ["www.twitch.tv/", "m.twitch.tv/", "twitch.tv/"] {
        if let Some(rest) = stripped.strip_prefix(prefix) {
            let seg = rest.split(['/', '?', '#']).next().unwrap_or("");
            if is_valid_twitch_login(seg) {
                return Some(seg.to_string());
            }
            return None;
        }
    }

    let bare = low.trim_start_matches('@');
    if is_valid_twitch_login(bare) {
        return Some(bare.to_string());
    }
    None
}

pub fn detect_twitch_content_kind(url: &str, extractor: &str) -> &'static str {
    let ext = extractor.to_lowercase();
    if ext.contains("clip") {
        return "clip";
    }
    if ext.contains("vod") || ext.contains("video") {
        return "vod";
    }
    if ext.contains("stream") {
        return "live";
    }
    let low = url.to_lowercase();
    if low.contains("clips.twitch.tv/") || low.contains("/clip/") {
        "clip"
    } else if low.contains("/videos/") {
        "vod"
    } else {
        "live"
    }
}

fn gql_post(query: &str, variables: Value) -> Result<Value, String> {
    let payload = json!({
        "query": query,
        "variables": variables,
    });
    let body = serde_json::to_vec(&payload).map_err(|e| format!("Failed to encode Twitch request: {e}"))?;

    #[cfg(windows)]
    let curl_bin = "curl.exe";
    #[cfg(not(windows))]
    let curl_bin = "curl";

    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-sS",
        "-m",
        "15",
        "-X",
        "POST",
        TWITCH_GQL_URL,
        "-H",
        &format!("Client-ID: {TWITCH_CLIENT_ID}"),
        "-H",
        "Content-Type: application/json",
        "-H",
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "--data-binary",
        "@-",
    ]);
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to reach Twitch: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&body);
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Twitch request interrupted: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "Could not reach Twitch API.".to_string()
        } else {
            err
        });
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid Twitch response: {e}"))
}

fn clean_thumb(url: &str) -> String {
    url.replace("{width}", "440")
        .replace("{height}", "248")
        .replace("%{width}", "440")
        .replace("%{height}", "248")
}

fn stream_node_to_item(node: &Value) -> Option<Value> {
    let broadcaster = node.get("broadcaster")?;
    let login = broadcaster.get("login").and_then(|x| x.as_str())?;
    if login.is_empty() {
        return None;
    }
    let display = broadcaster
        .get("displayName")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(login);
    let id = node
        .get("id")
        .and_then(|x| x.as_str())
        .unwrap_or(login)
        .to_string();
    let title = node
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(display);
    let viewers = node
        .get("viewersCount")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let game = node
        .get("game")
        .and_then(|g| g.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let thumb = node
        .get("previewImageURL")
        .and_then(|x| x.as_str())
        .map(clean_thumb)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            format!("https://static-cdn.jtvnw.net/previews-ttv/live_user_{login}-440x248.jpg")
        });
    let channel_url = format!("https://www.twitch.tv/{login}");

    Some(json!({
        "id": format!("tw-live-{id}"),
        "url": channel_url,
        "title": title,
        "channel": display,
        "channel_login": login,
        "channel_url": channel_url,
        "duration": 0.0,
        "view_count": viewers,
        "thumbnail": thumb,
        "is_live": true,
        "platform": "twitch",
        "content_kind": "live",
        "game": game,
    }))
}

fn user_stream_to_item(user: &Value) -> Option<Value> {
    let login = user.get("login").and_then(|x| x.as_str())?;
    let stream = user.get("stream")?;
    if stream.is_null() {
        return None;
    }
    let display = user
        .get("displayName")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(login);
    let id = stream
        .get("id")
        .and_then(|x| x.as_str())
        .unwrap_or(login);
    let title = stream
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(display);
    let viewers = stream
        .get("viewersCount")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let game = stream
        .get("game")
        .and_then(|g| g.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let thumb = stream
        .get("previewImageURL")
        .and_then(|x| x.as_str())
        .map(clean_thumb)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            format!("https://static-cdn.jtvnw.net/previews-ttv/live_user_{login}-440x248.jpg")
        });
    let channel_url = format!("https://www.twitch.tv/{login}");

    Some(json!({
        "id": format!("tw-live-{id}"),
        "url": channel_url,
        "title": title,
        "channel": display,
        "channel_login": login,
        "channel_url": channel_url,
        "duration": 0.0,
        "view_count": viewers,
        "thumbnail": thumb,
        "is_live": true,
        "platform": "twitch",
        "content_kind": "live",
        "game": game,
    }))
}

fn is_placeholder_vod_thumb(url: &str) -> bool {
    let low = url.trim().to_lowercase();
    low.is_empty() || low.contains("_404/") || low.contains("404_processing")
}

fn vod_node_to_item(
    node: &Value,
    login: &str,
    display: &str,
    live_preview: Option<&str>,
    avatar: Option<&str>,
) -> Option<Value> {
    let id = node.get("id").and_then(|x| x.as_str())?;
    if id.is_empty() {
        return None;
    }
    let title = node
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Past Broadcast");
    let duration = node
        .get("lengthSeconds")
        .and_then(|x| x.as_f64())
        .unwrap_or(0.0);
    let views = node
        .get("viewCount")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let game = node
        .get("game")
        .and_then(|g| g.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let box_art = node
        .get("game")
        .and_then(|g| g.get("boxArtURL"))
        .and_then(|x| x.as_str())
        .map(clean_thumb)
        .filter(|s| !s.is_empty())
        .unwrap_or_default();
    let avatar_url = avatar.unwrap_or("").trim().to_string();
    let fallback_thumb = if !box_art.is_empty() {
        box_art.clone()
    } else {
        avatar_url.clone()
    };

    let raw_thumb = node
        .get("previewThumbnailURL")
        .and_then(|x| x.as_str())
        .map(clean_thumb)
        .unwrap_or_default();
    let thumb = if !is_placeholder_vod_thumb(&raw_thumb) {
        raw_thumb
    } else if let Some(lp) = live_preview.filter(|s| !s.trim().is_empty()) {
        lp.to_string()
    } else if !fallback_thumb.is_empty() {
        fallback_thumb.clone()
    } else {
        String::new()
    };
    let channel_url = format!("https://www.twitch.tv/{login}");

    Some(json!({
        "id": format!("tw-vod-{id}"),
        "url": format!("https://www.twitch.tv/videos/{id}"),
        "title": title,
        "channel": display,
        "channel_login": login,
        "channel_url": channel_url,
        "duration": duration,
        "view_count": views,
        "thumbnail": thumb,
        "fallback_thumb": fallback_thumb,
        "is_live": false,
        "platform": "twitch",
        "content_kind": "vod",
        "game": game,
    }))
}

fn clip_node_to_item(node: &Value, login: &str, display: &str) -> Option<Value> {
    let slug = node.get("slug").and_then(|x| x.as_str())?;
    if slug.is_empty() {
        return None;
    }
    let url = node
        .get("url")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://www.twitch.tv/{login}/clip/{slug}"));
    let title = node
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Twitch Clip");
    let duration = node
        .get("durationSeconds")
        .and_then(|x| x.as_f64())
        .unwrap_or(0.0);
    let views = node
        .get("viewCount")
        .and_then(|x| x.as_u64())
        .unwrap_or(0);
    let game = node
        .get("game")
        .and_then(|g| g.get("name"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let thumb = node
        .get("thumbnailURL")
        .and_then(|x| x.as_str())
        .map(clean_thumb)
        .unwrap_or_default();
    let channel_url = format!("https://www.twitch.tv/{login}");

    Some(json!({
        "id": format!("tw-clip-{slug}"),
        "url": url,
        "title": title,
        "channel": display,
        "channel_login": login,
        "channel_url": channel_url,
        "duration": duration,
        "view_count": views,
        "thumbnail": thumb,
        "is_live": false,
        "platform": "twitch",
        "content_kind": "clip",
        "game": game,
    }))
}

fn parse_stream_edges(edges: Option<&Vec<Value>>) -> Vec<Value> {
    let mut items = Vec::new();
    if let Some(arr) = edges {
        for edge in arr {
            if let Some(node) = edge.get("node") {
                if let Some(item) = stream_node_to_item(node) {
                    items.push(item);
                }
            }
        }
    }
    items
}

pub fn browse_twitch_sync(
    query: Option<String>,
    category: Option<String>,
    limit: u32,
) -> Result<Value, String> {
    let count = limit.clamp(6, 30);
    let cat = category.unwrap_or_default().trim().to_string();
    let q = query.unwrap_or_default().trim().to_string();

    if !cat.is_empty() {
        let gql = "query($name: String!, $n: Int!) { game(name: $name) { name streams(first: $n) { edges { node { id title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { name } } } } } }";
        let resp = gql_post(gql, json!({ "name": cat, "n": count }))?;
        let game_obj = resp.get("data").and_then(|d| d.get("game"));
        let game_name = game_obj
            .and_then(|g| g.get("name"))
            .and_then(|x| x.as_str())
            .unwrap_or(&cat)
            .to_string();
        let edges = game_obj
            .and_then(|g| g.get("streams"))
            .and_then(|s| s.get("edges"))
            .and_then(|e| e.as_array());
        let items = parse_stream_edges(edges);
        return Ok(json!({
            "ok": true,
            "platform": "twitch",
            "label": game_name,
            "items": items,
        }));
    }

    if q.is_empty() {
        let gql = "query($n: Int!) { streams(first: $n) { edges { node { id title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { name } } } } games(first: 8) { edges { node { name viewersCount } } } }";
        let resp = gql_post(gql, json!({ "n": count }))?;
        let edges = resp
            .get("data")
            .and_then(|d| d.get("streams"))
            .and_then(|s| s.get("edges"))
            .and_then(|e| e.as_array());
        let items = parse_stream_edges(edges);
        let top_games: Vec<String> = resp
            .get("data")
            .and_then(|d| d.get("games"))
            .and_then(|g| g.get("edges"))
            .and_then(|e| e.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|edge| {
                        edge.get("node")
                            .and_then(|n| n.get("name"))
                            .and_then(|s| s.as_str())
                            .map(|s| s.to_string())
                    })
                    .collect()
            })
            .unwrap_or_default();
        return Ok(json!({
            "ok": true,
            "platform": "twitch",
            "label": "TOP LIVE",
            "top_games": top_games,
            "items": items,
        }));
    }

    // Search Twitch: live matching users + direct login VODs/Clips + matching category live streams
    let direct_login = q.trim_start_matches('@').to_lowercase();
    let has_direct_login = is_valid_twitch_login(&direct_login);

    let gql = if has_direct_login {
        "query($q: String!, $login: String!) { searchUsers(userQuery: $q, first: 16) { edges { node { login displayName profileImageURL(width: 150) stream { id title viewersCount previewImageURL(width: 440, height: 248) game { name } } } } } searchCategories(query: $q, first: 2) { edges { node { name } } } user(login: $login) { login displayName profileImageURL(width: 300) stream { id title viewersCount previewImageURL(width: 440, height: 248) game { name } } videos(first: 6, type: ARCHIVE) { edges { node { id title lengthSeconds viewCount previewThumbnailURL(width: 320, height: 180) game { name boxArtURL(width: 285, height: 380) } } } } clips(first: 6, criteria: { period: LAST_WEEK }) { edges { node { slug title durationSeconds viewCount thumbnailURL url game { name } } } } } }"
    } else {
        "query($q: String!) { searchUsers(userQuery: $q, first: 16) { edges { node { login displayName profileImageURL(width: 150) stream { id title viewersCount previewImageURL(width: 440, height: 248) game { name } } } } } searchCategories(query: $q, first: 2) { edges { node { name } } } }"
    };

    let vars = if has_direct_login {
        json!({ "q": q, "login": direct_login })
    } else {
        json!({ "q": q })
    };
    let resp = gql_post(gql, vars)?;
    let data = resp.get("data").unwrap_or(&Value::Null);

    let mut seen_urls: HashSet<String> = HashSet::new();
    let mut live_items: Vec<Value> = Vec::new();
    let mut vod_and_clip_items: Vec<Value> = Vec::new();
    let mut offline_channels: Vec<Value> = Vec::new();

    // 1. Direct exact channel match (live stream + recent VODs + recent Clips)
    if let Some(u) = data.get("user").filter(|x| !x.is_null()) {
        if let Some(login) = u.get("login").and_then(|x| x.as_str()) {
            let display = u
                .get("displayName")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(login);
            let avatar = u.get("profileImageURL").and_then(|x| x.as_str());
            let mut live_preview: Option<String> = None;
            if let Some(item) = user_stream_to_item(u) {
                live_preview = item.get("thumbnail").and_then(|x| x.as_str()).map(|s| s.to_string());
                if let Some(url) = item.get("url").and_then(|x| x.as_str()) {
                    if seen_urls.insert(url.to_string()) {
                        live_items.push(item);
                    }
                }
            }
            if let Some(edges) = u
                .get("videos")
                .and_then(|v| v.get("edges"))
                .and_then(|e| e.as_array())
            {
                for edge in edges {
                    if let Some(node) = edge.get("node") {
                        if let Some(item) = vod_node_to_item(node, login, display, live_preview.as_deref(), avatar) {
                            if let Some(url) = item.get("url").and_then(|x| x.as_str()) {
                                if seen_urls.insert(url.to_string()) {
                                    vod_and_clip_items.push(item);
                                }
                            }
                        }
                    }
                }
            }
            if let Some(edges) = u
                .get("clips")
                .and_then(|c| c.get("edges"))
                .and_then(|e| e.as_array())
            {
                for edge in edges {
                    if let Some(node) = edge.get("node") {
                        if let Some(item) = clip_node_to_item(node, login, display) {
                            if let Some(url) = item.get("url").and_then(|x| x.as_str()) {
                                if seen_urls.insert(url.to_string()) {
                                    vod_and_clip_items.push(item);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Matching users from searchUsers
    if let Some(edges) = data
        .get("searchUsers")
        .and_then(|s| s.get("edges"))
        .and_then(|e| e.as_array())
    {
        for edge in edges {
            let Some(node) = edge.get("node") else {
                continue;
            };
            if let Some(item) = user_stream_to_item(node) {
                if let Some(url) = item.get("url").and_then(|x| x.as_str()) {
                    if seen_urls.insert(url.to_string()) {
                        live_items.push(item);
                    }
                }
            } else if let Some(login) = node.get("login").and_then(|x| x.as_str()) {
                let channel_url = format!("https://www.twitch.tv/{login}");
                if !seen_urls.contains(&channel_url) && offline_channels.len() < 4 {
                    let display = node
                        .get("displayName")
                        .and_then(|x| x.as_str())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(login);
                    let avatar = node
                        .get("profileImageURL")
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    offline_channels.push(json!({
                        "id": format!("tw-chan-{login}"),
                        "url": channel_url,
                        "title": format!("{display} (Offline - Browse VODs & Clips)"),
                        "channel": display,
                        "channel_login": login,
                        "channel_url": channel_url,
                        "duration": 0.0,
                        "view_count": 0,
                        "thumbnail": avatar,
                        "is_live": false,
                        "platform": "twitch",
                        "content_kind": "channel",
                        "game": "Channel",
                    }));
                }
            }
        }
    }

    // 3. Matching category live streams (e.g. searching "valorant" or "league")
    let top_cat = data
        .get("searchCategories")
        .and_then(|c| c.get("edges"))
        .and_then(|e| e.as_array())
        .and_then(|arr| arr.first())
        .and_then(|edge| edge.get("node"))
        .and_then(|n| n.get("name"))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string());

    if let Some(cat_name) = top_cat {
        let q_low = q.to_lowercase();
        let cat_low = cat_name.to_lowercase();
        if cat_low.contains(&q_low) || q_low.contains(&cat_low) || live_items.len() < 6 {
            let cat_gql = "query($name: String!) { game(name: $name) { streams(first: 12) { edges { node { id title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { name } } } } } }";
            if let Ok(cat_resp) = gql_post(cat_gql, json!({ "name": cat_name })) {
                let edges = cat_resp
                    .get("data")
                    .and_then(|d| d.get("game"))
                    .and_then(|g| g.get("streams"))
                    .and_then(|s| s.get("edges"))
                    .and_then(|e| e.as_array());
                for item in parse_stream_edges(edges) {
                    if let Some(url) = item.get("url").and_then(|x| x.as_str()) {
                        if seen_urls.insert(url.to_string()) {
                            live_items.push(item);
                        }
                    }
                }
            }
        }
    }

    live_items.sort_by(|a, b| {
        let va = a.get("view_count").and_then(|x| x.as_u64()).unwrap_or(0);
        let vb = b.get("view_count").and_then(|x| x.as_u64()).unwrap_or(0);
        vb.cmp(&va)
    });

    let mut combined: Vec<Value> = Vec::new();
    combined.extend(live_items);
    combined.extend(vod_and_clip_items);
    if combined.len() < 8 {
        combined.extend(offline_channels);
    }
    combined.truncate(count as usize);

    Ok(json!({
        "ok": true,
        "platform": "twitch",
        "label": q,
        "items": combined,
    }))
}

pub fn load_twitch_channel_sync(
    channel_input: String,
    tab: Option<String>,
) -> Result<Value, String> {
    let login = extract_twitch_login(&channel_input)
        .ok_or_else(|| format!("Invalid Twitch channel: {channel_input}"))?;
    let section = match tab.as_deref() {
        Some("clips") => "clips",
        Some("top_clips") => "top_clips",
        _ => "vods",
    };

    let gql = "query($login: String!, $clipPeriod: ClipsPeriod!) { user(login: $login) { login displayName profileImageURL(width: 300) stream { id title viewersCount previewImageURL(width: 440, height: 248) game { name } } videos(first: 24, type: ARCHIVE) { edges { node { id title lengthSeconds viewCount previewThumbnailURL(width: 320, height: 180) game { name boxArtURL(width: 285, height: 380) } } } } clips(first: 24, criteria: { period: $clipPeriod }) { edges { node { slug title durationSeconds viewCount thumbnailURL url game { name } } } } } }";
    let clip_period = if section == "top_clips" {
        "ALL_TIME"
    } else {
        "LAST_WEEK"
    };
    let resp = gql_post(gql, json!({ "login": login, "clipPeriod": clip_period }))?;
    let user = resp
        .get("data")
        .and_then(|d| d.get("user"))
        .filter(|u| !u.is_null())
        .ok_or_else(|| format!("Twitch channel \"{login}\" not found."))?;

    let display = user
        .get("displayName")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&login)
        .to_string();
    let canonical_url = format!("https://www.twitch.tv/{login}");

    let mut items: Vec<Value> = Vec::new();
    let is_live = user.get("stream").map(|s| !s.is_null()).unwrap_or(false);

    let avatar = user.get("profileImageURL").and_then(|x| x.as_str());
    let mut live_preview: Option<String> = None;

    if section == "vods" {
        if let Some(live_item) = user_stream_to_item(user) {
            live_preview = live_item.get("thumbnail").and_then(|x| x.as_str()).map(|s| s.to_string());
            items.push(live_item);
        }
        if let Some(edges) = user
            .get("videos")
            .and_then(|v| v.get("edges"))
            .and_then(|e| e.as_array())
        {
            for edge in edges {
                if let Some(node) = edge.get("node") {
                    if let Some(item) = vod_node_to_item(node, &login, &display, live_preview.as_deref(), avatar) {
                        items.push(item);
                    }
                }
            }
        }
    } else if let Some(edges) = user
        .get("clips")
        .and_then(|c| c.get("edges"))
        .and_then(|e| e.as_array())
    {
        for edge in edges {
            if let Some(node) = edge.get("node") {
                if let Some(item) = clip_node_to_item(node, &login, &display) {
                    items.push(item);
                }
            }
        }
    }

    Ok(json!({
        "ok": true,
        "platform": "twitch",
        "channel": display,
        "channel_login": login,
        "channel_url": canonical_url,
        "is_live": is_live,
        "tab": section,
        "items": items,
    }))
}

pub fn fetch_twitch_recommendations_sync(
    channel_login: Option<String>,
    content_kind: Option<String>,
    current_url: Option<String>,
    limit: usize,
) -> Result<Value, String> {
    let kind = content_kind
        .as_deref()
        .unwrap_or("live")
        .trim()
        .to_lowercase();
    let cur_url = current_url.unwrap_or_default().trim().to_lowercase();
    let login_opt = channel_login
        .as_deref()
        .and_then(extract_twitch_login)
        .or_else(|| extract_twitch_login(&cur_url));

    let mut seen: HashSet<String> = HashSet::new();
    if !cur_url.is_empty() {
        seen.insert(cur_url.clone());
    }

    let mut same_channel_live: Vec<Value> = Vec::new();
    let mut same_channel_vods: Vec<Value> = Vec::new();
    let mut same_channel_clips: Vec<Value> = Vec::new();
    let mut detected_game = String::new();
    let mut display_name = String::new();

    if let Some(ref login) = login_opt {
        let gql = "query($login: String!) { user(login: $login) { login displayName profileImageURL(width: 300) stream { id title viewersCount previewImageURL(width: 440, height: 248) game { name } } videos(first: 10, type: ARCHIVE) { edges { node { id title lengthSeconds viewCount previewThumbnailURL(width: 320, height: 180) game { name boxArtURL(width: 285, height: 380) } } } } clips(first: 14, criteria: { period: LAST_WEEK }) { edges { node { slug title durationSeconds viewCount thumbnailURL url game { name } } } } } }";
        if let Ok(resp) = gql_post(gql, json!({ "login": login })) {
            if let Some(u) = resp.pointer("/data/user").filter(|x| !x.is_null()) {
                display_name = u
                    .get("displayName")
                    .and_then(|x| x.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(login)
                    .to_string();
                let avatar = u.get("profileImageURL").and_then(|x| x.as_str());
                let mut live_preview: Option<String> = None;

                if let Some(live_item) = user_stream_to_item(u) {
                    live_preview = live_item.get("thumbnail").and_then(|x| x.as_str()).map(|s| s.to_string());
                    if let Some(g) = live_item.get("game").and_then(|x| x.as_str()) {
                        if !g.is_empty() {
                            detected_game = g.to_string();
                        }
                    }
                    let u_low = live_item
                        .get("url")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if kind != "live" && seen.insert(u_low) {
                        same_channel_live.push(live_item);
                    }
                }

                if let Some(edges) = u.pointer("/videos/edges").and_then(|x| x.as_array()) {
                    for edge in edges {
                        if let Some(node) = edge.get("node") {
                            if let Some(item) = vod_node_to_item(node, login, &display_name, live_preview.as_deref(), avatar) {
                                if detected_game.is_empty() {
                                    if let Some(g) = item.get("game").and_then(|x| x.as_str()) {
                                        if !g.is_empty() {
                                            detected_game = g.to_string();
                                        }
                                    }
                                }
                                let u_low = item
                                    .get("url")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("")
                                    .to_lowercase();
                                if seen.insert(u_low) {
                                    same_channel_vods.push(item);
                                }
                            }
                        }
                    }
                }

                if let Some(edges) = u.pointer("/clips/edges").and_then(|x| x.as_array()) {
                    for edge in edges {
                        if let Some(node) = edge.get("node") {
                            if let Some(item) = clip_node_to_item(node, login, &display_name) {
                                if detected_game.is_empty() {
                                    if let Some(g) = item.get("game").and_then(|x| x.as_str()) {
                                        if !g.is_empty() {
                                            detected_game = g.to_string();
                                        }
                                    }
                                }
                                let u_low = item
                                    .get("url")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("")
                                    .to_lowercase();
                                if seen.insert(u_low) {
                                    same_channel_clips.push(item);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Fetch live streams in the same game/category (or top live streams if no game)
    let mut similar_live: Vec<Value> = Vec::new();
    let live_resp = if !detected_game.is_empty() {
        let gql = "query($name: String!) { game(name: $name) { streams(first: 16) { edges { node { id title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { name } } } } } }";
        gql_post(gql, json!({ "name": detected_game }))
    } else {
        let gql = "query { streams(first: 16) { edges { node { id title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { name } } } } }";
        gql_post(gql, json!({}))
    };

    if let Ok(resp) = live_resp {
        let edges = resp
            .pointer("/data/game/streams/edges")
            .or_else(|| resp.pointer("/data/streams/edges"))
            .and_then(|x| x.as_array());
        for item in parse_stream_edges(edges) {
            let item_login = item
                .get("channel_login")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if login_opt.as_deref() == Some(item_login) {
                continue;
            }
            let u_low = item
                .get("url")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_lowercase();
            if seen.insert(u_low) {
                similar_live.push(item);
            }
        }
    }

    let mut ordered: Vec<Value> = Vec::new();
    let label = match kind.as_str() {
        "clip" => {
            ordered.extend(same_channel_clips);
            ordered.extend(same_channel_live);
            ordered.extend(same_channel_vods.into_iter().take(4));
            ordered.extend(similar_live);
            if !display_name.is_empty() {
                format!("MORE FROM {}", display_name.to_uppercase())
            } else {
                "MORE CLIPS".to_string()
            }
        }
        "vod" => {
            ordered.extend(same_channel_live);
            ordered.extend(same_channel_vods);
            ordered.extend(same_channel_clips.into_iter().take(4));
            ordered.extend(similar_live);
            if !display_name.is_empty() {
                format!("MORE FROM {}", display_name.to_uppercase())
            } else {
                "MORE VODS".to_string()
            }
        }
        _ => {
            ordered.extend(similar_live);
            ordered.extend(same_channel_clips.into_iter().take(4));
            ordered.extend(same_channel_vods.into_iter().take(4));
            if !detected_game.is_empty() {
                format!("LIVE IN {}", detected_game.to_uppercase())
            } else {
                "RECOMMENDED LIVE".to_string()
            }
        }
    };

    ordered.truncate(limit);

    Ok(json!({
        "ok": true,
        "platform": "twitch",
        "label": label,
        "game": detected_game,
        "items": ordered,
    }))
}

fn curl_get_json(url: &str) -> Result<Value, String> {
    #[cfg(windows)]
    let curl_bin = "curl.exe";
    #[cfg(not(windows))]
    let curl_bin = "curl";

    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-sS",
        "-L",
        "-m",
        "8",
        "-H",
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "-H",
        "Accept: application/json",
        url,
    ]);
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    no_window(&mut cmd);

    let out = cmd
        .output()
        .map_err(|e| format!("Failed to reach {url}: {e}"))?;
    if !out.status.success() {
        return Err(format!("Request failed for {url}"));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid JSON from {url}: {e}"))
}

fn parse_live_status_batch(data: &Value) -> (Map<String, Value>, usize) {
    let mut statuses = Map::new();
    let mut live_count = 0usize;

    let Some(obj) = data.as_object() else {
        return (statuses, 0);
    };

    for (_alias, user) in obj {
        if user.is_null() {
            continue;
        }
        let Some(login) = user.get("login").and_then(|x| x.as_str()) else {
            continue;
        };
        if login.is_empty() {
            continue;
        }
        let login_key = login.to_lowercase();
        let display = user
            .get("displayName")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(login);
        let avatar = user
            .get("profileImageURL")
            .and_then(|x| x.as_str())
            .unwrap_or("");
        let stream = user.get("stream").filter(|s| !s.is_null());

        if let Some(st) = stream {
            live_count += 1;
            let title = st
                .get("title")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            let viewers = st
                .get("viewersCount")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            let game = st
                .get("game")
                .and_then(|g| g.get("name"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            let thumb = st
                .get("previewImageURL")
                .and_then(|x| x.as_str())
                .map(clean_thumb)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    format!("https://static-cdn.jtvnw.net/previews-ttv/live_user_{login_key}-320x180.jpg")
                });
            statuses.insert(
                login_key,
                json!({
                    "login": login,
                    "display_name": display,
                    "avatar": avatar,
                    "is_live": true,
                    "title": title,
                    "game": game,
                    "viewers": viewers,
                    "thumbnail": thumb,
                }),
            );
        } else {
            statuses.insert(
                login_key,
                json!({
                    "login": login,
                    "display_name": display,
                    "avatar": avatar,
                    "is_live": false,
                    "title": "",
                    "game": "",
                    "viewers": 0,
                    "thumbnail": "",
                }),
            );
        }
    }

    (statuses, live_count)
}

pub fn check_twitch_live_status_sync(inputs: Vec<String>) -> Result<Value, String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut clean_logins: Vec<String> = Vec::new();
    for raw in inputs {
        if let Some(login) = extract_twitch_login(&raw) {
            if is_valid_twitch_login(&login) && seen.insert(login.clone()) {
                clean_logins.push(login);
                if clean_logins.len() >= 40 {
                    break;
                }
            }
        }
    }

    if clean_logins.is_empty() {
        return Ok(json!({
            "ok": true,
            "live_count": 0,
            "statuses": {},
        }));
    }

    let mut fields = String::from("query { ");
    for (idx, login) in clean_logins.iter().enumerate() {
        fields.push_str(&format!(
            "u{idx}: user(login: \"{login}\") {{ login displayName profileImageURL(width: 70) stream {{ id title viewersCount previewImageURL(width: 320, height: 180) game {{ name }} }} }} "
        ));
    }
    fields.push('}');

    let resp = gql_post(&fields, json!({}))?;
    let data = resp.get("data").unwrap_or(&Value::Null);
    let (statuses, live_count) = parse_live_status_batch(data);

    Ok(json!({
        "ok": true,
        "live_count": live_count,
        "statuses": statuses,
    }))
}

fn parse_bttv_emote_array(arr: &[Value], out: &mut HashMap<String, String>) {
    for item in arr {
        let Some(code) = item.get("code").and_then(|x| x.as_str()) else {
            continue;
        };
        let Some(id) = item.get("id").and_then(|x| x.as_str()) else {
            continue;
        };
        if !code.is_empty() && !id.is_empty() {
            out.insert(
                code.to_string(),
                format!("https://cdn.betterttv.net/emote/{id}/1x"),
            );
        }
    }
}

fn parse_7tv_emote_array(arr: &[Value], out: &mut HashMap<String, String>) {
    for item in arr {
        let Some(name) = item.get("name").and_then(|x| x.as_str()) else {
            continue;
        };
        let Some(id) = item.get("id").and_then(|x| x.as_str()) else {
            continue;
        };
        if name.is_empty() || id.is_empty() {
            continue;
        }
        let host_url = item
            .pointer("/data/host/url")
            .and_then(|x| x.as_str())
            .map(|u| {
                if u.starts_with("//") {
                    format!("https:{u}")
                } else {
                    u.to_string()
                }
            })
            .filter(|s| s.starts_with("https://"));

        let url = match host_url {
            Some(base) => format!("{base}/1x.webp"),
            None => format!("https://cdn.7tv.app/emote/{id}/1x.webp"),
        };
        out.insert(name.to_string(), url);
    }
}

fn global_emotes_cache() -> &'static Mutex<Option<HashMap<String, String>>> {
    static CACHE: OnceLock<Mutex<Option<HashMap<String, String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn channel_emotes_cache() -> &'static Mutex<HashMap<String, Value>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn load_global_third_party_emotes() -> HashMap<String, String> {
    if let Ok(guard) = global_emotes_cache().lock() {
        if let Some(ref map) = *guard {
            return map.clone();
        }
    }

    let mut map: HashMap<String, String> = HashMap::new();

    if let Ok(bttv) = curl_get_json("https://api.betterttv.net/3/cached/emotes/global") {
        if let Some(arr) = bttv.as_array() {
            parse_bttv_emote_array(arr, &mut map);
        }
    }

    if let Ok(stv) = curl_get_json("https://7tv.io/v3/emote-sets/global") {
        if let Some(arr) = stv.get("emotes").and_then(|x| x.as_array()) {
            parse_7tv_emote_array(arr, &mut map);
        }
    }

    if !map.is_empty() {
        if let Ok(mut guard) = global_emotes_cache().lock() {
            *guard = Some(map.clone());
        }
    }
    map
}

pub fn fetch_twitch_emotes_sync(channel_input: String) -> Result<Value, String> {
    let login = extract_twitch_login(&channel_input)
        .ok_or_else(|| format!("Invalid Twitch channel: {channel_input}"))?;

    if let Ok(guard) = channel_emotes_cache().lock() {
        if let Some(cached) = guard.get(&login) {
            return Ok(cached.clone());
        }
    }

    let mut map = load_global_third_party_emotes();

    // Resolve Twitch numeric user ID to fetch channel-specific BTTV + 7TV emotes
    let gql = "query($login: String!) { user(login: $login) { id } }";
    let twitch_uid = gql_post(gql, json!({ "login": login }))
        .ok()
        .and_then(|resp| {
            resp.pointer("/data/user/id")
                .and_then(|x| x.as_str())
                .map(|s| s.to_string())
        });

    if let Some(uid) = twitch_uid.filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())) {
        let bttv_url = format!("https://api.betterttv.net/3/cached/users/twitch/{uid}");
        if let Ok(bttv) = curl_get_json(&bttv_url) {
            if let Some(arr) = bttv.get("channelEmotes").and_then(|x| x.as_array()) {
                parse_bttv_emote_array(arr, &mut map);
            }
            if let Some(arr) = bttv.get("sharedEmotes").and_then(|x| x.as_array()) {
                parse_bttv_emote_array(arr, &mut map);
            }
        }

        let stv_url = format!("https://7tv.io/v3/users/twitch/{uid}");
        if let Ok(stv) = curl_get_json(&stv_url) {
            if let Some(arr) = stv.pointer("/emote_set/emotes").and_then(|x| x.as_array()) {
                parse_7tv_emote_array(arr, &mut map);
            }
        }
    }

    let count = map.len();
    let result = json!({
        "ok": true,
        "channel": login,
        "count": count,
        "emotes": map,
    });

    if count > 0 {
        if let Ok(mut guard) = channel_emotes_cache().lock() {
            if guard.len() > 24 {
                guard.clear();
            }
            guard.insert(login, result.clone());
        }
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_twitch_urls_and_shorthand() {
        assert!(is_twitch_url("https://www.twitch.tv/caedrel"));
        assert!(is_twitch_url("https://www.twitch.tv/videos/2969060368"));
        assert!(is_twitch_url("https://clips.twitch.tv/ExpensiveSpunkyLatte"));
        assert!(is_twitch_url("https://www.twitch.tv/caedrel/clip/ExpensiveSpunkyLatte"));
        assert!(is_twitch_url("twitch.tv/shroud"));
        assert!(is_twitch_url("tw:shroud"));
        assert!(!is_twitch_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    }

    #[test]
    fn normalizes_twitch_inputs() {
        assert_eq!(
            normalize_twitch_input("tw:Caedrel"),
            Some("https://www.twitch.tv/Caedrel".to_string())
        );
        assert_eq!(
            normalize_twitch_input("twitch.tv/shroud"),
            Some("https://twitch.tv/shroud".to_string())
        );
        assert_eq!(
            normalize_twitch_input("clips.twitch.tv/TestSlug"),
            Some("https://clips.twitch.tv/TestSlug".to_string())
        );
        assert_eq!(normalize_twitch_input("https://youtube.com/watch?v=1"), None);
    }

    #[test]
    fn extracts_twitch_login_safely() {
        assert_eq!(
            extract_twitch_login("https://www.twitch.tv/RTAinJapan"),
            Some("rtainjapan".to_string())
        );
        assert_eq!(
            extract_twitch_login("https://www.twitch.tv/RTAinJapan/clip/Slug123"),
            Some("rtainjapan".to_string())
        );
        assert_eq!(
            extract_twitch_login("tw:caedrel"),
            Some("caedrel".to_string())
        );
        assert_eq!(
            extract_twitch_login("https://www.twitch.tv/videos/12345"),
            None
        );
        assert_eq!(
            extract_twitch_login("https://clips.twitch.tv/Slug123"),
            None
        );
    }

    #[test]
    fn detects_twitch_content_kinds() {
        assert_eq!(
            detect_twitch_content_kind("https://www.twitch.tv/caedrel", "twitch:stream"),
            "live"
        );
        assert_eq!(
            detect_twitch_content_kind("https://www.twitch.tv/videos/2969060368", "twitch:vod"),
            "vod"
        );
        assert_eq!(
            detect_twitch_content_kind("https://clips.twitch.tv/Slug123", "twitch:clips"),
            "clip"
        );
    }

    #[test]
    fn parses_gql_stream_vod_and_clip_nodes() {
        let stream_node = json!({
            "id": "316897185521",
            "title": "Winter 2026",
            "viewersCount": 27047,
            "previewImageURL": "https://static-cdn.jtvnw.net/previews-ttv/live_user_rtainjapan-{width}x{height}.jpg",
            "broadcaster": { "login": "rtainjapan", "displayName": "RTAinJapan" },
            "game": { "name": "FINAL FANTASY XVI" }
        });
        let s = stream_node_to_item(&stream_node).expect("stream");
        assert_eq!(s["platform"], "twitch");
        assert_eq!(s["content_kind"], "live");
        assert_eq!(s["is_live"], true);
        assert_eq!(s["view_count"], 27047);
        assert_eq!(
            s["thumbnail"],
            "https://static-cdn.jtvnw.net/previews-ttv/live_user_rtainjapan-440x248.jpg"
        );

        let vod_node = json!({
            "id": "2969060368",
            "title": "Full Broadcast",
            "lengthSeconds": 3600,
            "viewCount": 1200,
            "previewThumbnailURL": "https://example.com/{width}x{height}.jpg",
            "game": { "name": "Just Chatting", "boxArtURL": "https://example.com/box.jpg" }
        });
        let v = vod_node_to_item(&vod_node, "rtainjapan", "RTAinJapan", None, None).expect("vod");
        assert_eq!(v["url"], "https://www.twitch.tv/videos/2969060368");
        assert_eq!(v["content_kind"], "vod");
        assert_eq!(v["is_live"], false);

        let processing_vod = json!({
            "id": "2969060369",
            "title": "Recording Stream",
            "lengthSeconds": 1721,
            "viewCount": 42,
            "previewThumbnailURL": "https://vod-secure.twitch.tv/_404/404_processing_320x180.png",
            "game": { "name": "League of Legends", "boxArtURL": "https://example.com/lol.jpg" }
        });
        let pv = vod_node_to_item(
            &processing_vod,
            "humzh",
            "humzh",
            Some("https://static-cdn.jtvnw.net/previews-ttv/live_user_humzh-440x248.jpg"),
            Some("https://example.com/avatar.png"),
        )
        .expect("processing vod");
        assert_eq!(
            pv["thumbnail"],
            "https://static-cdn.jtvnw.net/previews-ttv/live_user_humzh-440x248.jpg"
        );
        assert_eq!(pv["fallback_thumb"], "https://example.com/lol.jpg");

        let clip_node = json!({
            "slug": "TestClipSlug",
            "title": "Insane Play",
            "durationSeconds": 24,
            "viewCount": 5500,
            "thumbnailURL": "https://example.com/clip.jpg",
            "url": "https://www.twitch.tv/rtainjapan/clip/TestClipSlug",
            "game": { "name": "VALORANT" }
        });
        let c = clip_node_to_item(&clip_node, "rtainjapan", "RTAinJapan").expect("clip");
        assert_eq!(c["content_kind"], "clip");
        assert_eq!(c["duration"], 24.0);
    }

    #[test]
    fn parses_live_status_batch_and_third_party_emotes() {
        let batch_data = json!({
            "u0": {
                "login": "caedrel",
                "displayName": "Caedrel",
                "profileImageURL": "https://example.com/caedrel.png",
                "stream": {
                    "id": "999",
                    "title": "LCK Finals Co-Stream",
                    "viewersCount": 84200,
                    "previewImageURL": "https://static-cdn.jtvnw.net/previews-ttv/live_user_caedrel-{width}x{height}.jpg",
                    "game": { "name": "League of Legends" }
                }
            },
            "u1": {
                "login": "shroud",
                "displayName": "shroud",
                "profileImageURL": "https://example.com/shroud.png",
                "stream": null
            }
        });
        let (statuses, live_count) = parse_live_status_batch(&batch_data);
        assert_eq!(live_count, 1);
        assert_eq!(statuses["caedrel"]["is_live"], true);
        assert_eq!(statuses["caedrel"]["viewers"], 84200);
        assert_eq!(statuses["caedrel"]["game"], "League of Legends");
        assert_eq!(statuses["shroud"]["is_live"], false);

        let mut emotes = HashMap::new();
        let bttv_arr = vec![json!({ "id": "5e9c6c187e090362f8b0b9e8", "code": "KEKW" })];
        parse_bttv_emote_array(&bttv_arr, &mut emotes);
        assert_eq!(
            emotes.get("KEKW").map(String::as_str),
            Some("https://cdn.betterttv.net/emote/5e9c6c187e090362f8b0b9e8/1x")
        );

        let stv_arr = vec![json!({
            "id": "01F6ME9B2G0005561573060711",
            "name": "Catge",
            "data": { "host": { "url": "//cdn.7tv.app/emote/01F6ME9B2G0005561573060711" } }
        })];
        parse_7tv_emote_array(&stv_arr, &mut emotes);
        assert_eq!(
            emotes.get("Catge").map(String::as_str),
            Some("https://cdn.7tv.app/emote/01F6ME9B2G0005561573060711/1x.webp")
        );
    }
}
