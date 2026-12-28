/// The longest script password coilbox takes: a UUID in text, which is what it
/// sends with every join.
pub(crate) const MAX_SCRIPT_PASSWORD: usize = 36;

/// Whether a script password can be written into a start script and read back as
/// it was. Narrower than the engine's parser needs, so that no password can stop
/// the host's game from starting.
pub fn fits_start_script(password: &str) -> bool {
    (1..=MAX_SCRIPT_PASSWORD).contains(&password.len())
        && password
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}
