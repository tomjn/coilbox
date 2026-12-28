//! Minimap rendering: turn unitsync's RGB565 minimap buffers into PNGs. Used two
//! ways, a single map's larger preview (`render`) and a batch of small thumbnails
//! for the whole map list (`render_all`), each in one `Init`.
//!
//! Rendered PNGs are cached on disk (under `cache_dir`, keyed by a cheap file
//! identity of the map's archive + mip) via `coilbox-thumb-cache`, so a map's
//! minimap is encoded once and reused across launches. The expensive `GetMinimap`
//! plus RGB565 to PNG encode only runs on a cache miss.
//!
//! Output reports the cache file name rather than the bytes, because the frontend
//! fetches it over `coilbox://unitsyncthumb/` instead of paying for base64 on the
//! bridge. A `data:` URL is only the fallback for a render that never reached
//! disk.
//!
//! With `--asset-dir` the single-map mode also produces the hub's `minimap`
//! asset (#1630), which is neither of the two sizes coilbox draws: it is always
//! mip 1, 512px square, because that is what the hub caps a minimap at. The
//! display render keeps whatever mip it was asked for.
//!
//! The `unitsync_minimap` command still never passes one: what a page draws is
//! the picture, not the hub's asset. What does is [`assets`], the batch walk
//! behind "Send pictures of your maps" (#2379), and [`crate::seed`]. The walk
//! offers the map's metal, type and height layers beside the minimap, so a map
//! sent from coilbox has the same four layers a seeded one has. The two
//! produce the same bytes for the same map by construction, since both go through
//! [`encode_asset`], which is what lets a seeded map and an uploaded one answer
//! the same have check.

use crate::ffi::Unitsync;
use crate::model::{
    MapLayerRow, MapMinimapRow, MapMinimapSkip, MapMinimapSkipped, MapMinimapsOutput,
};
use crate::model::{MapOverlayAsset, MapOverlaySkip, MinimapOutput, StartPos};
use crate::model::{Thumbnail, ThumbnailsOutput};
use base64::Engine;
use coilbox_unitsync_worker::cached::{
    self, dims_elmos, mip_side, read_detail, CachedDetail, CachedDims, DETAIL_VERSION,
};
use coilbox_unitsync_worker::cachekey;
use image::{DynamicImage, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};

/// The hub's variant name for a map's minimap. One of the vocabulary's closed
/// list of map variants, which a test below checks.
const MINIMAP_VARIANT: &str = "minimap";

/// The mip the hub's `minimap` asset is stored at.
///
/// unitsync's minimap is `1024 >> mip` on a side, so this is 512px, which is the
/// longest edge the `minimap` class allows. Neither of coilbox's own callers
/// wants that size, since the map page takes mip 0 because the same texture is
/// the diffuse map under the 3D preview and the map grid takes mip 3, so the
/// asset read is its own, at its own mip, rather than whatever the display asked
/// for.
const ASSET_MINIMAP_MIP: i32 = 1;

/// A cheap, stable cache identity for a map's rendered images: the archive's file
/// identity where it resolves, otherwise the map's versioned name. Neither route
/// hashes an archive, so building keys for the whole map list is effectively free.
/// `None` disables caching for that map, and it simply re-renders.
///
/// Note: a `.sdd` directory map edited in place may keep both its dir mtime and
/// its name, so a stale image can persist until a rescan. That is an acceptable
/// trade for a cosmetic minimap that re-renders in about 80ms.
pub(crate) fn map_cache_key(us: &Unitsync, index: Option<i32>, map_name: &str) -> Option<String> {
    // The archive's own stamp only resolves when `GetArchivePath` recognises the
    // name `GetMapArchiveName` gave us, which is not the general case: a map's
    // archives come back under their versioned *human* names ("AcidicQuarry
    // 5.17") while `GetArchivePath` looks up *file* names
    // ("acidicquarry_5.17.sd7"). It stays the preferred route because where it
    // does resolve it catches an in-place edit that the name route cannot.
    if let Some(stamp) = crate::infocache::map_archive_stamp(us, map_name) {
        return cachekey::thumb_key(Some(&stamp), map_name, None);
    }
    // The map's versioned name plus the map file inside its archive. It works
    // because the versioned name carries the archive version: installing a new
    // release of a map yields a new name, so the key changes with it.
    // `GetMapChecksum` would be a stronger identity but hashes the whole archive,
    // which on a 5.5 GB library takes minutes.
    let i = index.or_else(|| map_index(us, map_name))?;
    cachekey::thumb_key(None, map_name, us.map_file_name(i).as_deref())
}

/// A map's index, for callers that only have its name. `GetMapFileName` is
/// index-only, and names come from the archive scanner's index that `Init` has
/// already built, so this costs no archive reads.
pub(crate) fn map_index(us: &Unitsync, map_name: &str) -> Option<i32> {
    (0..us.map_count()).find(|&i| us.map_name(i).as_deref() == Some(map_name))
}

/// The suffixes every rendered picture in the thumb cache carries, and the whole
/// of what [`sweep_pictures`] is allowed to delete: minimaps `<key>-<mip>.png`,
/// metal maps `<key>-m<side>.png` and heightmaps `<key>-h<side>.webp`.
///
/// Two extensions because the height picture is WebP and the other two are PNG
/// (issue #1730). The budget is one policy over the set: what bounds them is
/// being a rendered picture, not being a particular format.
///
/// The raw height grids in the same dir are bounded on their own much smaller
/// budget (issue #1535), and the `-dims.json` and `-hwin.json` entries beside
/// them are a few bytes each and left alone.
pub(crate) const PICTURE_SUFFIXES: &[&str] = &[".png", ".webp"];

/// Whether [`sweep_pictures`] would count this file as one of the pictures it
/// bounds, which is what each render's own tests pin its cache file name
/// against: a picture named outside the set would grow without a budget (issue
/// #1550).
#[cfg(test)]
pub(crate) fn is_swept_picture(file: &Path) -> bool {
    let name = file.to_string_lossy();
    PICTURE_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
}

/// How many bytes of rendered pictures the thumb cache holds, across every map
/// (issue #1550).
///
/// A whole library's pictures came to 72 MB in 200 files on the machine this was
/// measured on: a small thumbnail for every map, plus a 1024px minimap, a
/// heightmap and a metal map for each map whose page has been opened. So 512 MB
/// is seven of those, and what it bounds is years of switching engine and data
/// directory rather than any one library.
///
/// It has to be that generous because the consumer is nothing like the height
/// grids'. A grid is 3 to 33 MB and one map's, and one map is open at a time. A
/// picture is a few hundred kilobytes and fifty are on screen at once, so a
/// picture taken off a page in view is a blank box on it. Three things keep the
/// sweep off what is being looked at: every call keeps every file it is
/// answering with, a cache hit counts as a use so a list that was read back
/// moves as one, and a session that does lose a picture asks for it again
/// (issue #1551).
const PICTURE_BUDGET: u64 = 512 * 1024 * 1024;

/// Bound the rendered pictures in the thumb cache, keeping every file this call
/// is answering with. Called by each of the four renders that writes one.
pub(crate) fn sweep_pictures(cache_dir: Option<&Path>, keep: &[PathBuf]) {
    if let Some(dir) = cache_dir {
        coilbox_thumb_cache::sweep(dir, PICTURE_SUFFIXES, PICTURE_BUDGET, keep);
    }
}

/// Cache file for a map's minimap: `<cache_dir>/<key>-<mip>.png`. `None` (no
/// cache dir, or no cache key) disables caching for that map.
fn cache_file(cache_dir: Option<&Path>, key: Option<&str>, mip: i32) -> Option<PathBuf> {
    Some(cached::minimap_file(cache_dir?, key?, mip))
}

/// Cache file for a map's proportions.
pub(crate) fn dims_file(cache_dir: Option<&Path>, key: Option<&str>) -> Option<PathBuf> {
    Some(cached::dims_file(cache_dir?, key?))
}

/// A map's proportions, from cache when `file` holds them and from `compute`
/// otherwise. `GetInfoMapSize` costs about 86ms per map, as much again as the
/// minimap render this sits beside, and `render_one`'s cache hit skips its own
/// work. Without this a warm thumbnail pass still pays for the whole library.
///
/// Caching is an optimization: an unwritable cache dir or an unparseable entry
/// just means `compute` runs.
pub(crate) fn cached_dims(
    file: Option<PathBuf>,
    compute: impl FnOnce() -> Option<(u32, u32)>,
) -> Option<(u32, u32)> {
    if let Some(raw) = file.as_deref().and_then(|f| std::fs::read(f).ok()) {
        if let Ok(d) = serde_json::from_slice::<CachedDims>(&raw) {
            return Some((d.width, d.height));
        }
    }
    let (width, height) = compute()?;
    if let Some(f) = file.as_deref() {
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(bytes) = serde_json::to_vec(&CachedDims { width, height }) {
            let _ = std::fs::write(f, bytes);
        }
    }
    Some((width, height))
}

