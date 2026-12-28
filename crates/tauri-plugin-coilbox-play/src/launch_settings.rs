//! The engine settings one launch adds on top of the player's own.
//!
//! The engine reads a `springsettings.cfg` in every data folder as extra
//! settings, behind the one in its write folder
//! (`rts/System/Config/ConfigLocater.cpp`, `GetDefaultLocations`), and only
//! ever writes to that one. So a folder of coilbox's own, added after every
//! other folder in `SPRING_DATADIR`, carries settings for one launch and leaves
//! the player's file alone. A key the player's file also sets keeps the
//! player's value, which is why coilbox sets only keys no game writes.
//!
//! Two things go there. The autohost's port, for the unit builder's sandbox
//! (issue #3346) and for a game hosted on a lobby server, and coilbox's language as [`LANGUAGE_KEY`], so the in-game
//! widgets draw in it in a networked game too (issue #5046). The engine sends
//! the host's start script to every player who joins, so a mod option can only
//! carry one language. Each player's own settings are read on their own
//! machine.
//!
//! With a content folder set to read only the engine is told one file to read,
//! so these go into that file for the length of the launch, see [`LaunchKeys`].

use crate::script::BattleConfig;
use std::path::{Path, PathBuf};

/// The config key coilbox's in-game widgets read the player's language from,
/// in `coilbox_i18n.lua` beside each of them, where it is `M.CONFIG`. The
/// engine reads config keys case and all, so the two must be spelt alike.
pub const LANGUAGE_KEY: &str = "CoilboxLanguage";

/// Written beside `AutohostPort`, with the same port. The game runs on when
/// coilbox closes, and the port then stays in the player's own settings file.
/// This says that it is coilbox's to take out, unless the port has been changed
/// since. Nothing else reads it.
const AUTOHOST_MARK: &str = "CoilboxAutohost";

/// The folder a launch adds to `SPRING_DATADIR`, under coilbox's own app data.
/// It goes last, so it is never the engine's write folder.
pub fn settings_dir(app_data: &Path) -> PathBuf {
    app_data.join("play").join("launch")
}

/// The language to write as [`LANGUAGE_KEY`], or `None` to leave it out.
///
/// English is the widgets' own language, so it is not written, which leaves a
/// game's own `language` setting to count as it did before. The code goes into
/// a settings file a line at a time, so anything but the letters, digits, `-`
/// and `_` a locale code is made of is refused rather than written.
pub fn language(cfg: &BattleConfig) -> Result<Option<&str>, String> {
    let Some(code) = cfg.language.as_deref().map(str::trim) else {
        return Ok(None);
    };
    if code.is_empty() || code.eq_ignore_ascii_case("en") {
        return Ok(None);
    }
    if !code
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(format!("{code:?} is not a language code"));
    }
    Ok(Some(code))
}

/// The settings file's text, or `None` when this launch has nothing to add.
pub fn text(autohost_port: Option<u16>, language: Option<&str>) -> Option<String> {
    let mut text = String::new();
    if let Some(port) = autohost_port {
        text.push_str(&format!(
            "AutohostIP = 127.0.0.1\nAutohostPort = {port}\n{AUTOHOST_MARK} = {port}\n"
        ));
    }
    if let Some(code) = language {
        text.push_str(&format!("{LANGUAGE_KEY} = {code}\n"));
    }
    (!text.is_empty()).then_some(text)
}

/// Where a Test in game launch keeps its own configuration file, under
/// coilbox's own app data (issue #5198).
///
/// The unit builder starts the engine with `--config` naming this file, which
/// makes it the only file the engine reads settings from and the only one it
/// writes to (`ConfigHandler::Instantiate`). So a test launch does not use the
/// player's sound volume, and nothing a game writes on its first run, such as
/// Splinter Faction's recommended graphics, lands in the player's own file.
pub fn test_config_file(app_data: &Path) -> PathBuf {
    app_data
        .join("play")
        .join("test")
        .join("springsettings.cfg")
}

/// What a Test in game launch sets every time, whatever the file held.
///
/// `Sound = 0` starts the engine with no audio at all (`ISound::IsNullAudio`),
/// so no music and no sound effects. Coilbox has no sound setting for a test
/// launch, so it is always muted. The engine's default for `Fullscreen` is on,
/// and a test launch is a window.
const TEST_FORCED: [(&str, &str); 2] = [("Sound", "0"), ("Fullscreen", "0")];

