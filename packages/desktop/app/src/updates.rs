//! Updates from the release feeds, for a copy installed or packed by Velopack.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use aiostreams_desktop_core::bridge::{Outbound, UpdateChannel};
use velopack::locator::{LocationContext, auto_locate_app_manifest};
use velopack::sources::HttpSource;
use velopack::{UpdateCheck, UpdateInfo, UpdateManager, UpdateOptions};

const RECHECK: Duration = Duration::from_secs(6 * 60 * 60);
/// Velopack's names for the operating systems, which begin its channel names.
const OS: &str = if cfg!(windows) {
    "win"
} else if cfg!(target_os = "macos") {
    "osx"
} else {
    "linux"
};
const ARCH: &str = if cfg!(target_arch = "aarch64") {
    "arm64"
} else {
    "x64"
};

static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static SERVER: Mutex<Option<String>> = Mutex::new(None);

/// Each channel's feed lives on one release that every build of it replaces.
fn feed(channel: UpdateChannel) -> Option<String> {
    feed_for(
        channel,
        std::env::var("AIOSTREAMS_UPDATE_FEED").ok().as_deref(),
        current_server().as_deref(),
    )
}

fn feed_for(
    channel: UpdateChannel,
    explicit: Option<&str>,
    server: Option<&str>,
) -> Option<String> {
    if let Some(url) = explicit.map(str::trim).filter(|url| !url.is_empty()) {
        return Some(url.to_string());
    }
    let server = server.map(str::trim).filter(|url| !url.is_empty())?;
    Some(match channel {
        UpdateChannel::Stable => format!("{server}/desktop/"),
        UpdateChannel::Nightly => format!("{server}/desktop-nightly/"),
    })
}

fn current_server() -> Option<String> {
    SERVER.lock().ok().and_then(|guard| guard.clone())
}

fn persist_path() -> Option<PathBuf> {
    DATA_DIR.get().map(|dir| dir.join("update-server"))
}

fn load_persisted_server() {
    let Some(path) = persist_path() else {
        return;
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        return;
    };
    if let Some(origin) = server_origin(text.trim()) {
        if let Ok(mut guard) = SERVER.lock() {
            *guard = Some(origin);
        }
    }
}