/// A map's proportions for the thumbnail walk: from `file` or `compute` as
/// [`cached_dims`] does, and when there are none, a marker saying so (issue
/// #3736).
///
/// The plugin answers the walk from disk only when every map has its picture and
/// its proportions saved. A map with no proportions has no file to find, so
/// without a marker it would send the whole walk to a worker on every launch. The
/// marker is left only when `clean` says reading them raised nothing, since an
/// error can be a failure that a later run gets past.
fn dims_or_marker(
    file: Option<PathBuf>,
    none_file: Option<PathBuf>,
    compute: impl FnOnce() -> Option<(u32, u32)>,
    clean: impl FnOnce() -> bool,
) -> Option<(u32, u32)> {
    if none_file.as_deref().is_some_and(Path::exists) {
        return None;
    }
    let dims = cached_dims(file, compute);
    if dims.is_none() && clean() {
        if let Some(marker) = none_file.as_deref() {
            if let Some(dir) = marker.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(marker, b"");
        }
    }
    dims
}

/// Cache file for a map's detail. Not a picture, so `sweep_pictures` leaves it
/// alone.
fn detail_file(cache_dir: Option<&Path>, key: Option<&str>) -> Option<PathBuf> {
    Some(cached::detail_file(cache_dir?, key?))
}

/// Best effort, like every other write here: an unwritable cache dir costs a
/// re-read next time and nothing else.
fn write_detail(file: Option<&Path>, detail: &CachedDetail) {
    let Some(file) = file else { return };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(detail) {
        let _ = std::fs::write(file, bytes);
    }
}

/// Read a map's detail from unitsync. Start positions, environment (wind and
/// tidal) and appearance (water, sky, sun) all live in `mapinfo.lua`, so this
/// mounts the map's archives and parses them with unitsync's Lua parser.
///
/// The flag says whether the map had an archive to mount, because a detail read
/// with nothing mounted is empty rather than true.
fn read_detail_from(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
) -> (CachedDetail, bool) {
    let (width_elmos, height_elmos) = map_elmos(us, map_name, cache_dir);
    let mut detail = CachedDetail {
        version: DETAIL_VERSION,
        width_elmos,
        height_elmos,
        start_positions: Vec::new(),
        wind: None,
        tidal: None,
        appearance: crate::ffi::MapAppearance::default(),
    };
    let Some(first_archive) = us.map_archives(map_name).into_iter().next() else {
        return (detail, false);
    };
    us.add_all_archives(&first_archive);
    detail.start_positions = us
        .start_positions()
        .into_iter()
        .map(|(x, z)| StartPos { x, z })
        .collect();
    (detail.wind, detail.tidal) = us.map_env();
    detail.appearance = us.map_appearance();
    (detail, true)
}

/// The texture as unitsync handed it over: RGB565 words, little endian, row
/// major.
///
/// This is what `source_hash` is over, framed by the variant and the texture's
/// side by [`crate::assetencode::map_source_hash`], and it is one step further
/// from the archive than the infomap overlays' is. There are no verbatim minimap
/// bytes to hash: the SMF stores its minimap as a DXT1 mip chain, and
/// `GetMinimap` decompresses the requested level into RGB565 through a fixed
/// decoder (`GetMinimapSMF` in unitsync). So the identity is the decompressed
/// texture, which moves when the map moves and does not move when coilbox's
/// expansion to RGB8, `image` or libwebp changes. That is the property the have
/// check at #1632 needs. It does move if the engine's DXT1 decode ever changes,
/// which the overlays are immune to and this cannot be.
///
/// Little endian rather than the host's `u16` layout, for the same reason as the
/// height overlay (#1627): the hash has to be the same on every architecture
/// coilbox builds for.
///
/// A minimap is square, so it cannot collide the way #1660's transposed overlays
/// did, and the mip was already part of the identity through the word count. It
/// goes through the same framing anyway: one rule for every map layer beats a
/// rule with an exception that has to be re-derived each time, and the mip is now
/// stated rather than implied. It costs a hash move, which is free before the
/// corpus is committed and not free after.
fn source_bytes(pixels: &[u16]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pixels.len() * 2);
    for p in pixels {
        out.extend_from_slice(&p.to_le_bytes());
    }
    out
}

/// Encode a map's minimap texture as the hub's `minimap` asset and write it into
/// `asset_dir`, named after the hash of its own bytes like the hub's object path.
///
/// The square texture goes in as it comes out of unitsync, stretched over the
/// map the way `GetMinimap` produced it, and it is not cropped to the map's
/// aspect. The proportions travel beside it as the elmos on the same output
/// (#1629) and the consumer stretches, which is why the class leaves aspect
/// unconstrained. Cropping here would throw away samples for a presentation
/// choice this end cannot make.
///
/// This is the one map class that is lossy: q80 WebP, from the vocabulary rather
/// than from anything spelled here.
fn encode_asset(
    asset_dir: &Path,
    pixels: &[u16],
    side: u32,
    source_archive: &str,
) -> Result<MapOverlayAsset, MapOverlaySkip> {
    use crate::assetencode::{
        encode_variant, map_source_hash, store_asset, EncodeError, EXTRACTED_ORIGIN,
    };

    let texture = RgbImage::from_raw(side, side, expand_rgb565(pixels))
        .ok_or(MapOverlaySkip::EncodeFailed)?;
    let encoded = encode_variant(MINIMAP_VARIANT, &DynamicImage::ImageRgb8(texture)).map_err(
        |e| match e {
            EncodeError::TooLarge { .. } => MapOverlaySkip::TooLarge,
            _ => MapOverlaySkip::EncodeFailed,
        },
    )?;

    let (path, hash) = store_asset(asset_dir, &encoded).map_err(|_| MapOverlaySkip::NotWritten)?;

    Ok(MapOverlayAsset {
        variant: MINIMAP_VARIANT.to_string(),
        origin: EXTRACTED_ORIGIN.to_string(),
        source_archive: source_archive.to_string(),
        path: path.to_string_lossy().into_owned(),
        hash,
        source_hash: map_source_hash(MINIMAP_VARIANT, side, side, &source_bytes(pixels)),
        encode_profile: encoded.encode_profile,
        mime: encoded.mime,
        width: encoded.width,
        height: encoded.height,
        bytes: encoded.bytes.len() as u64,
        // Bounds belong to the height layer. A minimap is already colour.
        min_height: None,
        max_height: None,
    })
}

/// A texture that is one repeated colour, whatever that colour is.
///
/// unitsync returns an entirely black minimap for a map that ships none, and
/// coilbox has always drawn it that way (issue #1658). Stored as the hub's
/// asset it is worse than storing nothing: the hub cannot tell a blank square
/// from a picture, so it draws the square instead of falling back to the
/// placeholder it generates from the map's name.
///
/// The test is one repeated value rather than a darkness threshold, because a
/// night map is dark and is still a picture of a map. A single value carries no
/// information at any exposure, which is the only thing that can be said about a
/// texture without deciding what a map ought to look like.
///
/// Only the minimap is judged this way. A metal map of all zeroes is a map with
/// no metal on it and a type map of one index is ground that is the same
/// everywhere: both are answers a consumer needs, and neither is a missing
/// picture.
fn is_blank(pixels: &[u16]) -> bool {
    match pixels.split_first() {
        Some((first, rest)) => rest.iter().all(|p| p == first),
        None => true,
    }
}

/// The hub's `minimap` asset for one map, from a texture already read at
/// [`ASSET_MINIMAP_MIP`]. Exactly one of the two is set, which is what every
/// asset-producing mode promises.
fn asset_from_pixels(
    asset_dir: &Path,
    pixels: Option<&[u16]>,
    source_archive: &str,
) -> (Option<MapOverlayAsset>, Option<MapOverlaySkip>) {
    let Some(pixels) = pixels else {
        return (None, Some(MapOverlaySkip::NoSource));
    };
    if is_blank(pixels) {
        return (None, Some(MapOverlaySkip::Blank));
    }
    match encode_asset(
        asset_dir,
        pixels,
        mip_side(ASSET_MINIMAP_MIP),
        source_archive,
    ) {
        Ok(a) => (Some(a), None),
        Err(why) => (None, Some(why)),
    }
}

/// The hub's `minimap` asset for one map, in a session the caller has already
/// initialised. The seed walk's entry point, so a whole library's minimaps come
/// off one `Init` (issue #1638).
pub(crate) fn asset_in_session(
    us: &Unitsync,
    map_name: &str,
    asset_dir: &Path,
) -> (Option<MapOverlayAsset>, Option<MapOverlaySkip>) {
    asset_from_pixels(
        asset_dir,
        us.minimap(map_name, ASSET_MINIMAP_MIP).as_deref(),
        &crate::archive::archive_name_for_map(us, map_name),
    )
}

/// The hub's variant names for a map's three overlay layers, which the walk
/// offers beside the minimap. A test below checks these and [`MINIMAP_VARIANT`]
/// are the vocabulary's whole list of map variants.
const OVERLAY_VARIANTS: [&str; 3] = ["overlay:height", "overlay:metal", "overlay:type"];

/// Each overlay layer's identity, or why it has none, by variant.
type OverlayIds = BTreeMap<String, Result<String, MapOverlaySkip>>;

/// What a map's layers came to last time they were read, beside its picture in
/// the thumb cache. `hash` absent is a minimap texture that was one colour.
#[derive(Serialize, Deserialize)]
struct CachedIdentity {
    #[serde(skip_serializing_if = "Option::is_none")]
    hash: Option<String>,
    /// Absent on a record written before the walk offered the overlays, which
    /// reads them on its next survey rather than reading the minimap again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    overlays: Option<OverlayIds>,
}