/// What a Test in game launch sets only when the file does not have it yet, so
/// the engine or the game can change it after the first launch.
///
/// The window size is a chosen size, not a measured one. The engine's own
/// default of 0 opens a window the size of the whole screen.
///
/// `SFInitialSettingsVersion` is Splinter Faction's mark that it has written
/// its recommended settings, at that game's `VERSION` of 1 in 0.1.96
/// (`LuaUI/Configs/initial_settings.lua`). Without it a first launch on this
/// file writes 38 settings and then reloads the match to use them, so it loads
/// twice. With it the test launch keeps the engine's own graphics defaults.
/// When the game raises its version it applies the list once more, reloads
/// once and writes the new mark here, which then stays.
const TEST_SEEDED: [(&str, &str); 3] = [
    ("XResolutionWindowed", "1280"),
    ("YResolutionWindowed", "720"),
    ("SFInitialSettingsVersion", "1"),
];

/// The keys [`text`] sets for one launch.
const LAUNCH_KEYS: [&str; 4] = ["AutohostIP", "AutohostPort", AUTOHOST_MARK, LANGUAGE_KEY];

/// The key of a `key = value` line in an engine settings file, as the engine
/// reads it, or `None` for a line that sets nothing.
fn line_key(line: &str) -> Option<&str> {
    let line = line.trim();
    if line.starts_with('#') {
        return None;
    }
    let (key, _) = line.split_once('=')?;
    Some(key.trim())
}

/// What a `key = value` line sets its key to.
fn line_value(line: &str) -> &str {
    line.split_once('=').map_or("", |(_, value)| value.trim())
}

/// The Test in game configuration file's text, from what it held before
/// (`existing`, empty for a new file) and this launch's own settings.
///
/// Every line the engine or a game wrote is kept, apart from the keys this
/// launch sets each time. The autohost port and the language are always
/// replaced, and left out when this launch has none, so a port from an earlier
/// sandbox is never left behind.
pub fn test_config_text(
    existing: &str,
    autohost_port: Option<u16>,
    language: Option<&str>,
) -> String {
    let managed: Vec<&str> = TEST_FORCED
        .iter()
        .map(|(key, _)| *key)
        .chain(LAUNCH_KEYS)
        .collect();
    let mut text = String::new();
    let mut present: Vec<&str> = Vec::new();
    for line in existing.lines() {
        match line_key(line) {
            Some(key) if managed.contains(&key) => continue,
            Some(key) => present.push(key),
            None => {}
        }
        text.push_str(line);
        text.push('\n');
    }
    for (key, value) in TEST_SEEDED {
        if !present.contains(&key) {
            text.push_str(&format!("{key} = {value}\n"));
        }
    }
    for (key, value) in TEST_FORCED {
        text.push_str(&format!("{key} = {value}\n"));
    }
    text.push_str(&self::text(autohost_port, language).unwrap_or_default());
    text
}

/// Write the Test in game configuration file at `file`, keeping what the
/// engine wrote to it last time.
pub fn write_test_config(
    file: &Path,
    autohost_port: Option<u16>,
    language: Option<&str>,
) -> Result<(), String> {
    let existing = match std::fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("could not read {}: {e}", file.display())),
    };
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    }
    std::fs::write(file, test_config_text(&existing, autohost_port, language))
        .map_err(|e| format!("could not write {}: {e}", file.display()))
}

/// Whether the engine reads settings from the file called `name` in one of its
/// folders (`ConfigLocater::LoadCfgsInFolder`). One can carry the version.
fn is_settings_file(name: &str) -> bool {
    let versioned = |rest: &str| rest.is_empty() || rest.starts_with('-');
    name.strip_prefix("springsettings")
        .and_then(|rest| rest.strip_suffix(".cfg"))
        .is_some_and(versioned)
        || name.strip_prefix("springrc").is_some_and(versioned)
}

/// Why the settings text `held` would stop coilbox telling the running game a
/// player's new script password, or `None` when it would not. `replaced` is
/// whether [`LaunchKeys`] puts this launch's autohost in the place of its own.
fn console_conflict(held: &str, replaced: bool) -> Option<&'static str> {
    held.lines().find_map(|line| match line_key(line)? {
        "AutohostIP" | "AutohostPort" if !replaced => {
            Some("the engine's settings name an autohost of their own")
        }
        "WhiteListAdditionalPlayers" => {
            // The engine reads it as a number, so a word like "true" is off.
            (line_value(line) != "1")
                .then_some("the engine's settings turn WhiteListAdditionalPlayers off")
        }
        _ => None,
    })
}

