<p align="center">
  <img alt="Streamberry" src="branding/streamberry/streamberry-logo.png" width="160" height="160">
</p>

<h1 align="center">Streamberry</h1>

<p align="center">
  Streamberry is a self-hosted streaming configurator and player built on
  <a href="https://github.com/Viren070/AIOStreams">AIOStreams</a>.
  The engine, filters, debrid, Usenet and marketplace addons stay compatible with that upstream project.
  The interface, branding, and companion-stack wiring are Streamberry.
</p>

<p align="center">
  <strong>One addon for all your sources, and the apps to watch them in.</strong>
</p>

Streamberry is hosted at [https://streamberry.davetrd.party](https://streamberry.davetrd.party).
Configure it at `/stremio/configure`. The player is at `/jellyfin/web/`.

## What it does

Configure Streamberry once. It asks every source you add, removes duplicates, filters, sorts, and names what comes back by your rules, and hands you one clean list.

- **Filters** by resolution, quality, encode, HDR and Dolby Vision, audio, language, size, bitrate, seeders, age, cache status, keywords, and regular expressions.
- **Sorting** by any stack of criteria, separately for movies, series, and anime, and for cached and uncached results.
- **Deduplication** by file name, info hash, or a fingerprint of the file details.
- **Stream expressions** for rules that depend on the whole list.
- **A formatter** that names each stream the way you want, with a live preview.
- **Catalogs** renamed, reordered, merged, shuffled, or hidden.
- **Groups**, **variants**, **templates**, and **profiles**.

## Sources

- **Addon marketplace**: community addons, or any Stremio addon by URL.
- **Built-in addons** that run inside Streamberry: torrent and Usenet indexers, Prowlarr, Jackett, NZBHydra2, Newznab and Torznab, SeaDex, Xtream, Google Drive, and your debrid or Usenet library.
- **Services** entered once: Real-Debrid, AllDebrid, TorBox, Premiumize, Debrid-Link, put.io, Offcloud, PikPak, EasyDebrid, Easynews, NzbDAV, AltMount, NNTP, StremThru Newz, the built-in Streamberry engine, and qBittorrent on an instance you host.

New configurations default to cached Debrid and TorBox results.

## Watch

- In Stremio, install Streamberry as one addon.
- In the Streamberry app, in a browser or in the desktop, Android, and TV clients.
- In any Jellyfin app, because each configuration is also a media server.

## On your own instance

Self-hosting adds the built-in Usenet and torrent engines, Sonarr and Radarr download-client compatibility, a release blocklist, and a dashboard.

Accounts come from `STREAMBERRY_AUTH` or an OpenID Connect provider. The older `AIOSTREAMS_AUTH` name is still accepted. The sign-in screen asks for your Streamberry account username and password.

The companion suite can prefill AIOMetadata, Pictorium, SubSyncer, NZBHydra2, and Prowlarr from `STREAMBERRY_*` environment variables. Theme and avatar choices can come from the art gallery proxy.

## Getting started

1. Copy `.env.sample` to `.env` and set `SECRET_KEY` to a 64-character hex string, plus `BASE_URL`.
2. Start the stack:

   ```bash
   docker compose -f docker-compose.streamberry.yml up -d
   ```

3. Open `/stremio/configure`, add services, pick addons, and save.
4. Install the manifest in Stremio, or open the player and sign in.

## Disclaimer

Streamberry does not host, store, or distribute any content. It connects to the sources you configure and plays what they return. You are responsible for complying with the laws that apply to you and with the terms of every service you use.

## Credits

Streamberry is built on [AIOStreams](https://github.com/Viren070/AIOStreams) by Viren070, and on the addons and libraries that project integrates, including mpv, FFmpeg, libass, Media3 ExoPlayer, Jellyfin, MediaFlow Proxy, and StremThru.

Licensed under AGPL-3.0. See [LICENSE](LICENSE).
