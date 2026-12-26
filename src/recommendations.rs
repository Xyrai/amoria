use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Write;
use std::process::{Command, Stdio};

const YT_NEXT_URL: &str = "https://www.youtube.com/youtubei/v1/next";

#[cfg(windows)]
fn no_window(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000)
}

#[cfg(not(windows))]
fn no_window(cmd: &mut Command) -> &mut Command {
    cmd
}

pub fn parse_duration_text(text: &str) -> f64 {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("live") {
        return 0.0;
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if !(2..=3).contains(&parts.len()) {
        return 0.0;
    }
    let mut total: u64 = 0;
    for p in parts {
        let Ok(n) = p.trim().parse::<u64>() else {
            return 0.0;
        };
        total = total * 60 + n;
    }
    total as f64
}

fn is_valid_yt_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn parse_lockup_view_model(vm: &Value) -> Option<Value> {
    let watch_ep = vm
        .pointer("/rendererContext/commandContext/onTap/innertubeCommand/watchEndpoint")
        .unwrap_or(&Value::Null);
    let video_id = watch_ep
        .get("videoId")
        .and_then(|x| x.as_str())
        .or_else(|| vm.get("contentId").and_then(|x| x.as_str()))
        .unwrap_or("");
    if !is_valid_yt_id(video_id) {
        return None;
    }

    let meta_vm = vm.pointer("/metadata/lockupMetadataViewModel")?;
    let title = meta_vm
        .pointer("/title/content")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())?;

    let rows = meta_vm
        .pointer("/metadata/contentMetadataViewModel/metadataRows")
        .and_then(|x| x.as_array());

    let channel = rows
        .and_then(|r| r.first())
        .and_then(|row| row.get("metadataParts"))
        .and_then(|p| p.as_array())
        .and_then(|parts| parts.first())
        .and_then(|p| p.pointer("/text/content"))
        .and_then(|x| x.as_str())
        .unwrap_or("YouTube")
        .to_string();

    let meta_parts: Vec<String> = rows
        .and_then(|r| r.get(1))
        .and_then(|row| row.get("metadataParts"))
        .and_then(|p| p.as_array())
        .map(|parts| {
            parts
                .iter()
                .filter_map(|p| {
                    p.pointer("/text/content")
                        .and_then(|x| x.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                })
                .collect()
        })
        .unwrap_or_default();
    let meta_text = meta_parts.join(" · ");

    let channel_path = meta_vm
        .pointer("/image/decoratedAvatarViewModel/rendererContext/commandContext/onTap/innertubeCommand/browseEndpoint/canonicalBaseUrl")
        .or_else(|| {
            meta_vm.pointer("/image/decoratedAvatarViewModel/rendererContext/commandContext/onTap/innertubeCommand/commandMetadata/webCommandMetadata/url")
        })
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let channel_url = if channel_path.starts_with("http") {
        channel_path.to_string()
    } else if !channel_path.is_empty() {
        format!("https://www.youtube.com{channel_path}")
    } else {
        String::new()
    };

    let thumb_vm = vm
        .pointer("/contentImage/thumbnailViewModel")
        .or_else(|| vm.pointer("/contentImage/collectionThumbnailViewModel/primaryThumbnail/thumbnailViewModel"));

    let thumb = thumb_vm
        .and_then(|t| t.pointer("/image/sources"))
        .and_then(|x| x.as_array())
        .and_then(|arr| arr.last())
        .and_then(|s| s.get("url"))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"));

    let mut duration_text = String::new();
    let mut is_live = false;
    if let Some(overlays) = thumb_vm
        .and_then(|t| t.get("overlays"))
        .and_then(|x| x.as_array())
    {
        for ov in overlays {
            if let Some(badges) = ov
                .pointer("/thumbnailBottomOverlayViewModel/badges")
                .and_then(|x| x.as_array())
            {
                for b in badges {
                    if let Some(bvm) = b.get("thumbnailBadgeViewModel") {
                        let style = bvm.get("badgeStyle").and_then(|x| x.as_str()).unwrap_or("");
                        let txt = bvm.get("text").and_then(|x| x.as_str()).unwrap_or("").trim();
                        if style.contains("LIVE") || txt.eq_ignore_ascii_case("live") {
                            is_live = true;
                        } else if !txt.is_empty() && txt.contains(':') {
                            duration_text = txt.to_string();
                        }
                    }
                }
            }
        }
    }

    let duration = parse_duration_text(&duration_text);

    Some(json!({
        "id": video_id,
        "url": format!("https://www.youtube.com/watch?v={video_id}"),
        "title": title,
        "channel": channel,
        "channel_url": channel_url,
        "duration": duration,
        "duration_text": duration_text,
        "view_count": 0,
        "meta_text": meta_text,
        "thumbnail": thumb,
        "is_live": is_live,
        "platform": "youtube",
        "content_kind": if is_live { "live" } else { "video" },
        "game": "",
    }))
}

fn parse_compact_video_renderer(cvr: &Value) -> Option<Value> {
    let video_id = cvr.get("videoId").and_then(|x| x.as_str())?;
    if !is_valid_yt_id(video_id) {
        return None;
    }
    let title = cvr
        .pointer("/title/simpleText")
        .or_else(|| cvr.pointer("/title/runs/0/text"))
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())?;
    let channel = cvr
        .pointer("/longBylineText/runs/0/text")
        .or_else(|| cvr.pointer("/shortBylineText/runs/0/text"))
        .and_then(|x| x.as_str())
        .unwrap_or("YouTube");
    let ch_path = cvr
        .pointer("/longBylineText/runs/0/navigationEndpoint/browseEndpoint/canonicalBaseUrl")
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let channel_url = if ch_path.starts_with("http") {
        ch_path.to_string()
    } else if !ch_path.is_empty() {
        format!("https://www.youtube.com{ch_path}")
    } else {
        String::new()
    };
    let duration_text = cvr
        .pointer("/lengthText/simpleText")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let is_live = duration_text.is_empty()
        && cvr
            .get("badges")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter().any(|b| {
                    b.pointer("/metadataBadgeRenderer/style")
                        .and_then(|s| s.as_str())
                        .map(|s| s.contains("LIVE"))
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false);
    let views_txt = cvr
        .pointer("/shortViewCountText/simpleText")
        .or_else(|| cvr.pointer("/shortViewCountText/runs/0/text"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let pub_txt = cvr
        .pointer("/publishedTimeText/simpleText")
        .and_then(|x| x.as_str())
        .unwrap_or("");
    let meta_text = [views_txt, pub_txt]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    let thumb = cvr
        .pointer("/thumbnail/thumbnails")
        .and_then(|x| x.as_array())
        .and_then(|a| a.last())
        .and_then(|t| t.get("url"))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"));

    Some(json!({
        "id": video_id,
        "url": format!("https://www.youtube.com/watch?v={video_id}"),
        "title": title,
        "channel": channel,
        "channel_url": channel_url,
        "duration": parse_duration_text(&duration_text),
        "duration_text": duration_text,
        "view_count": 0,
        "meta_text": meta_text,
        "thumbnail": thumb,
        "is_live": is_live,
        "platform": "youtube",
        "content_kind": if is_live { "live" } else { "video" },
        "game": "",
    }))
}

pub fn parse_youtube_next_response(resp: &Value, current_id: &str, limit: usize) -> Vec<Value> {
    let mut out = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    if !current_id.is_empty() {
        seen.insert(current_id.to_string());
    }

    let Some(results) = resp
        .pointer("/contents/twoColumnWatchNextResults/secondaryResults/secondaryResults/results")
        .and_then(|x| x.as_array())
    else {
        return out;
    };

    for entry in results {
        let parsed = if let Some(lvm) = entry.get("lockupViewModel") {
            parse_lockup_view_model(lvm)
        } else if let Some(cvr) = entry.get("compactVideoRenderer") {
            parse_compact_video_renderer(cvr)
        } else {
            None
        };
        if let Some(item) = parsed {
            let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("");
            if !id.is_empty() && seen.insert(id.to_string()) {
                out.push(item);
                if out.len() >= limit {
                    break;
                }
            }
        }
    }
    out
}

pub fn fetch_youtube_recommendations_sync(
    video_id: &str,
    limit: usize,
) -> Result<Value, String> {
    let clean_id = video_id.trim();
    if !is_valid_yt_id(clean_id) {
        return Err("Invalid YouTube video ID.".to_string());
    }
    let payload = json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20250101.00.00",
                "hl": "en",
                "gl": "US"
            }
        },
        "videoId": clean_id
    });
    let body = serde_json::to_vec(&payload)
        .map_err(|e| format!("Failed to encode YouTube request: {e}"))?;

    #[cfg(windows)]
    let curl_bin = "curl.exe";
    #[cfg(not(windows))]
    let curl_bin = "curl";

    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-sS",
        "-m",
        "12",
        "-X",
        "POST",
        YT_NEXT_URL,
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
        .map_err(|e| format!("Failed to reach YouTube: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&body);
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("YouTube request interrupted: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "Could not fetch YouTube recommendations.".to_string()
        } else {
            err
        });
    }

    let val: Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("Invalid YouTube recommendations response: {e}"))?;
    let items = parse_youtube_next_response(&val, clean_id, limit);

    Ok(json!({
        "ok": true,
        "platform": "youtube",
        "label": "UP NEXT",
        "items": items,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_duration_strings() {
        assert_eq!(parse_duration_text("13:42"), 822.0);
        assert_eq!(parse_duration_text("1:02:03"), 3723.0);
        assert_eq!(parse_duration_text("LIVE"), 0.0);
        assert_eq!(parse_duration_text(""), 0.0);
    }

    #[test]
    fn parses_lockup_view_model_recommendations() {
        let mock = json!({
            "contents": {
                "twoColumnWatchNextResults": {
                    "secondaryResults": {
                        "secondaryResults": {
                            "results": [
                                {
                                    "lockupViewModel": {
                                        "contentImage": {
                                            "thumbnailViewModel": {
                                                "image": {
                                                    "sources": [
                                                        { "url": "https://i.ytimg.com/vi/pCJ9JGG0GQI/hqdefault.jpg" }
                                                    ]
                                                },
                                                "overlays": [
                                                    {
                                                        "thumbnailBottomOverlayViewModel": {
                                                            "badges": [
                                                                {
                                                                    "thumbnailBadgeViewModel": {
                                                                        "text": "13:42",
                                                                        "badgeStyle": "THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT"
                                                                    }
                                                                }
                                                            ]
                                                        }
                                                    }
                                                ]
                                            }
                                        },
                                        "metadata": {
                                            "lockupMetadataViewModel": {
                                                "title": { "content": "The Evolution of Meme Songs" },
                                                "image": {
                                                    "decoratedAvatarViewModel": {
                                                        "rendererContext": {
                                                            "commandContext": {
                                                                "onTap": {
                                                                    "innertubeCommand": {
                                                                        "browseEndpoint": { "canonicalBaseUrl": "/@AuraMusicShow" }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    }
                                                },
                                                "metadata": {
                                                    "contentMetadataViewModel": {
                                                        "metadataRows": [
                                                            { "metadataParts": [{ "text": { "content": "AURA - Music" } }] },
                                                            { "metadataParts": [{ "text": { "content": "1.9M" } }, { "text": { "content": "4mo ago" } }] }
                                                        ]
                                                    }
                                                }
                                            }
                                        },
                                        "rendererContext": {
                                            "commandContext": {
                                                "onTap": {
                                                    "innertubeCommand": {
                                                        "watchEndpoint": { "videoId": "pCJ9JGG0GQI" }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            ]
                        }
                    }
                }
            }
        });

        let items = parse_youtube_next_response(&mock, "dQw4w9WgXcQ", 12);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], "pCJ9JGG0GQI");
        assert_eq!(items[0]["title"], "The Evolution of Meme Songs");
        assert_eq!(items[0]["channel"], "AURA - Music");
        assert_eq!(items[0]["channel_url"], "https://www.youtube.com/@AuraMusicShow");
        assert_eq!(items[0]["duration"], 822.0);
        assert_eq!(items[0]["meta_text"], "1.9M · 4mo ago");
    }

    #[test]
    fn parses_compact_video_renderer_fallback() {
        let mock = json!({
            "contents": {
                "twoColumnWatchNextResults": {
                    "secondaryResults": {
                        "secondaryResults": {
                            "results": [
                                {
                                    "compactVideoRenderer": {
                                        "videoId": "djV11Xbc914",
                                        "title": { "simpleText": "Take On Me [4K]" },
                                        "longBylineText": {
                                            "runs": [{
                                                "text": "a-ha",
                                                "navigationEndpoint": { "browseEndpoint": { "canonicalBaseUrl": "/@aha" } }
                                            }]
                                        },
                                        "lengthText": { "simpleText": "4:04" },
                                        "shortViewCountText": { "simpleText": "2B views" },
                                        "publishedTimeText": { "simpleText": "14 years ago" }
                                    }
                                }
                            ]
                        }
                    }
                }
            }
        });

        let items = parse_youtube_next_response(&mock, "dQw4w9WgXcQ", 12);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], "djV11Xbc914");
        assert_eq!(items[0]["duration"], 244.0);
        assert_eq!(items[0]["meta_text"], "2B views · 14 years ago");
    }
}