/// Whether coilbox can reach a game launched with these settings, or why not.
///
/// `only_file` is the one file the engine is told to read, if it is told one,
/// and `dirs` are the folders it reads settings from otherwise.
pub fn console_refusal(only_file: Option<&Path>, dirs: &[PathBuf]) -> Result<(), String> {
    let read = |file: &Path| match std::fs::read(file) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("could not read {}: {e}", file.display())),
    };
    if let Some(file) = only_file {
        if let Some(why) = console_conflict(&read(file)?, true) {
            return Err(format!("{why}, in {}", file.display()));
        }
        // `LaunchKeys::add` has to write to it.
        return std::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(file)
            .map(|_| ())
            .map_err(|e| format!("could not write {}: {e}", file.display()));
    }
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if !is_settings_file(&entry.file_name().to_string_lossy()) {
                continue;
            }
            if let Some(why) = console_conflict(&read(&entry.path())?, false) {
                return Err(format!("{why}, in {}", entry.path().display()));
            }
        }
    }
    Ok(())
}

/// Write `text` as the settings file in `dir`.
pub fn write(dir: &Path, text: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let file = dir.join("springsettings.cfg");
    std::fs::write(&file, text).map_err(|e| format!("could not write {}: {e}", file.display()))
}

/// This launch's settings, held in the one file the engine reads while a folder
/// is set to read only (see [`coilbox_proc::exclusive_config`]), which leaves
/// `extra_datadir`'s unread. Dropping it takes them out again, so they do not
/// stay in the player's file.
pub struct LaunchKeys {
    file: PathBuf,
    /// The keys this launch added.
    added: Vec<String>,
    /// The player's own lines for those keys.
    replaced: Vec<Vec<u8>>,
}

/// The settings file at `file` as lines, or none when there is no file.
fn lines(file: &Path) -> Result<Vec<Vec<u8>>, String> {
    match std::fs::read(file) {
        Ok(bytes) => Ok(bytes
            .split_inclusive(|b| *b == b'\n')
            .map(<[u8]>::to_vec)
            .collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("could not read {}: {e}", file.display())),
    }
}

/// Whether `line` sets one of `keys`.
fn sets_one_of(line: &[u8], keys: &[String]) -> bool {
    line_key(&String::from_utf8_lossy(line)).is_some_and(|key| keys.iter().any(|k| k == key))
}

/// Add `line` to `text`, starting it on a line of its own.
fn push_line(text: &mut Vec<u8>, line: &[u8]) {
    if text.last().is_some_and(|b| *b != b'\n') {
        text.push(b'\n');
    }
    text.extend_from_slice(line);
}

/// Which lines of a settings file an earlier launch could not take out.
struct LeftOver {
    /// The port it gave the engine, while the file still names it.
    port: Option<String>,
}

impl LeftOver {
    fn in_file(held: &[Vec<u8>]) -> Self {
        let values = |key: &str| -> Vec<String> {
            held.iter()
                .map(|line| String::from_utf8_lossy(line))
                .filter(|line| line_key(line) == Some(key))
                .map(|line| line_value(&line).to_string())
                .collect()
        };
        let named = values("AutohostPort");
        let port = values(AUTOHOST_MARK)
            .into_iter()
            .find(|port| named.contains(port));
        Self { port }
    }

    fn has(&self, line: &[u8]) -> bool {
        let line = String::from_utf8_lossy(line);
        match line_key(&line) {
            // Only coilbox writes these two.
            Some(LANGUAGE_KEY | AUTOHOST_MARK) => true,
            Some("AutohostPort") => self.port.as_deref() == Some(line_value(&line)),
            Some("AutohostIP") => self.port.is_some() && line_value(&line) == "127.0.0.1",
            _ => false,
        }
    }
}