impl CachedIdentity {
    /// The record of a map whose minimap has the identity `hash`.
    ///
    /// A layer that could not be written says something about the disk and not
    /// about the map, so its record leaves the overlays out and the next survey
    /// reads them again (issue #6838). The other failures repeat.
    fn of(hash: String, overlays: OverlayIds) -> Self {
        let unwritten = overlays
            .values()
            .any(|id| matches!(id, Err(MapOverlaySkip::NotWritten)));
        Self {
            hash: Some(hash),
            overlays: (!unwritten).then_some(overlays),
        }
    }
}

/// Cache file for a map's layer identities: `<cache_dir>/<key>-mmid.json`.
///
/// Mip independent in name only: what it holds is the identity at
/// [`ASSET_MINIMAP_MIP`], which is the one size the hub stores, and no other
/// caller of this walk exists to want another. Distinct from the picture files
/// beside it because `sweep_pictures` bounds those by suffix and this is not a
/// picture.
fn identity_file(cache_dir: Option<&Path>, key: Option<&str>) -> Option<PathBuf> {
    let dir = cache_dir?;
    let key = key?;
    Some(dir.join(format!("{key}-mmid.json")))
}

/// The identity of one map's minimap, read from the texture, and the texture it
/// was read off. The identity is `None` for a texture of one colour.
///
/// The texture comes back with it because the sending pass encodes the same words
/// it hashed. Reading it twice would be two `GetMinimap` calls for one picture.
fn read_minimap(
    us: &Unitsync,
    map_name: &str,
) -> Result<(Option<String>, Vec<u16>), MapMinimapSkip> {
    let pixels = us
        .minimap(map_name, ASSET_MINIMAP_MIP)
        .ok_or(MapMinimapSkip::NoSource)?;
    let side = mip_side(ASSET_MINIMAP_MIP);
    if pixels.len() != (side * side) as usize {
        return Err(MapMinimapSkip::ReadFailed);
    }
    let hash = (!is_blank(&pixels)).then(|| {
        crate::assetencode::map_source_hash(MINIMAP_VARIANT, side, side, &source_bytes(&pixels))
    });
    Ok((hash, pixels))
}

/// One overlay layer's identity, read from the map's infomap without encoding.
fn overlay_identity(
    us: &Unitsync,
    map_name: &str,
    variant: &str,
) -> Result<String, MapOverlaySkip> {
    match variant {
        "overlay:metal" => crate::metalmap::identity_in_session(us, map_name),
        "overlay:type" => crate::typemap::identity_in_session(us, map_name),
        _ => crate::heightmap::identity_in_session(us, map_name),
    }
}

/// One overlay layer encoded as the hub's asset, written into `asset_dir`.
fn overlay_asset(
    us: &Unitsync,
    map_name: &str,
    variant: &str,
    asset_dir: &Path,
) -> Result<MapOverlayAsset, MapOverlaySkip> {
    let (asset, skip) = match variant {
        "overlay:metal" => crate::metalmap::asset_in_session(us, map_name, asset_dir),
        "overlay:type" => crate::typemap::asset_in_session(us, map_name, asset_dir),
        _ => crate::heightmap::asset_in_session(us, map_name, asset_dir),
    };
    asset.ok_or(skip.unwrap_or(MapOverlaySkip::EncodeFailed))
}

/// Every overlay layer's identity for one map.
fn read_overlays(us: &Unitsync, map_name: &str) -> OverlayIds {
    OVERLAY_VARIANTS
        .iter()
        .map(|&variant| (variant.to_string(), overlay_identity(us, map_name, variant)))
        .collect()
}

/// Store what a map's layers came to. An unwritable cache dir costs a re-read
/// next time and nothing else, so nothing here is worth failing over.
fn write_identity(file: Option<PathBuf>, identity: &CachedIdentity) {
    let Some(file) = file else { return };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(identity) {
        let _ = std::fs::write(&file, bytes);
    }
}

/// The identity of one map's minimap and of its overlays, from the cache where
/// they are known and from the map otherwise (issue #2379).
///
/// This is what makes pressing the button a second time bearable. The survey is
/// over the whole library, `GetMinimap` at mip 1 is about 300ms a map, and the
/// height overlay is the largest read the worker makes. The cache key is the
/// archive's file identity, the same one the minimap PNG beside it is keyed on, so
/// a map that has been reinstalled or updated is read again.
///
/// A blank minimap is written down too, and drops the map, overlays and all: what
/// the survey needs to know next time is what this map came to, and "no picture
/// in it" is an answer.
///
/// Only the survey reads this. The sending pass reads the map whatever the cache
/// says, so what it declares to the hub is always over the bytes it encoded, and
/// a stale entry can cost a wasted question but never a wrong `source_hash`.
fn cached_identity(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
) -> Result<(String, OverlayIds), MapMinimapSkip> {
    let key = map_cache_key(us, None, map_name);
    let file = identity_file(cache_dir, key.as_deref());
    let cached = file
        .as_deref()
        .and_then(|f| std::fs::read(f).ok())
        .and_then(|raw| serde_json::from_slice::<CachedIdentity>(&raw).ok())
        // A record from before unwritten layers were left out still names them.
        .map(|held| match held {
            CachedIdentity {
                hash: Some(hash),
                overlays: Some(overlays),
            } => CachedIdentity::of(hash, overlays),
            held => held,
        });
    let (hash, overlays) = match cached {
        Some(CachedIdentity { hash: None, .. }) => return Err(MapMinimapSkip::Blank),
        Some(CachedIdentity {
            hash: Some(hash),
            overlays: Some(overlays),
        }) => return Ok((hash, overlays)),
        Some(CachedIdentity {
            hash: Some(hash),
            overlays: None,
        }) => (hash, read_overlays(us, map_name)),
        None => match read_minimap(us, map_name)?.0 {
            Some(hash) => (hash, read_overlays(us, map_name)),
            None => {
                write_identity(
                    file,
                    &CachedIdentity {
                        hash: None,
                        overlays: None,
                    },
                );
                return Err(MapMinimapSkip::Blank);
            }
        },
    };
    write_identity(file, &CachedIdentity::of(hash.clone(), overlays.clone()));
    Ok((hash, overlays))
}

/// The maps this walk covers, and the ones dropped before any texture is read.
///
/// Sorted and deduped for the reason the catalog walk gives: a map's name is the
/// whole of its key, so two installs answering to one name are one map, and a
/// have check refuses a batch asking about one picture twice.
///
/// A map any loose `.sdd` folder claims is dropped whole (issue #1890).
/// unitsync's map API is keyed on the name from end to end, so a map a working
/// folder also holds may be read out of either archive and nothing here can say
/// which. Sending a picture that might have come out of somebody's working copy
/// is what that closes.
fn maps_to_walk(us: &Unitsync, only: Option<&[String]>) -> (Vec<String>, Vec<MapMinimapSkipped>) {
    let listed: Vec<(i32, String)> = (0..us.map_count())
        .filter_map(|index| us.map_name(index).map(|name| (index, name)))
        .collect();
    let working = crate::archive::maps_in_working_folders(us, &listed);
    choose_maps(listed, &working, only)
}

/// The filter, the sort and the two drops [`maps_to_walk`] applies, without the
/// session it takes to read a name.
fn choose_maps(
    listed: Vec<(i32, String)>,
    working: &std::collections::HashSet<String>,
    only: Option<&[String]>,
) -> (Vec<String>, Vec<MapMinimapSkipped>) {
    let mut names: Vec<String> = listed
        .into_iter()
        .map(|(_, name)| name)
        .filter(|name| only.is_none_or(|only| only.iter().any(|wanted| wanted == name)))
        .collect();
    names.sort();

    let mut kept: Vec<String> = Vec::with_capacity(names.len());
    let mut skipped = Vec::new();
    for name in names {
        let reason = if kept.last() == Some(&name) {
            MapMinimapSkip::DuplicateMap
        } else if working.contains(&name) {
            MapMinimapSkip::WorkingFolder
        } else {
            kept.push(name);
            continue;
        };
        skipped.push(MapMinimapSkipped {
            map_name: name,
            reason,
            variant: None,
        });
    }
    (kept, skipped)
}

/// Every map's minimap identity, and its encoded asset when `asset_dir` is set
/// (issue #2379).
///
/// The batch behind the "Send pictures of your maps" button, and the map side of
/// what `crate::renderkey` does for units: it names a picture without making it,
/// so the hub can be asked which ones it wants before anything is encoded. A
/// library is mostly maps the hub already holds, and an encode it did not need is
/// a WebP pass this machine paid for nobody.
///
/// One `Init` however many maps, like every other batch here. A map that will not
/// read is a skip and not the end of the walk: the rest of the library is still
/// worth offering.
pub fn assets(
    lib: &str,
    only: Option<&[String]>,
    cache_dir: Option<&Path>,
    asset_dir: Option<&Path>,
) -> MapMinimapsOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return MapMinimapsOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    let mut errors = Vec::new();
    if us.init(false, 0) == 0 {
        errors.push("unitsync Init returned 0 (failure); the library looks empty".into());
    }
    errors.extend(us.drain_errors());

    let (wanted, mut skipped) = maps_to_walk(&us, only);
    let _ = us.drain_errors();

    let mut maps = Vec::with_capacity(wanted.len());
    for map_name in wanted {
        let row = one_map(&us, &map_name, cache_dir, asset_dir, &mut skipped);
        // Whatever unitsync said while reading this map belongs to this map, and
        // the next one starts from nothing.
        let _ = us.drain_errors();
        match row {
            Ok(row) => maps.push(row),
            Err(reason) => skipped.push(MapMinimapSkipped {
                map_name,
                reason,
                variant: None,
            }),
        }
    }

    errors.extend(us.drain_errors());
    us.uninit();

    MapMinimapsOutput {
        maps,
        skipped,
        errors,
    }
}

