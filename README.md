<div align="center">

<img src="assets/banner.svg" alt="Amoria Banner" width="100%" />

<br />

[![Latest Release](https://img.shields.io/github/v/release/Xyrai/amoria?style=for-the-badge&color=f0890d&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Xyrai/amoria/total?style=for-the-badge&color=3175a3&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)
[![Built with Rust](https://img.shields.io/badge/Rust-Tauri_v2-78ad0c?style=for-the-badge&logo=rust&logoColor=white&labelColor=1b1f27)](https://tauri.app)
[![Platforms](https://img.shields.io/badge/Platform-Windows_%7C_macOS-464e5e?style=for-the-badge&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)

**Dark-themed native desktop YouTube client built for maximum bitrate playback.**

[Download Latest Release](https://github.com/Xyrai/amoria/releases/latest) · [Why Amoria](#why-amoria) · [Quality Comparisons](#same-resolution-bitrate-comparisons) · [Build from Source](#build-from-source)

</div>

---

<div align="center">
  <img src="assets/preview.png" alt="Amoria Desktop App Preview" width="860" />
</div>

---

## Why Amoria?

| | YouTube Web (Browser) | Amoria Desktop |
| :--- | :--- | :--- |
| **1080p Bitrate** | ~1.2 to 2 Mbps by default (`Enhanced Bitrate` locked behind Premium) | Automatically pulls ~4.5 to 8 Mbps Enhanced / HLS streams for free |
| **4K Stream Choice** | Defaults to Auto 1080p or lower-bitrate DASH encodes (`~10 Mbps` AV1) | Locks onto the highest-bitrate unthrottled 4K HLS stream (`19 to 50+ Mbps`) |
| **Video Renderer** | Browser `<video>` player with basic scaling and dark-scene banding | GPU-accelerated `mpv` with `high-quality` scaling, debanding, and built-in **Anime Mode** (`Anime4K` shaders) |
| **Audio Track** | Forces AI auto-dubbed audio on many international uploads | Automatically prioritizes the creator's original audio track |
| **4K & Long VODs** | Single-stream throttling and browser buffering stalls | Chunked HLS playback starting in ~2 seconds with fast scrubbing |
| **Ads & Footprint** | Pre-roll/mid-roll ads and 1 to 2 GB of browser RAM | Zero ads in a lightweight native Rust + Tauri window |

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
  <img src="assets/comparison_gta.png" alt="Grand Theft Auto VI Trailer 1: Same-Resolution 1080p Comparison (1.67 Mbps vs 4.69 Mbps)" width="860" />
</div>

### 2. Anime Trailer: Demon Slayer Infinity Castle (`00:01:38`)

Clean 2D anime compresses easily in browsers, so raw bitrate alone is rarely enough. Enabling Amoria's built-in **Anime Mode** pairs YouTube's 5.67 Mbps Enhanced HLS stream (`616`) with real-time `mpv` GPU shaders (`deband` + `Anime4K` line restoration and upscaling), restoring soft compression edges into crisp linework with zero ringing.

<div align="center">
  <img src="assets/comparison_anime.png" alt="Demon Slayer Infinity Castle Trailer: YouTube Web 1080p (0.84 Mbps) vs Amoria Anime Mode (5.67 Mbps + Anime4K GPU)" width="860" />
</div>

### 3. Christmas City Tour: New York Holiday Walk (`00:10:05`)

In moving night street scenes with crowds and storefronts, YouTube's 1.74 Mbps stream smears the `SABRETT` street cart sign, clothing patterns, and faces into muddy blobs, while Amoria's 4.76 Mbps stream preserves clean text and sharp street detail.

<div align="center">
  <img src="assets/comparison_city.png" alt="New York Christmas Walk: Same-Resolution 1080p Comparison (1.74 Mbps vs 4.76 Mbps)" width="860" />
</div>

*(On 4K uploads like GTA VI and the NYC walk, Amoria goes even further by automatically selecting the highest-bitrate 2160p VP9 HLS stream around `19 Mbps` instead of YouTube's lower-bitrate DASH encodes, rendered through GPU-accelerated `mpv`.)*

---

## Features

| | Feature | Details |
| :---: | :--- | :--- |
| **⚡** | **Auto Max-Bitrate Engine** | Picks the highest resolution and bitrate stream (`4K`/`1440p`/`1080p` `AV1`, `VP9`, or `H.264`) plus highest-bitrate audio automatically. |
| **🚀** | **Unthrottled HLS + `mpv` GPU** | Uses chunked HLS streams with GPU-accelerated `mpv` and high-quality scaling for instant startup on 4K videos, long VODs, and live streams. |
| **✨** | **Built-in Anime Mode (`Anime4K`)** | One-click toggle enables real-time `mpv` GPU shaders (debanding + embedded `Anime4K` neural line restoration and upscaling) with zero manual setup. |
| **💾** | **One-Click Quality Download** | Save the currently open video directly as an `.mp4` at your exact selected video quality and original audio track with live progress and custom folder selection. |
| **🎧** | **Original Audio Priority** | Automatically selects the creator's original audio track instead of YouTube's AI auto-dubbed tracks. |
| **📺** | **Built-in Player + Stream Switcher** | Watch directly inside Amoria with seek, volume, speed, fullscreen, and a live codec/bitrate dropdown, or jump into `mpv` at the exact timestamp. |
| **🔍** | **Search, Channels & Feeds** | Search videos, click any channel name or type `@handle` to browse recent uploads and live VODs, save favorite channels, and keep local watch history. |
| **🌙** | **Dark Native Chrome** | Frameless dark-themed desktop window built with Rust and Tauri v2 for fast startup and low memory usage on Windows and macOS. |

## Quick Start

1. Install [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and [`mpv`](https://mpv.io) (recommended for GPU-accelerated 4K/HDR playback).
2. Download the latest executable from the [Releases](https://github.com/Xyrai/amoria/releases/latest) page.
3. Search for a video, click any channel, or paste a YouTube URL to watch at maximum bitrate.

## Build from Source

Requires [Rust](https://rustup.rs) (`cargo`), `yt-dlp`, and optionally `mpv`.

```bash
git clone https://github.com/Xyrai/amoria.git
cd amoria
cargo build --release
```

Output binary:
- **Windows:** `target/release/amoria.exe`
- **macOS:** `target/release/amoria`

<details>
<summary><b>Project Structure</b></summary>

```text
amoria/
├── .github/workflows/release.yml   # Automated Windows & macOS release builds
├── assets/                         # README banner, app preview, and bitrate comparison
├── capabilities/default.json       # Tauri v2 window permissions
├── icons/                          # Windows (.ico), macOS (.icns), and PNG icons
├── shaders/                        # Embedded MIT-licensed Anime4K GLSL GPU shaders
├── src/main.rs                     # Rust backend (yt-dlp, mpv launcher, stream selector)
├── ui/                             # Dark-themed HTML, CSS, and vanilla JS frontend
├── build.rs
├── Cargo.toml
└── tauri.conf.json
```

</details>