impl LaunchKeys {
    /// Put the settings in `extra_datadir`, if any, into `file`.
    pub fn add(file: &Path, extra_datadir: Option<&Path>) -> Result<Self, String> {
        let extra = match extra_datadir {
            Some(dir) => lines(&dir.join("springsettings.cfg"))?,
            None => Vec::new(),
        };
        let added: Vec<String> = extra
            .iter()
            .filter_map(|line| line_key(&String::from_utf8_lossy(line)).map(String::from))
            .collect();
        let held = lines(file)?;
        let mut text = Vec::new();
        let mut replaced = Vec::new();
        let left_over = LeftOver::in_file(&held);
        for line in &held {
            if left_over.has(line) {
                continue;
            }
            if sets_one_of(line, &added) {
                replaced.push(line.clone());
            } else {
                push_line(&mut text, line);
            }
        }
        for line in &extra {
            push_line(&mut text, line);
        }
        if held.concat() != text {
            std::fs::write(file, text)
                .map_err(|e| format!("could not write {}: {e}", file.display()))?;
        }
        Ok(Self {
            file: file.to_path_buf(),
            added,
            replaced,
        })
    }
}

impl Drop for LaunchKeys {
    fn drop(&mut self) {
        if self.added.is_empty() {
            return;
        }
        // Read again, as the engine saves to it while it runs. A failure leaves
        // the keys for the next launch to replace.
        let Ok(held) = lines(&self.file) else {
            return;
        };
        let mut text = Vec::new();
        for line in held.iter().filter(|line| !sets_one_of(line, &self.added)) {
            push_line(&mut text, line);
        }
        for line in &self.replaced {
            push_line(&mut text, line);
        }
        let _ = std::fs::write(&self.file, text);
    }
}