fn store_server(server: Option<String>) {
    if let Ok(mut guard) = SERVER.lock() {
        *guard = server.clone();
    }
    let Some(path) = persist_path() else {
        return;
    };
    match server {
        Some(origin) => {
            let _ = std::fs::write(path, origin);
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// The page names the server's API base (`https://host/jellyfin`); feeds sit at the origin.
pub fn server_origin(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let (scheme, rest) = raw.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    Some(format!("{scheme}://{authority}"))
}

fn velopack_channel(channel: UpdateChannel) -> String {
    match channel {
        UpdateChannel::Stable => format!("{OS}-{ARCH}"),
        UpdateChannel::Nightly => format!("{OS}-{ARCH}-nightly"),
    }
}

pub enum Command {
    /// `None` keeps the channel this copy was installed from.
    Check(Option<UpdateChannel>),
    Apply,
    /// The signed-in server, or `None` once signed out.
    Auth {
        server: Option<String>,
        signed_in: bool,
    },
}

pub struct Updater {
    commands: Sender<Command>,
}

impl Updater {
    /// Nothing to update in a build Velopack did not pack, such as `cargo run`.
    pub fn start(
        data_dir: impl AsRef<Path>,
        emit: impl Fn(Outbound) + Send + 'static,
    ) -> Option<Updater> {
        let _ = DATA_DIR.set(data_dir.as_ref().to_path_buf());
        load_persisted_server();
        let installed = match auto_locate_app_manifest(LocationContext::FromCurrentExe) {
            Ok(locator) => locator.get_manifest_channel(),
            Err(e) => {
                log::info!("updates off: {e}");
                return None;
            }
        };
        let installed = if installed.ends_with("-nightly") {
            UpdateChannel::Nightly
        } else {
            UpdateChannel::Stable
        };
        let (commands, received) = mpsc::channel();
        std::thread::Builder::new()
            .name("updates".into())
            .spawn(move || {
                let mut state = State {
                    installed,
                    channel: installed,
                    ready: None,
                    emit,
                };
                loop {
                    match received.recv_timeout(RECHECK) {
                        Ok(Command::Check(channel)) => state.check(channel),
                        Ok(Command::Apply) => state.apply(),
                        Ok(Command::Auth { server, signed_in }) => state.auth(server, signed_in),
                        Err(RecvTimeoutError::Timeout) => state.check(None),
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            })
            .ok()?;
        Some(Updater { commands })
    }

    pub fn send(&self, command: Command) {
        let _ = self.commands.send(command);
    }
}

struct State<E> {
    installed: UpdateChannel,
    channel: UpdateChannel,
    /// Downloaded and waiting for a restart.
    ready: Option<(UpdateManager, UpdateInfo)>,
    emit: E,
}

impl<E: Fn(Outbound)> State<E> {
    fn report(&self, state: &'static str, version: Option<String>, error: Option<String>) {
        (self.emit)(Outbound::UpdateState {
            state,
            channel: Some(self.channel),
            version,
            error,
        });
    }

    fn manager(&self) -> Result<UpdateManager, velopack::Error> {
        let feed = feed(self.channel).ok_or_else(|| {
            velopack::Error::Other("Sign in to a server to check for updates".into())
        })?;
        let options = UpdateOptions {
            ExplicitChannel: Some(velopack_channel(self.channel)),
            // Leaving nightlies for stable goes back a version.
            AllowVersionDowngrade: self.channel != self.installed,
            ..Default::default()
        };
        UpdateManager::new(HttpSource::new(feed), Some(options), None)
    }

    fn auth(&mut self, server: Option<String>, signed_in: bool) {
        let origin = server.as_deref().and_then(server_origin);
        if signed_in {
            if let Some(origin) = origin {
                store_server(Some(origin));
                self.ready = None;
                self.check(None);
                return;
            }
        }
        store_server(None);
        self.ready = None;
        self.report("signed-out", None, None);
    }

    fn check(&mut self, channel: Option<UpdateChannel>) {
        if let Some(channel) = channel.filter(|c| *c != self.channel) {
            self.channel = channel;
            self.ready = None;
        }
        if let Some((_, info)) = &self.ready {
            let version = info.TargetFullRelease.Version.clone();
            return self.report("ready", Some(version), None);
        }
        if feed(self.channel).is_none() {
            log::info!("updates skipped: no signed-in server and no AIOSTREAMS_UPDATE_FEED");
            return self.report("signed-out", None, None);
        }
        self.report("checking", None, None);
        let found = self.manager().and_then(|manager| {
            let check = manager.check_for_updates()?;
            Ok((manager, check))
        });
        match found {
            Ok((manager, UpdateCheck::UpdateAvailable(info))) => {
                let version = info.TargetFullRelease.Version.clone();
                log::info!("update found version={version} channel={:?}", self.channel);
                self.report("downloading", Some(version.clone()), None);
                match manager.download_updates(&info, None) {
                    Ok(()) => {
                        log::info!("update downloaded version={version}");
                        self.ready = Some((manager, *info));
                        self.report("ready", Some(version), None);
                    }
                    Err(e) => self.fail(e),
                }
            }
            Ok(_) => self.report("current", None, None),
            Err(e) => self.fail(e),
        }
    }

    fn apply(&self) {
        let Some((manager, info)) = &self.ready else {
            return;
        };
        log::info!("restarting into version={}", info.TargetFullRelease.Version);
        // Exits on success.
        if let Err(e) = manager.apply_updates_and_restart(&info.TargetFullRelease) {
            self.fail(e);
        }
    }

    fn fail(&self, error: velopack::Error) {
        log::warn!("update failed: {error}");
        self.report("error", None, Some(error.to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_the_signed_in_server_when_no_feed_is_set() {
        assert_eq!(
            feed_for(
                UpdateChannel::Stable,
                None,
                Some("https://thiatro.example.com")
            )
            .as_deref(),
            Some("https://thiatro.example.com/desktop/")
        );
        assert_eq!(
            feed_for(
                UpdateChannel::Nightly,
                None,
                Some("https://thiatro.example.com")
            )
            .as_deref(),
            Some("https://thiatro.example.com/desktop-nightly/")
        );
    }

    #[test]
    fn keeps_an_explicit_feed_override() {
        assert_eq!(
            feed_for(
                UpdateChannel::Stable,
                Some("http://localhost:8080/feeds/"),
                Some("https://thiatro.example.com")
            )
            .as_deref(),
            Some("http://localhost:8080/feeds/")
        );
    }

    #[test]
    fn skips_when_signed_out_and_no_override() {
        assert_eq!(feed_for(UpdateChannel::Stable, None, None), None);
        assert_eq!(feed_for(UpdateChannel::Stable, Some("  "), None), None);
    }

    #[test]
    fn strips_the_jellyfin_api_path_from_the_server() {
        assert_eq!(
            server_origin("https://thiatro.example.com/jellyfin").as_deref(),
            Some("https://thiatro.example.com")
        );
        assert_eq!(server_origin("not a url"), None);
    }
}
