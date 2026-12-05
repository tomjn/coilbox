//! Which build of the engine this runner needs, named as the hub and the
//! RecoilEngine releases name it.

/// This build's platform, or `None` where the hub knows no such platform.
pub const PLATFORM: Option<&str> = if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
    Some("amd64-linux")
} else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
    Some("arm64-linux")
} else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
    Some("amd64-windows")
} else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
    Some("arm64-macos")
} else {
    None
};

/// The platform, or the sentence that says this machine has none.
pub fn platform() -> Result<&'static str, String> {
    PLATFORM.ok_or_else(|| {
        format!(
            "this runner was built for {} on {}, which the hub has no engine platform for",
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })
}

/// The end of a RecoilEngine release asset for `platform`. Matching the whole
/// suffix skips the `-tracy.7z` builds and the debug symbols. The same rule as
/// `match_engine_release` in the downloads plugin.
pub fn engine_asset_suffix(platform: &str) -> String {
    format!("_{platform}.7z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_platform_is_one_the_hub_takes() {
        if let Some(platform) = PLATFORM {
            assert!(
                ["amd64-linux", "arm64-linux", "amd64-windows", "arm64-macos"].contains(&platform)
            );
        }
    }

    #[test]
    fn the_suffix_skips_tracy_and_debug_builds() {
        let suffix = engine_asset_suffix("arm64-linux");
        assert!("recoil_2025.06.21_arm64-linux.7z".ends_with(&suffix));
        assert!(!"recoil_2025.06.21_arm64-linux-tracy.7z".ends_with(&suffix));
        assert!(!"recoil_2025.06.21_amd64-linux.7z".ends_with(&suffix));
    }
}