/// One map's row: its identity, its size in elmos, its overlay layers, and the
/// encoded pictures when this pass is the one that sends.
///
/// The extent is read whichever pass this is, because a map that cannot say how
/// big it is has no row on the hub at all: `map_width` and `map_height` are
/// required on a map asset and refused on a unit one. Finding that out in the
/// first pass is what stops the second one encoding a picture that would be
/// turned away.
///
/// An overlay layer that could not be offered goes into `skipped` with its
/// variant, and the map's row carries on without it. A map with no infomap of a
/// kind is ordinary and is not reported. Each failure is reported by the pass that
/// finds it, so a read failure the survey reported is not reported again by the
/// sending pass.
fn one_map(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
    asset_dir: Option<&Path>,
    skipped: &mut Vec<MapMinimapSkipped>,
) -> Result<MapMinimapRow, MapMinimapSkip> {
    let file = identity_file(cache_dir, map_cache_key(us, None, map_name).as_deref());
    let (source_hash, pixels, surveyed) = match asset_dir {
        Some(_) => match read_minimap(us, map_name)? {
            (Some(hash), pixels) => (hash, Some(pixels), None),
            (None, _) => {
                write_identity(
                    file,
                    &CachedIdentity {
                        hash: None,
                        overlays: None,
                    },
                );
                return Err(MapMinimapSkip::Blank);
            }
        },
        None => {
            let (hash, overlays) = cached_identity(us, map_name, cache_dir)?;
            (hash, None, Some(overlays))
        }
    };
    let (width, height) = map_elmos(us, map_name, cache_dir);
    let (Some(map_width), Some(map_height)) = (width, height) else {
        return Err(MapMinimapSkip::NoExtent);
    };
    let source_archive = crate::archive::archive_name_for_map(us, map_name);
    let mut skip_layer = |variant: &str, why: MapOverlaySkip| {
        skipped.push(MapMinimapSkipped {
            map_name: map_name.to_string(),
            reason: why.into(),
            variant: Some(variant.to_string()),
        })
    };
    let (asset, overlays) = match (asset_dir, pixels) {
        (Some(dir), Some(pixels)) => {
            let asset = encode_asset(dir, &pixels, mip_side(ASSET_MINIMAP_MIP), &source_archive)
                .map_err(MapMinimapSkip::from)?;
            let mut ids = OverlayIds::new();
            let mut overlays = Vec::new();
            for variant in OVERLAY_VARIANTS {
                match overlay_asset(us, map_name, variant, dir) {
                    Ok(layer) => {
                        ids.insert(variant.to_string(), Ok(layer.source_hash.clone()));
                        overlays.push(MapLayerRow {
                            variant: variant.to_string(),
                            source_hash: layer.source_hash.clone(),
                            asset: Some(layer),
                        });
                    }
                    Err(why) => {
                        ids.insert(variant.to_string(), Err(why));
                        if found_by_encoding(why) {
                            skip_layer(variant, why);
                        }
                    }
                }
            }
            write_identity(file, &CachedIdentity::of(source_hash.clone(), ids));
            (Some(asset), overlays)
        }
        _ => {
            let mut overlays = Vec::new();
            for (variant, id) in surveyed.unwrap_or_default() {
                match id {
                    Ok(layer_hash) => overlays.push(MapLayerRow {
                        variant,
                        source_hash: layer_hash,
                        asset: None,
                    }),
                    Err(MapOverlaySkip::NoSource) => {}
                    Err(why) => skip_layer(&variant, why),
                }
            }
            (None, overlays)
        }
    };
    Ok(MapMinimapRow {
        map_name: map_name.to_string(),
        source_hash,
        source_archive,
        map_width,
        map_height,
        asset,
        overlays,
    })
}

/// Whether an overlay skip is one only the sending pass can find. The rest are
/// read failures, which the survey has already reported for the same map.
fn found_by_encoding(why: MapOverlaySkip) -> bool {
    matches!(
        why,
        MapOverlaySkip::EncodeFailed | MapOverlaySkip::TooLarge | MapOverlaySkip::NotWritten
    )
}

/// Report a failure that stopped the walk running at all, in the walk's own
/// shape.
pub fn emit_assets_error(msg: String) {
    let out = MapMinimapsOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// A map's size in elmos, from the same `<key>-dims.json` the thumbnail pass
/// writes, so a library that has drawn its map grid once pays nothing (issue
/// #1629). A miss costs the 86ms `GetInfoMapSize` the batch pays.
pub(crate) fn map_elmos(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
) -> (Option<u32>, Option<u32>) {
    let key = map_cache_key(us, None, map_name);
    dims_elmos(cached_dims(dims_file(cache_dir, key.as_deref()), || {
        us.map_dimensions(map_name)
    }))
}

/// Render `map_name`'s minimap at `mip` to a PNG data URL (standalone session).
///
/// `asset_dir` `Some` additionally stores the mip 1 texture as the hub's
/// `minimap` asset, whatever `mip` the display render was asked for. Off by
/// default: coilbox draws mip 0 and mip 3, so encoding a third size for nobody
/// is a second `GetMinimap` per map with no reader.
pub fn render(
    lib: &str,
    map_name: &str,
    mip: i32,
    cache_dir: Option<&Path>,
    asset_dir: Option<&Path>,
) -> MinimapOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return MinimapOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    render_with(&us, map_name, mip, cache_dir, asset_dir)
}

/// [`render`] against a library that is already loaded, which is the seam the
/// tests use to count what a hit asks unitsync for.
fn render_with(
    us: &Unitsync,
    map_name: &str,
    mip: i32,
    cache_dir: Option<&Path>,
    asset_dir: Option<&Path>,
) -> MinimapOutput {
    us.init(false, 0);
    let _ = us.drain_errors();
    let key = map_cache_key(us, None, map_name);
    let file = cache_file(cache_dir, key.as_deref(), mip);

    // The asset's own read, at its own mip. Only an asset run pays for it, and
    // when the display was asked for the same mip the two share the one read
    // rather than opening the map archive twice.
    let asset_pixels = match asset_dir {
        Some(_) => us.minimap(map_name, ASSET_MINIMAP_MIP),
        None => None,
    };
    let (asset, asset_skipped) = match asset_dir {
        None => (None, None),
        Some(dir) => asset_from_pixels(
            dir,
            asset_pixels.as_deref(),
            &crate::archive::archive_name_for_map(us, map_name),
        ),
    };

    let shared = asset_pixels.as_deref().filter(|_| mip == ASSET_MINIMAP_MIP);
    let result = render_one(us, map_name, mip, file.clone(), shared);
    sweep_pictures(cache_dir, file.as_slice());

    let detail_at = detail_file(cache_dir, key.as_deref());
    let held = detail_at.as_deref().and_then(read_detail);
    let (detail, mounted) = match held {
        Some(detail) => (detail, false),
        None => read_detail_from(us, map_name, cache_dir),
    };

    let errors = us.drain_errors();
    // Only a read that answered is kept, so a failure is read again next time.
    if mounted && errors.is_empty() && detail.width_elmos.is_some() && detail.height_elmos.is_some()
    {
        write_detail(detail_at.as_deref(), &detail);
    }
    us.uninit();
    let base = MinimapOutput {
        asset,
        asset_skipped,
        ..detail.into_output()
    };
    match result {
        Ok((image, side)) => MinimapOutput {
            file: image.file,
            data_url: image.data_url,
            side: Some(side),
            errors,
            ..base
        },
        Err(e) => MinimapOutput {
            errors: std::iter::once(e).chain(errors).collect(),
            ..base
        },
    }
}

/// The progress line for one finished thumbnail: a whole JSON object with the
/// thumbnail under `progress`, which is how the reader tells it from the final
/// result (the same shape `convert3do` reports in).
fn progress_line(thumbnail: &Thumbnail) -> Option<String> {
    serde_json::to_string(&serde_json::json!({ "progress": thumbnail })).ok()
}

/// Render a small thumbnail for every map in one `Init` session. Each one is
/// also printed as a progress line the moment it is done, so a caller that reads
/// the worker's output as it arrives can show it before the last map is drawn
/// (issue #6293). The returned output still holds all of them.
pub fn render_all(lib: &str, mip: i32, cache_dir: Option<&Path>) -> ThumbnailsOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return ThumbnailsOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let mut errors = us.drain_errors();

    let mut thumbnails = Vec::new();
    // Every thumbnail this call answers with, which is the whole of a map list
    // and therefore the whole of what a page of it draws. None of them is a
    // candidate for the sweep below (issue #1550).
    let mut rendered = Vec::new();
    for i in 0..us.map_count() {
        let Some(name) = us.map_name(i) else {
            continue;
        };
        let key = map_cache_key(&us, Some(i), &name);
        let file = cache_file(cache_dir, key.as_deref(), mip);
        if let Some(f) = &file {
            rendered.push(f.clone());
        }
        match render_one(&us, &name, mip, file, None) {
            Ok((image, _)) => {
                let dims_errors = std::cell::RefCell::new(Vec::new());
                let dims = dims_or_marker(
                    dims_file(cache_dir, key.as_deref()),
                    cache_dir
                        .zip(key.as_deref())
                        .map(|(dir, key)| cached::dims_none_file(dir, key)),
                    || us.map_dimensions(&name),
                    || {
                        *dims_errors.borrow_mut() = us.drain_errors();
                        dims_errors.borrow().is_empty()
                    },
                );
                errors.extend(
                    dims_errors
                        .into_inner()
                        .into_iter()
                        .map(|e| format!("{name}: {e}")),
                );
                let (width_elmos, height_elmos) = dims_elmos(dims);
                let thumbnail = Thumbnail {
                    name,
                    file: image.file,
                    data_url: image.data_url,
                    width: dims.map(|(w, _)| w),
                    height: dims.map(|(_, h)| h),
                    width_elmos,
                    height_elmos,
                };
                if let Some(line) = progress_line(&thumbnail) {
                    crate::out::progress(&line);
                }
                thumbnails.push(thumbnail);
            }
            Err(e) => errors.push(format!("{name}: {e}")),
        }
    }
    errors.extend(us.drain_errors());
    us.uninit();
    sweep_pictures(cache_dir, &rendered);

    ThumbnailsOutput { thumbnails, errors }
}

