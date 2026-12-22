<div align="center">

<img src="assets/banner.svg" alt="Amoria Banner" width="100%" />

<br />

[![Latest Release](https://img.shields.io/github/v/release/Xyrai/amoria?style=for-the-badge&color=f0890d&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Xyrai/amoria/total?style=for-the-badge&color=3175a3&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)
[![Built with Rust](https://img.shields.io/badge/Rust-Tauri_v2-78ad0c?style=for-the-badge&logo=rust&logoColor=white&labelColor=1b1f27)](https://tauri.app)
[![Platforms](https://img.shields.io/badge/Platform-Windows_%7C_macOS-464e5e?style=for-the-badge&labelColor=1b1f27)](https://github.com/Xyrai/amoria/releases)

**Dark-themed native desktop YouTube client built for maximum bitrate playback.**

[Download Latest Release](https://github.com/Xyrai/amoria/releases/latest) · [Why Amoria](#why-amoria) · [Quality Comparison](#same-resolution-bitrate-comparison) · [Build from Source](#build-from-source)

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
| **Video Renderer** | Browser `<video>` player with basic scaling and dark-scene banding | GPU-accelerated `mpv` with `high-quality` scaling, debanding, and dithering |
| **Audio Track** | Forces AI auto-dubbed audio on many international uploads | Automatically prioritizes the creator's original audio track |
| **4K & Long VODs** | Single-stream throttling and browser buffering stalls | Chunked HLS playback starting in ~2 seconds with fast scrubbing |
| **Ads & Footprint** | Pre-roll/mid-roll ads and 1 to 2 GB of browser RAM | Zero ads in a lightweight native Rust + Tauri window |

---

## Same-Resolution Bitrate Comparison

Both frames below are captured at the **exact same `1920 x 1080` resolution** from the exact same frame (`00:00:46`) of **Grand Theft Auto VI Trailer 1** (`QdBZY2fkU-0`):

| Metric | YouTube Web 1080p (`248`) | Amoria Max-Bitrate 1080p (`270` HLS) |
| :--- | :--- | :--- |
| **Resolution** | `1920 x 1080` | `1920 x 1080` *(identical)* |
| **Video Bitrate** | **1.67 Mbps** | **4.69 Mbps** (**2.8x bitrate**) |
| **Detail Preservation** | `305 555 0127` dissolves into smeared green blocks | `WHAT'S COOKING` and `305 555 0127` stay clean and legible |

<div align="center">
  <img src="assets/comparison.png" alt="Grand Theft Auto VI Trailer 1: Same-Resolution 1080p Comparison (1.67 Mbps vs 4.69 Mbps)" width="860" />
</div>

*(On 4K uploads like this trailer, Amoria goes even further and automatically selects the `19.25 Mbps` 2160p VP9 HLS stream `625` instead of YouTube's `10.65 Mbps` 4K AV1 DASH stream `401`, rendered through GPU-accelerated `mpv`.)*

---

## Features

| | Feature | Details |
| :---: | :--- | :--- |
| **⚡** | **Auto Max-Bitrate Engine** | Picks the highest resolution and bitrate stream (`4K`/`1440p`/`1080p` `AV1`, `VP9`, or `H.264`) plus highest-bitrate audio automatically. |
| **🚀** | **Unthrottled HLS + `mpv` GPU** | Uses chunked HLS streams with GPU-accelerated `mpv` and high-quality scaling for instant startup on 4K videos, long VODs, and live streams. |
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
├── src/main.rs                     # Rust backend (yt-dlp, mpv launcher, stream selector)
├── ui/                             # Dark-themed HTML, CSS, and vanilla JS frontend
├── build.rs
├── Cargo.toml
└── tauri.conf.json
```

</details>