/// `datadir` with `extra` after every folder already in it, so the engine's
/// write folder and the player's own settings both stay first.
pub fn with_extra_datadir(datadir: &str, extra: &Path) -> Result<String, String> {
    let extra = extra.to_string_lossy();
    if extra.contains(coilbox_proc::DATADIR_SEP) {
        return Err(format!(
            "{extra} cannot be a data folder: its name has a {} in it",
            coilbox_proc::DATADIR_SEP
        ));
    }
    Ok(if datadir.is_empty() {
        extra.into_owned()
    } else {
        format!("{datadir}{}{extra}", coilbox_proc::DATADIR_SEP)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Scratch;

    fn with_language(code: &str) -> BattleConfig {
        BattleConfig {
            language: Some(code.into()),
            ..BattleConfig::default()
        }
    }

    #[test]
    fn the_settings_point_the_engine_at_the_port() {
        let text = text(Some(53344), None).expect("text");
        assert_eq!(
            text,
            "AutohostIP = 127.0.0.1\nAutohostPort = 53344\nCoilboxAutohost = 53344\n"
        );
    }

    /// Issue #5046: the language goes into the launch's settings, not the
    /// script, so a networked host writes it for itself alone.
    #[test]
    fn the_language_is_a_key_of_its_own() {
        assert_eq!(
            text(None, Some("fr")).as_deref(),
            Some("CoilboxLanguage = fr\n")
        );
        let both = text(Some(53344), Some("de")).expect("text");
        assert!(both.contains("AutohostPort = 53344\n"), "{both}");
        assert!(both.ends_with("CoilboxLanguage = de\n"), "{both}");
    }

    #[test]
    fn a_launch_with_nothing_to_add_has_no_settings() {
        assert_eq!(text(None, None), None);
    }

    #[test]
    fn a_networked_host_and_a_joining_player_each_write_their_own() {
        let mut host = with_language("fr");
        host.host_port = Some(8452);
        assert_eq!(language(&host), Ok(Some("fr")));
        let mut client = with_language("de");
        client.is_host = false;
        client.host_ip = Some("192.0.2.1".into());
        client.host_port = Some(8452);
        assert_eq!(language(&client), Ok(Some("de")));
    }

    #[test]
    fn english_and_no_language_write_nothing() {
        assert_eq!(language(&with_language("en")), Ok(None));
        assert_eq!(language(&with_language(" EN ")), Ok(None));
        assert_eq!(language(&with_language("")), Ok(None));
        assert_eq!(language(&BattleConfig::default()), Ok(None));
    }

    #[test]
    fn a_code_is_trimmed_and_keeps_its_script_and_region() {
        assert_eq!(language(&with_language(" zh-Hans ")), Ok(Some("zh-Hans")));
        assert_eq!(language(&with_language("pt_BR")), Ok(Some("pt_BR")));
    }

    #[test]
    fn a_code_that_would_add_a_setting_is_refused() {
        assert!(language(&with_language("de\nAutohostPort = 1")).is_err());
        assert!(language(&with_language("de = x")).is_err());
    }

    #[test]
    fn the_settings_are_written_where_the_engine_looks() {
        let dir = std::env::temp_dir().join(format!("coilbox-launch-{}", std::process::id()));
        write(&dir, "CoilboxLanguage = fr\n").expect("write");
        let read = std::fs::read_to_string(dir.join("springsettings.cfg")).expect("read");
        assert_eq!(read, "CoilboxLanguage = fr\n");
        std::fs::remove_dir_all(&dir).expect("clean up");
    }

    /// Issue #5198: a test launch is muted and windowed, and a fresh file
    /// carries Splinter Faction's mark so its first run does not reload.
    #[test]
    fn a_new_test_config_is_muted_windowed_and_marked() {
        let text = test_config_text("", None, None);
        assert_eq!(
            text,
            "XResolutionWindowed = 1280\nYResolutionWindowed = 720\n\
             SFInitialSettingsVersion = 1\nSound = 0\nFullscreen = 0\n"
        );
    }

    #[test]
    fn a_test_config_keeps_what_the_engine_wrote_and_forces_the_rest() {
        let existing = "# comment\nSound = 1\nMSAALevel = 8\nXResolutionWindowed = 900\n\
                        SFInitialSettingsVersion = 2\nFullscreen=1\nAutohostPort = 1\n\
                        CoilboxLanguage = de\n";
        let text = test_config_text(existing, Some(53344), Some("fr"));
        assert_eq!(
            text,
            "# comment\nMSAALevel = 8\nXResolutionWindowed = 900\n\
             SFInitialSettingsVersion = 2\nYResolutionWindowed = 720\nSound = 0\n\
             Fullscreen = 0\nAutohostIP = 127.0.0.1\nAutohostPort = 53344\n\
             CoilboxAutohost = 53344\nCoilboxLanguage = fr\n"
        );
    }

    #[test]
    fn a_test_config_drops_an_earlier_port_and_language() {
        let first = test_config_text("", Some(53344), Some("fr"));
        let second = test_config_text(&first, None, None);
        assert!(!second.contains("Autohost"), "{second}");
        assert!(!second.contains(LANGUAGE_KEY), "{second}");
        assert_eq!(test_config_text(&second, None, None), second);
    }

    #[test]
    fn the_test_config_is_written_and_read_back() {
        let dir = std::env::temp_dir().join(format!("coilbox-test-config-{}", std::process::id()));
        let file = test_config_file(&dir);
        write_test_config(&file, None, None).expect("first");
        std::fs::write(
            &file,
            std::fs::read_to_string(&file).unwrap() + "Shadows = 1\n",
        )
        .expect("engine write");
        write_test_config(&file, None, None).expect("second");
        let read = std::fs::read_to_string(&file).expect("read");
        assert!(read.contains("Shadows = 1\n"), "{read}");
        assert_eq!(read.matches("Sound = 0").count(), 1, "{read}");
        std::fs::remove_dir_all(&dir).expect("clean up");
    }

    #[test]
    fn the_settings_folder_goes_after_every_other_data_folder() {
        let sep = coilbox_proc::DATADIR_SEP;
        let joined = with_extra_datadir(&format!("/a{sep}/b"), Path::new("/c")).expect("joined");
        assert_eq!(joined, format!("/a{sep}/b{sep}/c"));
        assert!(with_extra_datadir("/a", Path::new(&format!("/c{sep}d"))).is_err());
    }

    #[test]
    fn a_launchs_settings_are_in_the_file_only_while_it_runs() {
        let tmp = std::env::temp_dir().join(format!("coilbox-keys-{}", std::process::id()));
        let (main, extra) = (tmp.join("main"), tmp.join("extra"));
        write(
            &main,
            "MSAALevel = 4\nCoilboxLanguage = de\nAutohostPort = 1",
        )
        .unwrap();
        write(&extra, &text(Some(53344), Some("fr")).unwrap()).unwrap();
        let file = main.join("springsettings.cfg");

        let keys = LaunchKeys::add(&file, Some(&extra)).unwrap();
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "MSAALevel = 4\nAutohostIP = 127.0.0.1\nAutohostPort = 53344\n\
             CoilboxAutohost = 53344\nCoilboxLanguage = fr\n"
        );
        // What the engine saved during the run stays.
        std::fs::write(
            &file,
            std::fs::read_to_string(&file).unwrap() + "Shadows = 1\n",
        )
        .unwrap();
        drop(keys);
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "MSAALevel = 4\nShadows = 1\nAutohostPort = 1"
        );
        std::fs::remove_dir_all(&tmp).expect("clean up");
    }

    #[test]
    fn settings_that_leave_the_game_reachable_are_accepted() {
        let tmp = Scratch::new();
        let (one, two) = (tmp.path().join("one"), tmp.path().join("two"));
        write(
            &one,
            "MSAALevel = 4\n# AutohostPort = 1\nWhiteListAdditionalPlayers = 1\n",
        )
        .unwrap();
        std::fs::create_dir_all(&two).unwrap();
        std::fs::write(two.join("notes.txt"), "AutohostPort = 1\n").unwrap();
        let dirs = [one, two, tmp.path().join("missing")];
        assert_eq!(console_refusal(None, &dirs), Ok(()));
        // The one file is made when it is not there, as the engine would.
        let file = tmp.path().join("only.cfg");
        assert_eq!(console_refusal(Some(&file), &dirs), Ok(()));
    }

    #[test]
    fn settings_that_put_the_game_out_of_reach_are_named() {
        for name in [
            "springsettings.cfg",
            "springsettings-2026.11.08.cfg",
            "springrc",
            "springrc-2026.11.08",
        ] {
            for line in [
                "AutohostPort=1",
                "AutohostIP = 192.0.2.1",
                "WhiteListAdditionalPlayers = 0",
                "WhiteListAdditionalPlayers = False",
                "WhiteListAdditionalPlayers = true",
                "WhiteListAdditionalPlayers = yes",
            ] {
                let tmp = Scratch::new();
                std::fs::write(tmp.path().join(name), format!("A = 1\n{line}\n")).unwrap();
                let refused = console_refusal(None, &[tmp.path().to_path_buf()]).unwrap_err();
                assert!(refused.contains(name), "{line}: {refused}");
            }
        }
    }

    /// In the one file an engine is told to read, coilbox's own port replaces the
    /// player's for the launch.
    #[test]
    fn the_one_file_read_may_name_an_autohost_but_not_close_the_game() {
        let tmp = Scratch::new();
        let file = tmp.path().join("springsettings.cfg");
        std::fs::write(&file, "AutohostPort = 1\n").unwrap();
        assert_eq!(console_refusal(Some(&file), &[]), Ok(()));
        std::fs::write(&file, "WhiteListAdditionalPlayers = 0\n").unwrap();
        assert!(console_refusal(Some(&file), &[]).is_err());
        // A folder where the file should be can be neither read nor written.
        assert!(console_refusal(Some(tmp.path()), &[]).is_err());
    }

    /// Coilbox closed while the game ran, so nothing took its settings out.
    #[test]
    fn a_port_left_behind_goes_at_the_next_launch() {
        let tmp = Scratch::new();
        write(tmp.path(), "MSAALevel = 4\n").unwrap();
        let file = tmp.path().join("springsettings.cfg");
        let extra = tmp.path().join("extra");
        write(&extra, &text(Some(53344), None).unwrap()).unwrap();
        std::mem::forget(LaunchKeys::add(&file, Some(&extra)).unwrap());

        drop(LaunchKeys::add(&file, None).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "MSAALevel = 4\n");
    }

    #[test]
    fn a_port_the_player_set_since_stays_when_the_mark_goes() {
        let tmp = Scratch::new();
        write(
            tmp.path(),
            "AutohostIP = 127.0.0.1\nAutohostPort = 8453\nCoilboxAutohost = 53344\nA = 1\n",
        )
        .unwrap();
        let file = tmp.path().join("springsettings.cfg");
        drop(LaunchKeys::add(&file, None).unwrap());
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "AutohostIP = 127.0.0.1\nAutohostPort = 8453\nA = 1\n"
        );
    }

    #[test]
    fn a_launch_with_no_settings_of_its_own_leaves_the_file_unwritten() {
        let file = std::env::temp_dir().join(format!("coilbox-nokeys-{}.cfg", std::process::id()));
        drop(LaunchKeys::add(&file, None).unwrap());
        assert!(!file.exists());
    }
}