/// Render one map's minimap to `(image, side)` using an already-initialised
/// session. The caller owns the `Init`/`UnInit` lifecycle. `cache_file`, when set,
/// serves a previously-encoded PNG and skips the render entirely.
///
/// `pixels` is an already-read texture at this same `mip`, which the asset path
/// has when the two were asked for the same size. `None` reads one, and only on
/// a cache miss.
fn render_one(
    us: &Unitsync,
    map_name: &str,
    mip: i32,
    cache_file: Option<PathBuf>,
    pixels: Option<&[u16]>,
) -> Result<(RenderedImage, u32), String> {
    let side = mip_side(mip);
    let (png, on_disk) = coilbox_thumb_cache::cached_at(cache_file, || {
        let read;
        let pixels = match pixels {
            Some(p) => p,
            None => {
                read = us
                    .minimap(map_name, mip)
                    .ok_or_else(|| "no minimap available".to_string())?;
                &read
            }
        };
        if pixels.len() != (side * side) as usize {
            return Err(format!(
                "unexpected minimap size: got {} px, expected {}",
                pixels.len(),
                side * side
            ));
        }
        pixels_to_png(pixels, side)
    })?;
    Ok((rendered_image(&png, PNG_MIME, on_disk), side))
}

/// Expand an RGB565 buffer to 8 bit RGB triples, by shifting each channel up to
/// the top of its byte. Shared by the display PNG and the hub's asset so the two
/// cannot drift into different colours for the same map.
fn expand_rgb565(pixels: &[u16]) -> Vec<u8> {
    let mut rgb = Vec::with_capacity(pixels.len() * 3);
    for &p in pixels {
        rgb.push((((p >> 11) & 0x1f) << 3) as u8);
        rgb.push((((p >> 5) & 0x3f) << 2) as u8);
        rgb.push(((p & 0x1f) << 3) as u8);
    }
    rgb
}

/// Convert an RGB565 square buffer to PNG bytes.
fn pixels_to_png(pixels: &[u16], side: u32) -> Result<Vec<u8>, String> {
    let img = RgbImage::from_raw(side, side, expand_rgb565(pixels))
        .ok_or("failed to build minimap image")?;
    let mut png = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(img)
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|e| format!("failed to encode minimap PNG: {e}"))?;
    Ok(png.into_inner())
}

/// The type a rendered picture's `data:` URL declares. Every render here is PNG
/// but the height picture, which is WebP (issue #1730).
pub(crate) const PNG_MIME: &str = "image/png";
pub(crate) const WEBP_MIME: &str = "image/webp";

/// Wrap picture bytes in a base64 `data:` URL of the type they are.
fn to_data_url(bytes: &[u8], mime: &str) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}

/// How a rendered picture reaches the frontend: the cache file name the webview
/// fetches over `coilbox://unitsyncthumb/`, or the base64 fallback.
#[derive(Default)]
pub(crate) struct RenderedImage {
    pub file: Option<String>,
    pub data_url: Option<String>,
}

/// Describe a render by its cache file when the bytes are on disk, else inline
/// them. Only one of the two is ever set, so the normal case puts a short name on
/// the bridge instead of a megabyte of base64.
pub(crate) fn rendered_image(bytes: &[u8], mime: &str, on_disk: Option<PathBuf>) -> RenderedImage {
    match on_disk.as_deref().and_then(Path::file_name) {
        Some(name) => RenderedImage {
            file: Some(name.to_string_lossy().into_owned()),
            data_url: None,
        },
        None => RenderedImage {
            file: None,
            data_url: Some(to_data_url(bytes, mime)),
        },
    }
}

