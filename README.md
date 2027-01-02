<div align="center">

# Amoria

**Ad-free 4K desktop player for YouTube and Twitch, built for maximum bitrate playback without browser bloat.**

[![Latest Release](https://img.shields.io/github/v/release/Xyrai/amoria?style=for-the-badge&color=f0890d&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Xyrai/amoria/total?style=for-the-badge&color=3175a3&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)
[![Platforms](https://img.shields.io/badge/Platform-Windows_%7C_macOS-464e5e?style=for-the-badge&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)

[Download Latest Release](https://github.com/Xyrai/amoria/releases/latest) · [Why Amoria](#why-amoria) · [Quality Comparisons](#same-resolution-bitrate-comparisons) · [Features](#features) · [Quick Start](#quick-start)

</div>

<br />

<div align="center">
  <img src="assets/preview.png" alt="Amoria Desktop App Preview" width="880" />
</div>

---

## Why Amoria?

| | Web Browser (YouTube & Twitch) | Amoria Desktop |
| :--- | :--- | :--- |
| **1080p Bitrate** | ~1.2 to 2 Mbps by default (`Enhanced Bitrate` locked behind Premium) | Automatically pulls ~4.5 to 8 Mbps Enhanced / HLS streams for free |
| **4K Stream Choice** | Defaults to Auto 1080p or lower-bitrate DASH encodes (`~10 Mbps` AV1) | Locks onto the highest-bitrate unthrottled 4K HLS stream (`19 to 50+ Mbps`) |
| **Video Renderer** | Browser `<video>` player with basic scaling and dark-scene banding | Built-in HLS player plus GPU-accelerated `mpv` with `high-quality` scaling, debanding, and **Anime Mode** (`Anime4K` shaders) |
| **Audio Track** | Forces AI auto-dubbed audio on many international uploads | Automatically prioritizes the creator's original audio track |
| **Twitch & Live Chat** | Heavy browser tabs, pre-roll ads, and memory spikes on long streams | Ad-free Twitch streams, VODs, clips, and a collapsible read-only live chat sidebar in one window |
| **4K & Long VODs** | Single-stream throttling and browser buffering stalls | Chunked HLS playback starting in ~2 seconds with fast scrubbing |
| **Ads & Footprint** | Pre-roll/mid-roll ads and 1 to 2 GB of browser RAM | Zero ads in a lightweight native desktop window |

---

## Same-Resolution Bitrate Comparisons

Every comparison below is captured from the **exact same frame** at the **exact same `1920 x 1080` resolution** on both sides, showing pure bitrate and detail differences with zero resolution tricks.

| Category | Source Video | YouTube Web 1080p | Amoria Max-Bitrate 1080p | Bitrate Gain |
| :--- | :--- | :--- | :--- | :--- |
| **Game Trailer** | Grand Theft Auto VI Trailer 1 (`QdBZY2fkU-0`) | `1.67 Mbps` (`248`) | **`4.69 Mbps`** (`270` HLS) | **2.8x** |
| **Anime Trailer** | Demon Slayer: Infinity Castle (`wyiZWYMilgk`) | `0.84 Mbps` (`248` VP9) | **`5.67 Mbps`** (`616` HLS + `Anime4K` GPU) | **6.7x + GPU Shaders** |
| **City Walk** | New York Christmas Walk (`d2Bvk0dojfQ`) | `1.74 Mbps` (`248`) | **`4.76 Mbps`** (`270` HLS) | **2.7x** |

### 1. Game Trailer: Grand Theft Auto VI Trailer 1 (`00:00:46`)

Storefront text (`WHAT'S COOKING`, `305 555 0127`) smears into unreadable green blocks on YouTube's 1.67 Mbps web stream while staying clean and legible in Amoria's 4.69 Mbps stream.

<div align="center">
  <img src="assets/comparison_gta.png" alt="Grand Theft Auto VI Trailer 1: Same-Resolution 1080p Comparison (1.67 Mbps vs 4.69 Mbps)" width="880" />
</div>

### 2. Anime Trailer: Demon Slayer Infinity Castle (`00:01:38`)

Clean 2D anime compresses easily in browsers, so raw bitrate alone is rarely enough. Enabling Amoria's built-in **Anime Mode** pairs YouTube's 5.67 Mbps Enhanced HLS stream (`616`) with real-time `mpv` GPU shaders (`deband` + `Anime4K` line restoration and upscaling), restoring soft compression edges into crisp linework with zero ringing.

<div align="center">
  <img src="assets/comparison_anime.png" alt="Demon Slayer Infinity Castle Trailer: YouTube Web 1080p (0.84 Mbps) vs Amoria Anime Mode (5.67 Mbps + Anime4K GPU)" width="880" />
</div>

### 3. Christmas City Tour: New York Holiday Walk (`00:10:05`)

In moving night street scenes with crowds and storefronts, YouTube's 1.74 Mbps stream smears the `SABRETT` street cart sign, clothing patterns, and faces into muddy blobs, while Amoria's 4.76 Mbps stream preserves clean text and sharp street detail.

<div align="center">
  <img src="assets/comparison_city.png" alt="New York Christmas Walk: Same-Resolution 1080p Comparison (1.74 Mbps vs 4.76 Mbps)" width="880" />
</div>

*(On 4K uploads like GTA VI and the NYC walk, Amoria goes even further by automatically selecting the highest-bitrate 2160p VP9 HLS stream around `19 Mbps` instead of YouTube's lower-bitrate DASH encodes, rendered through GPU-accelerated `mpv`.)*

---

## Features

- **YouTube & Twitch in one place**: Switch between YouTube search/feeds and Twitch live streams, past broadcasts (VODs), and clips, or paste any link directly.
- **Auto Max-Bitrate Engine**: Picks the highest resolution and bitrate stream (`4K`/`1440p`/`1080p` `AV1`, `VP9`, or `H.264`) plus the creator's original audio track automatically.
- **Built-in HLS Playback & `mpv` Handoff**: Watch live streams, VODs, and high-bitrate uploads right inside Amoria, or jump into GPU-accelerated `mpv` at the exact timestamp.
- **Anime Mode (`A`)**: One-key toggle for real-time line sharpening, debanding, and color restoration (`Anime4K` shaders) mid-playback with zero manual setup.
- **Live Twitch Chat & Up Next**: Collapsible sidebar with read-only live chat, next-video recommendations, and an optional 5-second Autoplay countdown.
- **Stream Switcher & Quality-Matched Downloads**: Pick exact resolution/codec streams, save favorite channels, keep local watch history, and download videos or VODs with live progress and a folder picker.

---

## Quick Start

1. Install [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and [`mpv`](https://mpv.io) (recommended for GPU-accelerated 4K/HDR playback and Anime Mode shaders).
2. Download the latest build from [Releases](https://github.com/Xyrai/amoria/releases/latest).
3. Search YouTube or Twitch, browse live channels, or paste any video/stream URL to watch at maximum bitrate.