/// Print a minimap error envelope to stdout (used on panic).
pub fn emit_error(msg: String) {
    let out = MinimapOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assetencode::{map_source_hash, sha256_hex};
    use std::cell::Cell;

    /// A map archive's own versioned name, which is what `asset_in_session`
    /// resolves and hands the encoder.
    const ARCHIVE: &str = "Mediterraneum V1";

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-minimap-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    /// An RGB565 texture with the shape a minimap has: large smooth regions a
    /// lossy pass reproduces well, and hard coastlines it has to work at.
    fn texture(side: u32) -> Vec<u16> {
        (0..side * side)
            .map(|i| {
                let (x, y) = (i % side, i / side);
                // Land in blocks tens of pixels across, the scale terrain comes
                // in on a minimap, rather than per-pixel noise no map has.
                let land = ((x / 37) * 7 + (y / 41) * 13) % 5 > 1;
                if land {
                    let r = (x * 31 / side.max(1)) as u16;
                    let g = 20 + (y * 20 / side.max(1)) as u16;
                    (r << 11) | (g << 5) | 4
                } else {
                    // Water: near-constant deep blue, the easiest thing to encode.
                    2 << 11 | (6 << 5) | 21
                }
            })
            .collect()
    }

    /// Mean absolute channel error between the stored asset and the texture that
    /// went in, in 0..255 units. The class is lossy, so the test is that the
    /// picture is the map rather than that the bytes match.
    fn channel_error(decoded: &[u8], pixels: &[u16]) -> f64 {
        let want = expand_rgb565(pixels);
        assert_eq!(decoded.len(), want.len());
        let total: u64 = decoded
            .iter()
            .zip(&want)
            .map(|(a, b)| u64::from(a.abs_diff(*b)))
            .sum();
        total as f64 / want.len() as f64
    }

    #[test]
    fn a_finished_thumbnail_is_one_progress_line_carrying_its_name_and_file() {
        let line = progress_line(&Thumbnail {
            name: "Tumult".into(),
            file: Some("tumult-3.png".into()),
            data_url: None,
            width: Some(16),
            height: Some(8),
            width_elmos: Some(8192),
            height_elmos: Some(4096),
        })
        .expect("a thumbnail serialises");
        assert!(!line.contains('\n'), "one line per thumbnail: {line}");
        let value: serde_json::Value = serde_json::from_str(&line).expect("a JSON object");
        let object = value.as_object().expect("an object");
        assert_eq!(
            object.len(),
            1,
            "only the progress key, so it is not a result"
        );
        let progress = &value["progress"];
        assert_eq!(progress["name"], "Tumult");
        assert_eq!(progress["file"], "tumult-3.png");
        assert_eq!(progress["widthElmos"], 8192);
        assert!(progress.get("dataUrl").is_none());
    }

    /// The size the hub takes, checked against the vocabulary rather than
    /// against the shift arithmetic on its own. Mip 1 is only the right level
    /// because it lands on the class's edge cap.
    #[test]
    fn the_asset_mip_is_the_size_the_hub_caps_a_minimap_at() {
        assert_eq!(mip_side(ASSET_MINIMAP_MIP), 512);
        let class = coilbox_assets::class_for_variant(MINIMAP_VARIANT).expect("minimap class");
        assert_eq!(class.max_edge_px, Some(mip_side(ASSET_MINIMAP_MIP)));
        // And it is neither of the sizes coilbox itself draws.
        assert_eq!(mip_side(0), 1024);
        assert_eq!(mip_side(3), 128);
    }

    #[test]
    fn writes_the_asset_as_a_file_named_after_its_own_bytes() {
        let dir = temp_dir("asset-write");
        let asset = encode_asset(&dir, &texture(512), 512, ARCHIVE).expect("encode");
        let on_disk = std::fs::read(&asset.path).expect("asset file written");

        assert_eq!(
            asset.path,
            dir.join(format!("{}.webp", asset.hash)).to_string_lossy()
        );
        assert_eq!(asset.hash, sha256_hex(&on_disk));
        assert_eq!(asset.bytes, on_disk.len() as u64);
        assert_eq!(asset.mime, "image/webp");
        assert_eq!(asset.encode_profile, "webp-q80-512");
        assert_eq!(asset.variant, "minimap");
        assert_eq!((asset.width, asset.height), (512, 512));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The stored bytes are the map, not noise, and they really did lose
    /// something: this is the one map class that is lossy, so an exact round trip
    /// would mean the profile was not applied.
    #[test]
    fn the_stored_asset_is_the_map_and_is_lossy() {
        let dir = temp_dir("asset-roundtrip");
        let pixels = texture(512);
        let asset = encode_asset(&dir, &pixels, 512, ARCHIVE).expect("encode");

        let on_disk = std::fs::read(&asset.path).expect("asset file written");
        let decoded = webp::Decoder::new(&on_disk).decode().expect("decode webp");
        assert_eq!((decoded.width(), decoded.height()), (512, 512));
        assert!(
            !decoded.is_alpha(),
            "an opaque texture gained a alpha plane"
        );

        let error = channel_error(&decoded, &pixels);
        assert!(error < 8.0, "stored picture is not the map: error {error}");
        assert!(error > 0.0, "q80 was exact, so nothing lossy happened");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The square texture is stored as unitsync produced it. The map's real
    /// proportions ride beside it as elmos, and cropping to them here would
    /// throw away samples for a presentation choice the consumer makes.
    #[test]
    fn stores_the_square_texture_rather_than_the_maps_shape() {
        let dir = temp_dir("asset-square");
        let asset = encode_asset(&dir, &texture(512), 512, ARCHIVE).expect("encode");
        assert_eq!(asset.width, asset.height);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The have check compares on `source_hash`, so it has to be the texture and
    /// not the encode. Hashing the WebP there would report every map as changed
    /// the first time libwebp moved.
    #[test]
    fn identity_is_the_texture_and_the_path_is_the_encoded_bytes() {
        let dir = temp_dir("asset-hashes");
        let pixels = texture(512);
        let asset = encode_asset(&dir, &pixels, 512, ARCHIVE).expect("encode");
        assert_eq!(
            asset.source_hash,
            map_source_hash(MINIMAP_VARIANT, 512, 512, &source_bytes(&pixels))
        );
        assert_ne!(asset.source_hash, asset.hash);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `source_hash` has to be the same on every architecture coilbox builds
    /// for, so the words are serialised rather than reinterpreted.
    #[test]
    fn hashes_the_texture_in_a_fixed_byte_order() {
        assert_eq!(
            source_bytes(&[0x0000, 0x1234, 0xffff]),
            vec![0x00, 0x00, 0x34, 0x12, 0xff, 0xff]
        );
    }

    /// The mip is part of the identity twice over now: the texture differs, and
    /// since #1660 the side it was read at is in the frame as well, so the level
    /// is stated rather than left to be inferred from the word count.
    #[test]
    fn the_same_map_at_another_mip_is_a_different_identity() {
        let side_one = mip_side(ASSET_MINIMAP_MIP);
        let side_zero = mip_side(0);
        let one = map_source_hash(
            MINIMAP_VARIANT,
            side_one,
            side_one,
            &source_bytes(&texture(side_one)),
        );
        let zero = map_source_hash(
            MINIMAP_VARIANT,
            side_zero,
            side_zero,
            &source_bytes(&texture(side_zero)),
        );
        assert_ne!(one, zero);

        // And the same words at two sides are two identities, which the word
        // count alone could not say.
        let flat = source_bytes(&vec![0u16; 64 * 64]);
        assert_ne!(
            map_source_hash(MINIMAP_VARIANT, 64, 64, &flat),
            map_source_hash(MINIMAP_VARIANT, 32, 128, &flat)
        );
    }

    /// The variant is the hub's own string and the vocabulary holds the list, so
    /// a typo here would be an upload the hub refuses rather than a build error.
    #[test]
    fn names_a_variant_the_hub_stores() {
        assert!(coilbox_assets::vocabulary()
            .map_variants
            .iter()
            .any(|v| v == MINIMAP_VARIANT));
    }

    /// The picture walk offers every map variant the hub keeps, so a map sent
    /// from coilbox has the same layers as a seeded one.
    #[test]
    fn the_walk_offers_every_map_variant_the_hub_keeps() {
        let mut walked: Vec<&str> = OVERLAY_VARIANTS.to_vec();
        walked.push(MINIMAP_VARIANT);
        walked.sort();
        let mut kept: Vec<&str> = coilbox_assets::vocabulary()
            .map_variants
            .iter()
            .map(String::as_str)
            .collect();
        kept.sort();
        assert_eq!(walked, kept);
    }

    /// The asset is square and the map is not, so what the consumer needs to
    /// stretch it back is in the same output rather than a second call away
    /// (issue #1629).
    #[test]
    fn the_size_in_elmos_travels_in_the_same_output_as_the_asset() {
        let dir = temp_dir("asset-elmos");
        let out = MinimapOutput {
            width_elmos: Some(8192),
            height_elmos: Some(6144),
            asset: Some(encode_asset(&dir, &texture(512), 512, ARCHIVE).expect("encode")),
            ..Default::default()
        };
        let json: serde_json::Value = serde_json::to_value(&out).expect("serialize");
        assert_eq!(json["widthElmos"], 8192);
        assert_eq!(json["heightElmos"], 6144);
        assert_eq!(json["asset"]["variant"], "minimap");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The display PNG and the asset expand the same words the same way, so a
    /// map cannot come out one colour on the page and another in the hub.
    #[test]
    fn the_picture_and_the_asset_expand_the_texture_the_same_way() {
        let pixels = texture(8);
        let png = pixels_to_png(&pixels, 8).expect("encode");
        let decoded = image::load_from_memory(&png).expect("decode").to_rgb8();
        assert_eq!(decoded.as_raw().as_slice(), expand_rgb565(&pixels));
    }

    /// Issue #1658: Hex Farm 8's minimap comes back entirely black, and one
    /// black square in the hub outranks the placeholder a consumer would draw
    /// from the map's name.
    #[test]
    fn a_texture_of_one_colour_is_skipped_rather_than_stored() {
        let dir = temp_dir("asset-blank");
        let black = vec![0u16; 512 * 512];
        let (asset, skipped) = asset_from_pixels(&dir, Some(&black), ARCHIVE);
        assert!(asset.is_none());
        assert_eq!(skipped, Some(MapOverlaySkip::Blank));
        assert!(!dir.exists(), "wrote a blank square as a map's picture");

        // Not a darkness test: a map that is all one colour of anything is the
        // same non-picture, and a map with any variation in it is a picture.
        let white = vec![0xffffu16; 64];
        assert_eq!(
            asset_from_pixels(&dir, Some(&white), ARCHIVE).1,
            Some(MapOverlaySkip::Blank)
        );
        assert!(is_blank(&[]));
        assert!(!is_blank(&[0, 0, 1]));
    }

    /// A dark map is still a map. The check has to survive one that a
    /// brightness threshold would have thrown away.
    #[test]
    fn a_dark_texture_with_detail_in_it_is_still_stored() {
        let dir = temp_dir("asset-dark");
        let night: Vec<u16> = (0..512 * 512).map(|i| u16::from(i % 3 == 0)).collect();
        assert!(!is_blank(&night));
        let (asset, skipped) = asset_from_pixels(&dir, Some(&night), ARCHIVE);
        assert!(skipped.is_none());
        assert_eq!(asset.expect("asset").variant, "minimap");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_map_with_no_texture_at_all_says_so() {
        let dir = temp_dir("asset-nosource");
        let (asset, skipped) = asset_from_pixels(&dir, None, ARCHIVE);
        assert!(asset.is_none());
        assert_eq!(skipped, Some(MapOverlaySkip::NoSource));
    }

    #[test]
    fn cached_dims_computes_once_then_serves_the_cache() {
        let dir = temp_dir("dims-hit");
        let file = dims_file(Some(dir.as_path()), Some("abc"));
        let calls = Cell::new(0);
        let compute = || {
            calls.set(calls.get() + 1);
            Some((384, 256))
        };

        assert_eq!(cached_dims(file.clone(), compute), Some((384, 256)));
        assert_eq!(calls.get(), 1);

        // Second read must not run the expensive call again.
        assert_eq!(cached_dims(file, compute), Some((384, 256)));
        assert_eq!(calls.get(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_map_with_no_proportions_is_marked_so_it_is_not_asked_again() {
        let dir = temp_dir("dims-marker");
        let file = dims_file(Some(dir.as_path()), Some("abc"));
        let none = Some(cached::dims_none_file(&dir, "abc"));
        let calls = Cell::new(0);
        let compute = || {
            calls.set(calls.get() + 1);
            None
        };

        assert_eq!(
            dims_or_marker(file.clone(), none.clone(), compute, || true),
            None
        );
        assert_eq!(calls.get(), 1);
        assert!(none.as_deref().unwrap().exists());
        // The second walk trusts the marker and reads nothing.
        assert_eq!(dims_or_marker(file, none, compute, || true), None);
        assert_eq!(calls.get(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_that_raised_errors_leaves_no_marker() {
        let dir = temp_dir("dims-marker-errors");
        let file = dims_file(Some(dir.as_path()), Some("abc"));
        let none = Some(cached::dims_none_file(&dir, "abc"));
        assert_eq!(dims_or_marker(file, none.clone(), || None, || false), None);
        assert!(!none.as_deref().unwrap().exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cached_dims_recomputes_when_there_is_no_cache_file() {
        let calls = Cell::new(0);
        let compute = || {
            calls.set(calls.get() + 1);
            Some((512, 512))
        };
        assert_eq!(cached_dims(None, compute), Some((512, 512)));
        assert_eq!(cached_dims(None, compute), Some((512, 512)));
        assert_eq!(calls.get(), 2);
    }

    #[test]
    fn cached_dims_recomputes_when_the_entry_is_unreadable() {
        let dir = temp_dir("dims-corrupt");
        let file = dims_file(Some(dir.as_path()), Some("abc")).expect("cache file");
        std::fs::create_dir_all(&dir).expect("create cache dir");
        std::fs::write(&file, b"not json").expect("write corrupt entry");

        let calls = Cell::new(0);
        let got = cached_dims(Some(file), || {
            calls.set(calls.get() + 1);
            Some((128, 64))
        });
        assert_eq!(got, Some((128, 64)));
        assert_eq!(calls.get(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_map_without_dimensions_is_not_cached() {
        let dir = temp_dir("dims-none");
        let file = dims_file(Some(dir.as_path()), Some("abc")).expect("cache file");
        assert_eq!(cached_dims(Some(file.clone()), || None), None);
        assert!(!file.exists(), "a failed read must not be cached");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn dims_and_png_cache_files_never_collide() {
        let dir = temp_dir("dims-collide");
        let png = cache_file(Some(dir.as_path()), Some("abc"), 3);
        let dims = dims_file(Some(dir.as_path()), Some("abc"));
        assert_ne!(png, dims);
    }

    /// The proportions the cache holds are metal infomap samples, and the size
    /// carried beside the minimap is elmos, so this is where the two are told
    /// apart (issue #1629). Comet Catcher Remake 1.8 is 512 by 384 samples on
    /// this machine's library, and BAR publishes it as 16 by 12, which is
    /// 8192 by 6144 elmos.
    #[test]
    fn a_maps_size_in_elmos_comes_off_its_cached_metal_samples() {
        assert_eq!(dims_elmos(Some((512, 384))), (Some(8192), Some(6144)));
    }

    #[test]
    fn a_map_with_no_proportions_reports_no_size() {
        assert_eq!(dims_elmos(None), (None, None));
    }

    /// The picture budget is a set of suffixes, so a minimap that stopped being
    /// named one would quietly stop being bounded (issue #1550), and the
    /// proportions beside it must stay out of a budget measured in pictures.
    #[test]
    fn the_picture_sweep_covers_a_minimap_and_not_its_proportions() {
        let dir = temp_dir("sweep-scope");
        let png = cache_file(Some(dir.as_path()), Some("abc"), 3).expect("cache file");
        let dims = dims_file(Some(dir.as_path()), Some("abc")).expect("dims file");
        let identity = identity_file(Some(dir.as_path()), Some("abc")).expect("identity file");
        assert!(is_swept_picture(&png));
        assert!(!is_swept_picture(&dims));
        assert!(!is_swept_picture(&identity));
        // And the three never write over each other.
        assert_ne!(identity, dims);
        assert_ne!(Some(identity), png.parent().map(|_| dims.clone()));
    }

    /// The map's name is the whole of a map asset's key, so two installs
    /// answering to one name are one map here. A have check refuses a batch
    /// asking about one picture twice, so a duplicate that reached it would take
    /// the whole library's survey down with it.
    #[test]
    fn the_walk_asks_about_one_map_once() {
        let listed = vec![
            (0, "Comet Catcher Remake 1.8".to_string()),
            (1, "AcidicQuarry 5.17".to_string()),
            (2, "Comet Catcher Remake 1.8".to_string()),
        ];
        let (kept, skipped) = choose_maps(listed, &Default::default(), None);

        assert_eq!(kept, ["AcidicQuarry 5.17", "Comet Catcher Remake 1.8"]);
        assert_eq!(skipped.len(), 1);
        assert_eq!(skipped[0].map_name, "Comet Catcher Remake 1.8");
        assert_eq!(skipped[0].reason, MapMinimapSkip::DuplicateMap);
    }

    /// Issue #1890: a map a loose `.sdd` folder holds is somebody's working copy,
    /// and unitsync's map API is keyed on the name, so a picture read under that
    /// name might have come out of either archive.
    #[test]
    fn a_map_a_working_folder_holds_is_not_offered() {
        let listed = vec![
            (0, "AcidicQuarry 5.17".to_string()),
            (1, "Mediterraneum V1".to_string()),
        ];
        let working = ["AcidicQuarry 5.17".to_string()].into_iter().collect();
        let (kept, skipped) = choose_maps(listed, &working, None);

        assert_eq!(kept, ["Mediterraneum V1"]);
        assert_eq!(skipped[0].reason, MapMinimapSkip::WorkingFolder);
    }

    /// The sending pass is given the maps the hub asked for, which is what stops
    /// it encoding the whole library to send a handful.
    #[test]
    fn the_second_pass_walks_only_the_maps_it_was_named() {
        let listed = vec![
            (0, "AcidicQuarry 5.17".to_string()),
            (1, "Mediterraneum V1".to_string()),
            (2, "Comet Catcher Remake 1.8".to_string()),
        ];
        let only = ["Mediterraneum V1".to_string()];
        let (kept, skipped) = choose_maps(listed, &Default::default(), Some(&only));

        assert_eq!(kept, ["Mediterraneum V1"]);
        assert!(skipped.is_empty(), "a map nobody asked about is not a skip");
    }

    /// The survey is the expensive half and it is over the whole library, so what
    /// it costs on a second press is what decides whether pressing again is
    /// bearable. 120 maps was 37 seconds of `GetMinimap` on this machine.
    #[test]
    fn a_maps_identity_is_written_down_and_read_back() {
        let dir = temp_dir("identity-cache");
        let file = identity_file(Some(dir.as_path()), Some("abc")).expect("identity file");
        write_identity(
            Some(file.clone()),
            &CachedIdentity {
                hash: Some("deadbeef".into()),
                overlays: None,
            },
        );

        let raw = std::fs::read(&file).expect("identity written");
        let back: CachedIdentity = serde_json::from_slice(&raw).expect("identity parses");
        assert_eq!(back.hash.as_deref(), Some("deadbeef"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A map with no picture in it is an answer worth keeping, not a miss. Left
    /// out of the cache, every survey would decode the same blank texture again.
    #[test]
    fn a_blank_map_is_remembered_as_blank() {
        let dir = temp_dir("identity-blank");
        let file = identity_file(Some(dir.as_path()), Some("abc")).expect("identity file");
        write_identity(
            Some(file.clone()),
            &CachedIdentity {
                hash: None,
                overlays: None,
            },
        );

        let raw = std::fs::read(&file).expect("identity written");
        let back: CachedIdentity = serde_json::from_slice(&raw).expect("identity parses");
        assert_eq!(back.hash, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// What the survey remembers has to be the string the sending pass will
    /// declare, or the hub is being asked about one picture and offered another.
    #[test]
    fn the_remembered_identity_is_the_one_the_encoder_puts_on_the_asset() {
        let dir = temp_dir("identity-agrees");
        let pixels = texture(512);
        let asset = encode_asset(&dir, &pixels, 512, ARCHIVE).expect("encode");
        let surveyed = map_source_hash(MINIMAP_VARIANT, 512, 512, &source_bytes(&pixels));

        assert_eq!(asset.source_hash, surveyed);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A record written before the walk offered overlays still reads, and says
    /// it has none, which is what sends the next survey to read them.
    #[test]
    fn a_record_from_before_the_overlays_reads_as_having_none() {
        let back: CachedIdentity =
            serde_json::from_slice(br#"{"hash":"deadbeef"}"#).expect("identity parses");
        assert_eq!(back.hash.as_deref(), Some("deadbeef"));
        assert!(back.overlays.is_none());
    }

    // ---- the overlay layers in the picture walk

    /// The survey names the height layer without encoding it, under the hash the
    /// sending pass then declares. The stub map's metal read fails, which is
    /// reported against that layer, and it has no type map, which is not.
    #[test]
    fn the_survey_names_each_overlay_the_sending_pass_encodes() {
        let (us, cache) = stub_session("overlay-survey");
        let mut skipped = Vec::new();
        let row = one_map(&us, World::MAP, Some(&cache), None, &mut skipped).expect("a row");

        let layers: Vec<&str> = row.overlays.iter().map(|l| l.variant.as_str()).collect();
        assert_eq!(layers, ["overlay:height"]);
        assert!(row.overlays[0].asset.is_none());
        assert_eq!(skipped.len(), 1, "{skipped:?}");
        assert_eq!(skipped[0].variant.as_deref(), Some("overlay:metal"));
        assert_eq!(skipped[0].reason, MapMinimapSkip::ReadFailed);

        let assets = cache.parent().unwrap().join("assets");
        let mut sent_skips = Vec::new();
        let sent = one_map(
            &us,
            World::MAP,
            Some(&cache),
            Some(&assets),
            &mut sent_skips,
        )
        .expect("a row");
        assert!(
            sent_skips.is_empty(),
            "the survey already said: {sent_skips:?}"
        );
        let height = sent
            .overlays
            .iter()
            .find(|l| l.variant == "overlay:height")
            .and_then(|l| l.asset.as_ref())
            .expect("a height asset");
        assert_eq!(height.source_hash, row.overlays[0].source_hash);
        assert!(height.min_height.is_some() && height.max_height.is_some());
        assert!(sent.asset.is_some(), "the minimap is still encoded");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// A second survey over an unchanged map reads its layers out of the cache
    /// rather than out of the map.
    #[test]
    fn a_second_survey_reads_no_infomaps() {
        let (us, cache) = stub_session("overlay-cache");
        let first = one_map(&us, World::MAP, Some(&cache), None, &mut Vec::new()).expect("a row");
        let reads = calls("GetInfoMap");
        assert!(reads > 0, "the first survey read the layers");

        let second = one_map(&us, World::MAP, Some(&cache), None, &mut Vec::new()).expect("a row");
        assert_eq!(calls("GetInfoMap"), reads, "a hit read an infomap again");
        assert_eq!(calls("GetMinimap"), 1, "a hit decoded the texture again");
        assert_eq!(
            first.overlays[0].source_hash,
            second.overlays[0].source_hash
        );
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// A layer the disk had no room for is offered again on the next press of the
    /// button. A folder in the picture's place stands in for the full disk.
    #[test]
    fn a_layer_that_could_not_be_written_is_offered_again() {
        let (us, cache) = stub_session("overlay-unwritten");
        let assets = cache.parent().unwrap().join("assets");
        let send = |skipped: &mut Vec<MapMinimapSkipped>| {
            one_map(&us, World::MAP, Some(&cache), Some(&assets), skipped).expect("a row")
        };
        let height = send(&mut Vec::new()).overlays[0]
            .asset
            .as_ref()
            .expect("a height asset")
            .path
            .clone();
        std::fs::remove_file(&height).expect("remove");
        std::fs::create_dir_all(Path::new(&height).join("inside")).expect("in the way");

        let mut skipped = Vec::new();
        let row = send(&mut skipped);
        assert!(row.asset.is_some(), "the minimap is still sent");
        assert!(row.overlays.is_empty());
        assert_eq!(skipped.len(), 1, "{skipped:?}");
        assert_eq!(skipped[0].reason, MapMinimapSkip::NotWritten);

        let survey = one_map(&us, World::MAP, Some(&cache), None, &mut Vec::new()).expect("a row");
        let layers: Vec<&str> = survey.overlays.iter().map(|l| l.variant.as_str()).collect();
        assert_eq!(layers, ["overlay:height"]);
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// Records from before this was mended name the layer as unwritten, and must
    /// not hold it back until the map changes.
    #[test]
    fn an_older_record_of_an_unwritten_layer_is_read_again() {
        let (us, cache) = stub_session("overlay-older");
        one_map(&us, World::MAP, Some(&cache), None, &mut Vec::new()).expect("a row");
        let key = map_cache_key(&us, None, World::MAP);
        let file = identity_file(Some(&cache), key.as_deref()).expect("a record");
        let mut held: CachedIdentity =
            serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        held.overlays.as_mut().unwrap().insert(
            "overlay:height".to_string(),
            Err(MapOverlaySkip::NotWritten),
        );
        std::fs::write(&file, serde_json::to_vec(&held).unwrap()).unwrap();

        let survey = one_map(&us, World::MAP, Some(&cache), None, &mut Vec::new()).expect("a row");
        assert_eq!(survey.overlays.len(), 1);
        assert_eq!(survey.overlays[0].variant, "overlay:height");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// A failure that would only repeat is kept, so the map is not read for it on
    /// every survey.
    #[test]
    fn only_an_unwritten_layer_is_left_out_of_the_record() {
        let record = |why| {
            let ids = OverlayIds::from([
                ("overlay:height".to_string(), Err(why)),
                ("overlay:metal".to_string(), Ok("abc".to_string())),
            ]);
            CachedIdentity::of("hash".to_string(), ids).overlays
        };
        assert!(record(MapOverlaySkip::NotWritten).is_none());
        for why in [
            MapOverlaySkip::TooLarge,
            MapOverlaySkip::EncodeFailed,
            MapOverlaySkip::ReadFailed,
            MapOverlaySkip::NoSource,
        ] {
            assert!(record(why).is_some());
        }
    }

    // ---- a cached read mounts nothing (issue #3724)

    use crate::ffi::stub::{calls, install, World};

    /// A stand-in library holding one map, whose archive and cache live under a
    /// fresh directory.
    fn stub_session(tag: &str) -> (Unitsync, PathBuf) {
        let dir = temp_dir(tag);
        install(World::with_map(&dir.join("maps")));
        (Unitsync::stub(), dir.join("cache"))
    }

    fn json(out: &MinimapOutput) -> serde_json::Value {
        serde_json::to_value(out).expect("serialize")
    }

    #[test]
    fn a_cached_minimap_does_not_mount_the_maps_archive() {
        let (us, cache) = stub_session("hit");
        let first = render_with(&us, World::MAP, 3, Some(&cache), None);
        assert!(first.errors.is_empty(), "{:?}", first.errors);
        assert_eq!(calls("AddAllArchives"), 1, "a miss reads mapinfo.lua");

        let second = render_with(&us, World::MAP, 3, Some(&cache), None);
        assert_eq!(calls("AddAllArchives"), 1, "a hit mounted the archive");
        assert_eq!(calls("GetMinimap"), 1, "a hit decoded the texture again");
        assert_eq!(calls("lpOpenFile"), 3, "a hit parsed mapinfo.lua again");
        assert_eq!(calls("GetInfoMapSize"), 1, "a hit read the map size again");
        assert!(second.file.is_some());
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// The point of caching the record is that it is the answer, so what a
    /// caller reads off a hit has to be what a fresh read gave it.
    #[test]
    fn start_positions_wind_and_appearance_survive_the_cache() {
        let (us, cache) = stub_session("same");
        let fresh = render_with(&us, World::MAP, 3, Some(&cache), None);
        let cached = render_with(&us, World::MAP, 3, Some(&cache), None);

        assert_eq!(fresh.start_positions.len(), 2);
        assert_eq!(fresh.min_wind, Some(4.5));
        assert_eq!(fresh.tidal_strength, Some(13.0));
        assert_eq!(fresh.void_water, Some(true));
        assert_eq!(fresh.water_color, Some([0.1, 0.2, 0.3]));
        assert_eq!(json(&fresh), json(&cached));
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    // ---- the plugin answers a cached minimap itself (issue #3714)

    /// The key the plugin builds from what the content scan holds, which is the
    /// map's archive path where it resolved and its map file's name.
    fn plugin_key(cache: &Path, archive_resolves: bool) -> String {
        let archive = cache
            .parent()
            .unwrap()
            .join("maps")
            .join(World::MAP_ARCHIVE);
        cached::thumb_key_for(
            World::MAP,
            archive_resolves.then_some(archive.as_path()),
            Some("maps/stubmap.smf"),
        )
        .expect("a key")
    }

    /// The same answer the worker gives, for a map keyed on its archive and for
    /// the usual map keyed on its name.
    #[test]
    fn the_plugin_answers_a_cached_minimap_as_the_worker_does() {
        for (tag, archive_resolves) in [("plugin-path", true), ("plugin-name", false)] {
            let dir = temp_dir(tag);
            let mut world = World::with_map(&dir.join("maps"));
            if !archive_resolves {
                world.archives.clear();
            }
            install(world);
            let us = Unitsync::stub();
            let cache = dir.join("cache");

            let fresh = render_with(&us, World::MAP, 3, Some(&cache), None);
            let worker_hit = render_with(&us, World::MAP, 3, Some(&cache), None);
            let key = plugin_key(&cache, archive_resolves);
            assert_eq!(key.starts_with('n'), !archive_resolves);
            let plugin = cached::minimap(&cache, &key, 3).expect("a hit");

            assert_eq!(json(&plugin), json(&worker_hit), "{tag}");
            assert_eq!(json(&plugin), json(&fresh), "{tag}");
            assert_eq!(plugin.start_positions.len(), 2);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn the_plugin_leaves_a_changed_archive_to_a_worker() {
        let (us, cache) = stub_session("plugin-changed");
        render_with(&us, World::MAP, 3, Some(&cache), None);
        let before = plugin_key(&cache, true);
        assert!(cached::minimap(&cache, &before, 3).is_some());

        let archive = cache
            .parent()
            .unwrap()
            .join("maps")
            .join(World::MAP_ARCHIVE);
        std::fs::write(&archive, b"a map archive, now a different size").expect("rewrite");
        let after = plugin_key(&cache, true);
        assert_ne!(before, after);
        assert!(cached::minimap(&cache, &after, 3).is_none());
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn the_plugin_leaves_a_map_without_its_picture_or_detail_to_a_worker() {
        let (us, cache) = stub_session("plugin-partial");
        render_with(&us, World::MAP, 3, Some(&cache), None);
        let key = plugin_key(&cache, true);
        assert!(cached::minimap(&cache, &key, 2).is_none(), "another mip");

        std::fs::remove_file(cached::detail_file(&cache, &key)).expect("remove detail");
        assert!(cached::minimap(&cache, &key, 3).is_none());
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn a_changed_archive_is_read_again() {
        let (us, cache) = stub_session("changed");
        render_with(&us, World::MAP, 3, Some(&cache), None);
        let archive = cache
            .parent()
            .unwrap()
            .join("maps")
            .join(World::MAP_ARCHIVE);
        std::fs::write(&archive, b"a map archive, now a different size").expect("rewrite");

        render_with(&us, World::MAP, 3, Some(&cache), None);
        assert_eq!(
            calls("AddAllArchives"),
            2,
            "a changed archive was served from cache"
        );
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn a_record_from_an_older_version_is_read_again() {
        let (us, cache) = stub_session("version");
        render_with(&us, World::MAP, 3, Some(&cache), None);
        let record = std::fs::read_dir(&cache)
            .expect("cache dir")
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| p.to_string_lossy().ends_with("-detail.json"))
            .expect("the first read stored a record");
        let mut value: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
        value["version"] = serde_json::json!(0);
        std::fs::write(&record, value.to_string()).unwrap();

        render_with(&us, World::MAP, 3, Some(&cache), None);
        assert_eq!(calls("AddAllArchives"), 2, "an old record was served");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }
}
