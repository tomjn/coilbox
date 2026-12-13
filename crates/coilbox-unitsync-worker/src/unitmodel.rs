//! `--unit-model` mode: read one unit's model out of a game archive and flatten
//! it into something a webview can draw.
//!
//! The two reader crates deliberately do not share a model type, because a
//! `.3do` names a texture per face and carries no UVs while an `.s3o` binds one
//! texture for the whole model and stores UVs per vertex. The format branch is
//! taken here rather than in the viewer: both end up as a tree of pieces whose
//! geometry is a list of indexed triangle batches, one per texture. An `.s3o`
//! piece is always one batch, a `.3do` piece is one per distinct texture its
//! faces name, and the viewer then has a single code path.
//!
//! Textures are copied out of the archive as raw bytes into a cache dir the
//! asset protocol serves, and are never decoded here. Splinter Faction's shared
//! unit atlas is a DXT5 8192 by 8192 `.dds`: 64 MiB compressed and 256 MiB as
//! RGBA, so decoding it the way `factionlogo.rs` decodes a 16px sidepic would
//! cost a quarter of a gigabyte for one texture. The webview uploads it still
//! compressed instead.

use crate::ffi::Unitsync;
use crate::model::{ModelGroup, ModelPiece, ModelTexture, UnitModelOutput};
pub(crate) use coilbox_unitsync_worker::cached::{cache_file_name, read_model_entry as read_entry};
use coilbox_unitsync_worker::cached::{entry_file, entry_object, ModelEntry, ENTRY_VERSION};
use coilbox_unitsync_worker::cachekey;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::path::Path;
use std::rc::Rc;

/// Salts the texture cache file names. Bump when the naming scheme changes so
/// stale files are never picked up under a new meaning.
///
/// 3: `.tif` is re-encoded to PNG rather than written through raw, and so is an
/// extension spelled in upper case (issue #1915). A cache filled before that
/// holds 276 files on this machine that were written through when they should
/// have been re-encoded, and their names are what a new build asks for.
///
/// Also the literal prefix [`cache_file_name`] gives every file, which is what
/// lets `tauri-plugin-coilbox-unitsync`'s startup sweep (`modelcache.rs`, issue
/// #1919) tell a live file from an orphan without opening an archive: bump this
/// and the sweep deletes everything written under the old number on its next
/// launch. The number is defined in [`cachekey::MODEL_CACHE_VERSION`], which the
/// plugin crate reads too, so the two cannot drift.
pub(crate) const CACHE_VERSION: u32 = cachekey::MODEL_CACHE_VERSION;

/// Models are a few megabytes at most: the largest in the games checked is a
/// 3.2 MiB `.s3o`. Bound the read anyway.
pub(crate) const MODEL_READ_CAP: usize = 64 * 1024 * 1024;

/// Textures go up to Splinter Faction's 64 MiB shared atlas. Anything past this
/// is not a unit texture.
pub(crate) const TEXTURE_READ_CAP: usize = 128 * 1024 * 1024;

/// How many bytes of texture a batch keeps between its models (issue #1676).
///
/// 256 MiB, which is four of Splinter Faction's atlas and comfortably the whole
/// working set of every game on this machine: the largest measured was Beyond
/// All Reason at 84 MiB over 564 units. The number is a ceiling rather than a
/// target, and it is here because a game nobody has looked at could ship a
/// gigabyte of distinct unit art. A batch over one of those keeps the last
/// quarter gigabyte and re-reads the rest, which is slower than holding it all
/// and is not an allocation failure.
const TEXTURE_CACHE_BUDGET: usize = 256 * 1024 * 1024;

/// Where the engine looks for a unitdef's `objectname`.
pub(crate) const MODEL_DIR: &str = "objects3d";

/// The engine's base content archive (issue #3606). `CArchiveScanner` adds
/// "Spring content v1", which is this file, as a dependency of every game, so
/// it is mounted whenever a game is. It holds the default trees the base
/// `treetype0` to `treetype15` features draw, and their textures.
///
/// The engine finds a model through the VFS in `SPRING_VFS_ZIP` order, which
/// searches the game's own archives before base content. So it is only read
/// for a name the game has no model for, and a game's own file of the same
/// name still wins.
pub(crate) const BASE_CONTENT_ARCHIVE: &str = "springcontent.sdz";

/// An archive opened for reading models: its handle, its member listing as
/// `(lower case, real)` pairs, and the `teamtex.txt` names it declares.
pub(crate) struct ModelArchive {
    pub name: String,
    pub handle: i32,
    pub list: Vec<(String, String)>,
    pub teamtex: Vec<String>,
}

impl ModelArchive {
    /// Open `name` for model reads, or `None` when unitsync cannot.
    pub(crate) fn open(us: &Unitsync, name: &str) -> Option<Self> {
        let handle = crate::archive::resolve_open_path(us, name)
            .as_deref()
            .and_then(|p| us.open_archive(p))?;
        let list: Vec<(String, String)> = us
            .list_archive_files(handle)
            .into_iter()
            .map(|(path, _)| (path.to_lowercase(), path))
            .collect();
        let teamtex = read_teamtex(us, handle, &list);
        Some(ModelArchive {
            name: name.to_string(),
            handle,
            list,
            teamtex,
        })
    }

    pub(crate) fn close(self, us: &Unitsync) {
        us.close_archive(self.handle);
    }
}

/// The archives a game's models are looked for in when the game has none of
/// its own by that name, in the order the engine searches them (issue #3615).
///
/// `CVFSHandler::AddArchiveWithDeps` mounts every archive
/// `CArchiveScanner::GetAllArchivesUsedBy` names, and the first archive to add
/// a file keeps it. A model is found in `SPRING_VFS_ZIP` order, which searches
/// the game and its game-type dependencies before base content. So the game's
/// dependencies come first, in that list's order, and base content last.
///
/// Close each with [`ModelArchive::close`].
pub(crate) fn fallback_archives(us: &Unitsync, game_archive: &str) -> Vec<ModelArchive> {
    let mut out: Vec<ModelArchive> = dependency_files(us, game_archive)
        .iter()
        .filter_map(|file| ModelArchive::open(us, file))
        .collect();
    out.extend(ModelArchive::open(us, BASE_CONTENT_ARCHIVE));
    out
}

/// The files of a game's dependencies that live where games do, in the
/// engine's search order.
///
/// unitsync names a dependency by its versioned name, such as "Spring Features
/// v1.9", and has no export that turns a name into a file. `GetMapArchiveCount`
/// runs `GetAllArchivesUsedBy` on any archive, though, and the first name it
/// returns is the archive's own. So each archive under `games/` and
/// `packages/` is named that way, and the dependencies are looked up by name.
///
/// Base content and the other engine archives live under `base/`, so they are
/// not found here, and base content is added last by [`fallback_archives`].
fn dependency_files(us: &Unitsync, game_archive: &str) -> Vec<String> {
    let names = us.map_archives(game_archive);
    let Some((_, deps)) = names.split_first() else {
        return Vec::new();
    };
    if deps.is_empty() {
        return Vec::new();
    }
    let candidates = us
        .list_vfs_dir("games", "*", "r")
        .into_iter()
        .chain(us.list_vfs_subdirs("games", "*.sdd", "r"))
        .chain(us.list_vfs_dir("packages", "*.sdp", "r"));
    let mut files = BTreeMap::new();
    for path in candidates {
        let Some(file) = Path::new(path.trim_end_matches(['/', '\\']))
            .file_name()
            .and_then(|f| f.to_str())
            .map(str::to_string)
        else {
            continue;
        };
        if !crate::archive::is_archive_file(&file) || file.eq_ignore_ascii_case(game_archive) {
            continue;
        }
        if let Some(name) = us.map_archives(&file).into_iter().next() {
            files.entry(name).or_insert(file);
        }
    }
    order_dependencies(deps, &files)
}

/// The file of each dependency that has one, in the order `deps` names them.
fn order_dependencies(deps: &[String], files: &BTreeMap<String, String>) -> Vec<String> {
    deps.iter().filter_map(|d| files.get(d).cloned()).collect()
}

/// Model extensions tried for an `objectname` written without one, in the order
/// the engine registers their parsers (`RegisterModelFormats` in
/// `rts/Rendering/Models/IModelParser.cpp`). Order decides which file wins when
/// a game ships the same model twice.
///
/// The engine registers `gltf` and `glb` between `s3o` and the Assimp formats,
/// and they are missing here because it reads those with a parser of its own
/// rather than through Assimp. A game shipping one gets the same answer it got
/// before: no model.
const MODEL_EXTS: [&str; 7] = ["3do", "s3o", "3ds", "dae", "lwo", "obj", "blend"];

/// Whether a name already carries a model extension, rather than being a bare
/// `objectname` the engine would append one to.
fn is_model_file(lower: &str) -> bool {
    MODEL_EXTS
        .iter()
        .any(|ext| lower.ends_with(&format!(".{ext}")))
}

/// Where an `.s3o` header's texture name resolves against.
const S3O_TEXTURE_DIR: &str = "unittextures";

/// Where a `.3do` face's texture name resolves against, and where the list of
/// names that skip the `00` suffix lives.
pub(crate) const TATEX_DIR: &str = "unittextures/tatex";
const TEAMTEX_LIST: &str = "unittextures/tatex/teamtex.txt";

/// Where the Total Annihilation palette lives: 256 4-byte entries the engine
/// reads via `CTAPalette::Init` (`rts/Rendering/Textures/TAPalette.cpp`) and
/// looks up per `.3do` face that names no texture. See
/// [`coilbox_3do::read_palette`] for the exact byte layout.
pub(crate) const PALETTE_FILE: &str = "unittextures/tatex/palette.pal";

/// Comfortably more than the 1024 bytes a real palette is, so a slightly
/// oversized file still reads whole rather than truncating into
/// [`coilbox_3do::read_palette`] returning `None`.
pub(crate) const PALETTE_READ_CAP: usize = 8192;

/// Extensions probed for a texture named without one. Ordered by how often the
/// installed games use them for unit art.
const TEXTURE_EXTS: &[&str] = &["dds", "tga", "png", "bmp", "jpg", "jpeg"];

/// Print a `UnitModelOutput` carrying only an error (used on panic/setup fail).
pub fn emit_error(msg: String) {
    let out = UnitModelOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Read `object_name`'s model out of `game_archive` and flatten it.
///
/// `object_name` is the unitdef field verbatim, so it may be any case and
/// usually has no extension. Textures are written into `cache_dir`, and are
/// simply left unresolved when there is no cache dir to write them to.
pub fn render(
    lib: &str,
    game_archive: &str,
    object_name: &str,
    cache_dir: Option<&Path>,
) -> UnitModelOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return UnitModelOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    render_with(&us, game_archive, object_name, cache_dir)
}

/// [`render`] against a library that is already loaded, which is the seam the
/// tests use to count what a hit asks unitsync for.
pub(crate) fn render_with(
    us: &Unitsync,
    game_archive: &str,
    object_name: &str,
    cache_dir: Option<&Path>,
) -> UnitModelOutput {
    us.init_game(game_archive);
    let mut errors = us.drain_errors();

    // The key needs the archive's path and nothing mounted, so a model already
    // written under it is the whole answer (issue #3724).
    let key_base = cache_key_base(us, game_archive, cache_dir);
    if let Some(out) = cache_dir
        .zip(key_base.as_deref())
        .and_then(|(dir, base)| read_cached_model(dir, base, object_name))
    {
        us.uninit();
        return out;
    }

    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        us.uninit();
        return UnitModelOutput {
            errors,
            ..Default::default()
        };
    }
    errors.extend(us.drain_errors());

    let handle = crate::archive::resolve_open_path(us, game_archive)
        .as_deref()
        .and_then(|p| us.open_archive(p));
    let Some(handle) = handle else {
        errors.push(format!("could not open archive {game_archive}"));
        us.remove_all_archives();
        us.uninit();
        return UnitModelOutput {
            errors,
            ..Default::default()
        };
    };

    let list: Vec<(String, String)> = us
        .list_archive_files(handle)
        .into_iter()
        .map(|(path, _)| (path.to_lowercase(), path))
        .collect();

    let teamtex = read_teamtex(us, handle, &list);
    let palette = read_palette(us);
    let cache = cache_dir.zip(key_base.as_deref());
    let fallbacks = fallback_archives(us, game_archive);
    let mut out = read_model(
        us,
        handle,
        &list,
        &teamtex,
        palette.as_ref(),
        cache,
        game_archive,
        object_name,
        &fallbacks,
    );

    for archive in fallbacks {
        archive.close(us);
    }
    us.close_archive(handle);
    errors.extend(us.drain_errors());
    us.remove_all_archives();
    us.uninit();

    // Stored before the session's errors go on, which describe this mount and
    // not the model.
    if let Some((dir, base)) = cache {
        let _ = crate::unitmodels::write_model(
            dir,
            base,
            object_name,
            &out,
            &mut std::collections::BTreeSet::new(),
        );
    }
    out.errors.splice(0..0, errors);
    out
}

/// Read and flatten one model against a session the caller has already mounted.
///
/// Everything the archive holds in common between models is a parameter rather
/// than something read here: the member listing, `teamtex.txt` and the cache key
/// are properties of the archive, not of a model, so a batch (issue #1684) pays
/// for them once. `game_archive` is only used to say which archive a model is
/// missing from.
///
/// `fallbacks` are the game's dependencies and then base content, from
/// [`fallback_archives`]. A name the game has no model for is read from the
/// first of them that has one, model and textures both, as the engine would
/// find it.
#[allow(clippy::too_many_arguments)]
pub(crate) fn read_model(
    us: &Unitsync,
    handle: i32,
    list: &[(String, String)],
    teamtex: &[String],
    palette: Option<&coilbox_3do::Palette>,
    cache: Option<(&Path, &str)>,
    game_archive: &str,
    object_name: &str,
    fallbacks: &[ModelArchive],
) -> UnitModelOutput {
    let game_source = TextureSource { handle, list };
    let lists = fallbacks.iter().map(|a| a.list.as_slice());
    // The archive the model itself is read from: the game's, or the first
    // fallback that has it. Its `teamtex.txt` and metafile are the ones that
    // apply to the model, but its textures are not looked for there alone.
    let (handle, list, teamtex, game_archive) = match fallback_with_model(list, lists, object_name)
    {
        Some(i) => {
            let from = &fallbacks[i];
            (
                from.handle,
                from.list.as_slice(),
                from.teamtex.as_slice(),
                from.name.as_str(),
            )
        }
        None => (handle, list, teamtex, game_archive),
    };
    let found = find_model(list, object_name);
    let meta = found
        .as_deref()
        .map(|path| model_metafile(us, list, path))
        .unwrap_or_default();
    let mut out = match found {
        Some(path) => match us.read_archive_member(handle, &path, MODEL_READ_CAP) {
            Some((_, bytes)) => build(&path, &bytes, palette, &meta),
            None => UnitModelOutput {
                errors: vec![format!("could not read {path} out of {game_archive}")],
                ..Default::default()
            },
        },
        // "No model" and "a model coilbox cannot read" are the same thing to
        // every caller, and they are not the same thing to a reader. Flove spent
        // this whole feature being told it had no models while 27 of them sat in
        // its archive, so the difference is worth the lookup.
        None => UnitModelOutput {
            errors: vec![match find_unreadable_model(list, object_name) {
                Some(member) => format!(
                    "{game_archive} holds {member}, which the engine draws and coilbox cannot read"
                ),
                None => {
                    format!("{game_archive} has no model for {object_name:?} under {MODEL_DIR}/")
                }
            }],
            ..Default::default()
        },
    };

    // A `.dae` carries no Spring texture binding, so unlike the other two
    // formats the name is not in the model file at all. It comes from the Lua
    // metafile beside it, read above.
    if coilbox_assimp::EXTENSIONS.contains(&out.format.as_str()) {
        apply_assimp_textures(list, &meta, &mut out);
    }

    let format = out.format.clone();
    // The engine mounts the game with its dependencies and base content into
    // one file system, so a texture is found wherever any of them holds it, and
    // the game's own copy wins (issue #4239). That holds whichever archive the
    // model came out of.
    let sources = texture_sources(game_source, fallbacks);
    for tex in out.textures.iter_mut().chain(out.texture2.iter_mut()) {
        resolve_texture(us, &sources, &format, teamtex, cache, tex);
    }
    rename_empty_textures(&mut out);
    out.invert_team_colour = team_colour_inverted(&out.format, &meta, &out.textures);
    out
}

/// Whether the engine turns over the alpha of the model's first texture before
/// reading its team-colour mask.
///
/// Only its Assimp loader asks for that (`invertteamcolor` in `AssParser.cpp`),
/// and `CBitmap::InvertAlpha` does nothing to a compressed bitmap, so never for
/// a `.dds`.
fn team_colour_inverted(
    format: &str,
    meta: &coilbox_assimp::Metafile,
    textures: &[ModelTexture],
) -> bool {
    coilbox_assimp::EXTENSIONS.contains(&format)
        && meta.invert_team_colour
        && !textures
            .iter()
            .any(|t| t.source.to_lowercase().ends_with(".dds"))
}

/// An archive a texture can be found in: its handle, and its member listing as
/// `(lower case, real)` pairs.
#[derive(Clone, Copy)]
pub(crate) struct TextureSource<'a> {
    pub handle: i32,
    pub list: &'a [(String, String)],
}

/// The archives a model's textures are looked for in, in the order the engine
/// searches them: the game's own, then its dependencies and base content.
fn texture_sources<'a>(
    game: TextureSource<'a>,
    fallbacks: &'a [ModelArchive],
) -> Vec<TextureSource<'a>> {
    std::iter::once(game)
        .chain(fallbacks.iter().map(|a| TextureSource {
            handle: a.handle,
            list: &a.list,
        }))
        .collect()
}

/// Rewrite an empty `.3do` texture name to `coilbox_3do::EMPTY_TEXTURE_NAME`
/// once resolution has already run.
///
/// [`resolve_texture`] needs the true empty string to compute the engine's
/// `00` suffix (issue #2610), so this runs after it rather than before.
/// `ModelGroup::texture` and `ModelTexture::name` are the same key by
/// contract, so both are rewritten together: leaving one blank and the other
/// `"00"` would break the viewer's own lookup between them.
fn rename_empty_textures(out: &mut UnitModelOutput) {
    for tex in out.textures.iter_mut().chain(out.texture2.iter_mut()) {
        if tex.name.is_empty() {
            tex.name = coilbox_3do::EMPTY_TEXTURE_NAME.to_string();
        }
    }
    if let Some(root) = &mut out.root {
        rename_empty_group_textures(root);
    }
}

fn rename_empty_group_textures(piece: &mut ModelPiece) {
    for group in &mut piece.groups {
        if group.texture.as_deref() == Some("") {
            group.texture = Some(coilbox_3do::EMPTY_TEXTURE_NAME.to_string());
        }
    }
    for child in &mut piece.children {
        rename_empty_group_textures(child);
    }
}

/// What a render of `object_name` is taken of, as a digest, plus the archive
/// member the model came from (issue #1631).
///
/// Reads the same model and the same textures the viewer draws with, and hands
/// their archive bytes to [`crate::assetencode::model_source_digest`]. That is
/// the stable half of a render's `source_hash`: it moves when the game ships a
/// new model or a re-skin and stays put when coilbox changes how it draws one.
///
/// The bytes rather than the cached texture files, which are what the webview
/// loads: those go through a transcode for `.bmp` and `.tga`, so hashing them
/// would let a change to that transcoder move every unit's identity. Changes to
/// how coilbox draws a model belong to `RENDER_VERSION` instead.
///
/// Takes a session the caller has already mounted, so a render pays for one
/// archive mount rather than two.
///
/// `fallbacks` are the game's dependencies and base content, from
/// [`fallback_archives`]. A texture is hashed from whichever archive the engine
/// would find it in, so a change to a dependency's texture moves the digest
/// (issue #4249).
pub(crate) fn source_digest(
    us: &Unitsync,
    handle: i32,
    list: &[(String, String)],
    object_name: &str,
    fallbacks: &[ModelArchive],
) -> Result<(String, String), String> {
    let teamtex = read_teamtex(us, handle, list);
    let palette = read_palette(us);
    // One model, so nothing is shared with a next one and the cache is thrown
    // away with the call.
    let mut cache = TextureCache::new(TEXTURE_CACHE_BUDGET);
    let sources = texture_sources(TextureSource { handle, list }, fallbacks);
    source_digest_with(
        us,
        &sources,
        &teamtex,
        palette.as_ref(),
        &mut cache,
        object_name,
    )
}

/// Texture bytes held between the models of one batch, in least recently used
/// order, so a texture the previous model also drew with is not read again
/// (issue #1676).
///
/// **Keyed on the archive member path alone, and only ever alive inside one
/// [`digest_reader`].** That is what makes the bare path safe as a key: a reader
/// is handed a mount and an open handle and never outlives either, so every
/// entry in it came through the same `handle` and two archives that both hold a
/// `unittextures/arm01a00.tga` cannot meet in one cache. A process-wide cache
/// under the same key would be wrong, and it would be wrong quietly: the digests
/// it fed would be of one game's textures under another game's model. Nothing
/// here is keyed on the game or the archive because nothing here needs to be.
struct TextureCache {
    /// Least recently used first, so eviction takes from the front. A `Vec`
    /// rather than a map because a game's whole unit texture set is hundreds of
    /// members at most, and a scan of those costs nothing against the megabytes
    /// the entry holds.
    entries: Vec<(String, Rc<Vec<u8>>)>,
    bytes: usize,
    budget: usize,
}

impl TextureCache {
    fn new(budget: usize) -> Self {
        Self {
            entries: Vec::new(),
            bytes: 0,
            budget,
        }
    }

    /// The bytes of `member`, calling `read` only when they are not already held.
    ///
    /// `read` rather than the archive itself, so what the cache does can be
    /// counted in a test without a mounted game.
    ///
    /// `None` when the member does not read, which is what the caller then
    /// leaves out of the digest. A failed read is not remembered: it costs a
    /// lookup in the archive's own index rather than a decompression, and
    /// keeping it would hold "this is missing" against the budget for real
    /// bytes.
    fn get(&mut self, member: &str, read: impl FnOnce() -> Option<Vec<u8>>) -> Option<Rc<Vec<u8>>> {
        if let Some(at) = self.entries.iter().position(|(key, _)| key == member) {
            let entry = self.entries.remove(at);
            let bytes = Rc::clone(&entry.1);
            self.entries.push(entry);
            return Some(bytes);
        }
        let bytes = Rc::new(read()?);
        self.bytes += bytes.len();
        self.entries.push((member.to_string(), Rc::clone(&bytes)));
        // Never evicts what was just read, so a texture larger than the whole
        // budget is still returned rather than read and dropped. The caller
        // holds its own `Rc` to everything it asked for, so an eviction frees
        // the bytes at the end of the model rather than under it.
        while self.bytes > self.budget && self.entries.len() > 1 {
            let (_, evicted) = self.entries.remove(0);
            self.bytes -= evicted.len();
        }
        Some(bytes)
    }
}

/// A digest reader for a batch of models against one mounted archive.
///
/// A blueprint's worth of renders asks for many models out of one game (issue
/// #1666), and everything the archive holds in common between them is read here
/// once: the member listing is the caller's, and `teamtex.txt` is a property of
/// the archive rather than of a model, so reading it per unit would read the same
/// file hundreds of times.
///
/// Textures are the same argument one level down (issue #1676). A game that
/// draws its whole roster with one atlas is the case this exists for: Splinter
/// Faction's is a 64 MiB `.dds`, so 158 units used to decompress 10 GB to
/// produce 158 digests. Held across the batch it is decompressed once.
///
/// Takes the mount rather than making one, so a batch cannot mount per unit even
/// by mistake.
pub(crate) fn digest_reader<'a>(
    us: &'a Unitsync,
    handle: i32,
    list: &'a [(String, String)],
    fallbacks: &'a [ModelArchive],
) -> impl Fn(&str) -> Result<(String, String), String> + 'a {
    let teamtex = read_teamtex(us, handle, list);
    let palette = read_palette(us);
    let cache = RefCell::new(TextureCache::new(TEXTURE_CACHE_BUDGET));
    let sources = texture_sources(TextureSource { handle, list }, fallbacks);
    move |object_name| {
        source_digest_with(
            us,
            &sources,
            &teamtex,
            palette.as_ref(),
            &mut cache.borrow_mut(),
            object_name,
        )
    }
}

/// The [`TextureCache`] key of `member` read through `handle`.
fn texture_key(handle: i32, member: &str) -> String {
    format!("{handle}:{member}")
}

/// [`source_digest`] against a `teamtex.txt` and palette the caller has already
/// read, and a texture cache the caller decides the lifetime of.
#[allow(clippy::too_many_arguments)]
fn source_digest_with(
    us: &Unitsync,
    sources: &[TextureSource],
    teamtex: &[String],
    palette: Option<&coilbox_3do::Palette>,
    cache: &mut TextureCache,
    object_name: &str,
) -> Result<(String, String), String> {
    // The archive the model is read from: the game's own, or the first
    // dependency or base content that has it, the lookup `read_model` makes.
    let at = fallback_with_model(
        sources[0].list,
        sources[1..].iter().map(|source| source.list),
        object_name,
    )
    .map_or(0, |i| i + 1);
    let TextureSource { handle, list } = sources[at];
    let path = find_model(list, object_name)
        .ok_or_else(|| format!("no model for {object_name:?} under {MODEL_DIR}/"))?;
    let (_, model_bytes) = us
        .read_archive_member(handle, &path, MODEL_READ_CAP)
        .ok_or_else(|| format!("could not read {path}"))?;

    // Without the metafile, which only moves geometry and names the textures
    // `apply_assimp_textures` adds later. Neither reaches the digest, which
    // hashes the model's bytes and the textures named below.
    let flattened = build(
        &path,
        &model_bytes,
        palette,
        &coilbox_assimp::Metafile::default(),
    );
    let format = flattened.format.clone();

    // Ordered by member path so the digest does not depend on the order the
    // model file happened to name its textures, and deduped so a model naming
    // one texture twice does not hash it twice. Each is paired with the archive
    // it is found in, which is the first of `sources` that holds it.
    let mut members: Vec<(String, usize)> = flattened
        .textures
        .iter()
        .chain(flattened.texture2.iter())
        // A `.3do` team-colour region is a name the engine paints rather than a
        // file, and a resolved palette entry is a colour read out of the
        // archive's palette table rather than a texture member, so there is
        // nothing under either name to hash.
        .filter(|tex| {
            tex.palette_colour.is_none()
                && !(format == "3do" && teamtex.contains(&tex.name.trim().to_lowercase()))
        })
        .filter_map(|tex| {
            sources.iter().enumerate().find_map(|(at, source)| {
                locate_texture(source.list, &format, teamtex, &tex.name).map(|m| (m, at))
            })
        })
        .collect();
    members.sort();
    members.dedup();

    let textures: Vec<Rc<Vec<u8>>> = members
        .iter()
        .filter_map(|(member, at)| {
            let handle = sources[*at].handle;
            cache.get(&texture_key(handle, member), || {
                us.read_archive_member(handle, member, TEXTURE_READ_CAP)
                    .map(|(_, bytes)| bytes)
            })
        })
        .collect();
    let textures: Vec<&[u8]> = textures.iter().map(|bytes| bytes.as_slice()).collect();

    Ok((
        crate::assetencode::model_source_digest(&model_bytes, &textures),
        path,
    ))
}

/// Parse `bytes` by the extension of `path` and flatten the result.
///
/// The last arm matters as much as the others. An extension nothing here reads
/// used to fall through to the `.s3o` reader and fail as though the file were a
/// broken `.s3o`, which said nothing useful about a `.gltf` sitting in the
/// archive intact.
///
/// `meta` is the Lua metafile beside an Assimp model, which the other formats
/// never have.
fn build(
    path: &str,
    bytes: &[u8],
    palette: Option<&coilbox_3do::Palette>,
    meta: &coilbox_assimp::Metafile,
) -> UnitModelOutput {
    let lower = path.to_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or_default();
    let read_error = |e: String| UnitModelOutput {
        errors: vec![format!("could not read {path}: {e}")],
        ..Default::default()
    };
    match ext {
        "3do" => match coilbox_3do::read(bytes) {
            Ok(m) => from_3do(path, &m, palette),
            Err(e) => read_error(e.to_string()),
        },
        "s3o" => match coilbox_s3o::read(bytes) {
            Ok(m) => from_s3o(path, &m),
            Err(e) => read_error(e.to_string()),
        },
        e if coilbox_assimp::EXTENSIONS.contains(&e) => {
            match coilbox_assimp::read_with(bytes, e, meta) {
                Ok(m) => from_assimp(path, &m, e),
                Err(e) => read_error(e),
            }
        }
        _ => UnitModelOutput {
            errors: vec![format!(
                "{path} is in a model format coilbox cannot read, though the archive does hold it"
            )],
            ..Default::default()
        },
    }
}

// ---------------------------------------------------------------- s3o

/// Flatten an `.s3o`. One texture for the whole model, so every piece with
/// geometry gets a single batch naming it. `texture2` is named but not drawn:
/// the engine reads its red as self-illumination, its green as reflectivity and
/// its alpha as whether a pixel is drawn, none of which the viewer does. The
/// team-colour mask is the alpha of `texture1`.
fn from_s3o(path: &str, model: &coilbox_s3o::Model) -> UnitModelOutput {
    let texture = (!model.texture1.is_empty()).then(|| model.texture1.clone());
    let mask = (!model.texture2.is_empty()).then(|| ModelTexture {
        name: model.texture2.clone(),
        ..Default::default()
    });
    UnitModelOutput {
        format: "s3o".into(),
        path: path.to_string(),
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        root: Some(s3o_piece(&model.root, texture.as_deref())),
        textures: texture
            .map(|name| {
                vec![ModelTexture {
                    name,
                    ..Default::default()
                }]
            })
            .unwrap_or_default(),
        texture2: mask,
        palette_faces: 0,
        invert_team_colour: false,
        errors: Vec::new(),
    }
}

fn s3o_piece(piece: &coilbox_s3o::Piece, texture: Option<&str>) -> ModelPiece {
    let indices = piece.triangles();
    let mut groups = Vec::new();
    if !indices.is_empty() {
        let mut positions = Vec::with_capacity(piece.vertices.len() * 3);
        let mut normals = Vec::with_capacity(piece.vertices.len() * 3);
        let mut uvs = Vec::with_capacity(piece.vertices.len() * 2);
        for v in &piece.vertices {
            positions.extend_from_slice(&v.pos);
            normals.extend_from_slice(&v.normal);
            uvs.extend_from_slice(&v.uv);
        }
        groups.push(ModelGroup {
            texture: texture.map(str::to_string),
            positions,
            normals,
            uvs,
            indices,
        });
    }
    ModelPiece {
        name: piece.name.clone(),
        offset: piece.offset,
        groups,
        children: piece
            .children
            .iter()
            .map(|c| s3o_piece(c, texture))
            .collect(),
    }
}

// ---------------------------------------------------------------- assimp

/// VFS modes for the parser: raw, map, mod and base, the same set the defs
/// reader and the archive Lua console use.
const VFS_ALL_MODES: &str = "rmMbe";

/// Run the Lua file beside an Assimp model and hand back what it returned as
/// JSON, for [`coilbox_assimp::Metafile::from_value`] to read.
///
/// A table whose keys run 1 to n becomes an array and any other table an
/// object, which is how the reader expects a Lua table to arrive. A number JSON
/// cannot hold, such as an infinity, becomes `null`, and nesting past 20 deep is
/// cut off, which also ends a table that contains itself.
const METAFILE_SCRIPT: &str = r#"
local function __cb_json(v, depth)
  local t = type(v)
  if t == 'string' then
    local escaped = string.gsub(v, '[%c"\\]', function(c)
      return string.format('\\u%04x', string.byte(c))
    end)
    return '"' .. escaped .. '"'
  elseif t == 'number' then
    if v ~= v or v == 1/0 or v == -1/0 then return 'null' end
    return tostring(v)
  elseif t == 'boolean' then
    return tostring(v)
  elseif t == 'table' and depth < 20 then
    local n = 0
    for _ in pairs(v) do n = n + 1 end
    local parts = {}
    if n > 0 and n == #v then
      for i = 1, n do parts[i] = __cb_json(v[i], depth + 1) end
      return '[' .. table.concat(parts, ',') .. ']'
    end
    for k, x in pairs(v) do
      parts[#parts + 1] = __cb_json(tostring(k), depth) .. ':' .. __cb_json(x, depth + 1)
    end
    return '{' .. table.concat(parts, ',') .. '}'
  end
  return 'null'
end
local __cb_ok, __cb_t = pcall(VFS.Include, __cb_file)
if not __cb_ok then
  return __cb_chunk(nil, { __error = tostring(__cb_t) })
end
return __cb_chunk(__cb_json(__cb_t, 0))
"#;

/// The metafile beside a model, by the engine's two spellings: `<path>.lua`
/// first, then the model's name with its extension replaced
/// (`AssParser.cpp:522-534`). flove uses both, so neither can be dropped.
/// `model_path` arrives with the archive's own casing, and [`find_member`]
/// matches against an already lowercased target, so it is lowered here. Without
/// that, `Objects3d/spire.dae.lua` matches nothing and every model silently
/// looks like one with no metafile.
fn find_metafile(list: &[(String, String)], model_path: &str) -> Option<String> {
    let lower = model_path.to_lowercase();
    if let Some(hit) = find_member(list, &format!("{lower}.lua")) {
        return Some(hit);
    }
    let stem = lower.rsplit_once('.').map(|(s, _)| s)?;
    find_member(list, &format!("{stem}.lua"))
}

/// Run the metafile through unitsync's Lua parser, which is the engine's own
/// parser with the archive already mounted.
///
/// Reading the bytes and scanning them for `tex1` would be the wrong shape: the
/// file is Lua, and a game is free to compute the name rather than write it as a
/// literal. A file that raises is treated as no metafile at all, which is what
/// the engine does with one it cannot parse. So is a model in any format the
/// engine does not read through Assimp, because only that parser looks.
fn model_metafile(
    us: &Unitsync,
    list: &[(String, String)],
    model_path: &str,
) -> coilbox_assimp::Metafile {
    let ext = model_path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_lowercase();
    if !coilbox_assimp::EXTENSIONS.contains(&ext.as_str()) {
        return coilbox_assimp::Metafile::default();
    }
    let Some(member) = find_metafile(list, model_path) else {
        return coilbox_assimp::Metafile::default();
    };
    // A long bracket rather than a quoted string, so a path needs no escaping.
    // Archive member paths do not contain `]==]`.
    let script = format!(
        "{}local __cb_file = [==[{member}]==]\n{METAFILE_SCRIPT}",
        crate::lua::CHUNKED_RESULT
    );
    us.run_lua_source(&script, VFS_ALL_MODES)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .map(|table| coilbox_assimp::Metafile::from_value(&table))
        .unwrap_or_default()
}

/// Settle which texture an Assimp model draws with, in the engine's own
/// ascending priority order (`FindTextures` in `AssParser.cpp`): a file named
/// after the model, then whatever the material named, then the metafile. Each
/// overwrites the one before it when it has something to say.
///
/// This runs before [`resolve_texture`], which turns the winning name into a
/// file the viewer can load.
fn apply_assimp_textures(
    list: &[(String, String)],
    meta: &coilbox_assimp::Metafile,
    out: &mut UnitModelOutput,
) {
    let file = out.path.rsplit('/').next().unwrap_or(&out.path);
    let stem = file
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(file)
        .to_lowercase();

    // Lowest priority. `find_with_ext` hands back the member it found, and what
    // is wanted here is the bare file name, because `resolve_texture` looks it
    // up under `unittextures/` itself.
    let mut tex1 = find_with_ext(list, S3O_TEXTURE_DIR, &stem)
        .map(|member| member.rsplit('/').next().unwrap_or(&member).to_string());
    let mut tex2: Option<String> = None;

    if let Some(named) = out.textures.first().map(|t| t.name.clone()) {
        if !named.trim().is_empty() {
            tex1 = Some(named);
        }
    }

    let (m1, m2) = (meta.tex1.trim(), meta.tex2.trim());
    if !m1.is_empty() {
        tex1 = Some(m1.to_string());
    }
    if !m2.is_empty() {
        tex2 = Some(m2.to_string());
    }

    out.textures = tex1
        .iter()
        .map(|name| ModelTexture {
            name: name.clone(),
            ..Default::default()
        })
        .collect();
    out.texture2 = tex2.map(|name| ModelTexture {
        name,
        ..Default::default()
    });
    if let Some(root) = &mut out.root {
        set_group_textures(root, tex1.as_deref());
    }
}

/// Point every batch at the model's one texture. `ModelGroup::texture` is a key
/// into `UnitModelOutput::textures` by contract, so the two cannot be allowed to
/// disagree after the name has been settled above.
fn set_group_textures(piece: &mut ModelPiece, texture: Option<&str>) {
    for group in &mut piece.groups {
        group.texture = texture.map(str::to_string);
    }
    for child in &mut piece.children {
        set_group_textures(child, texture);
    }
}

/// Flatten one of the formats read through Assimp.
///
/// Closer to `.s3o` than to `.3do`: vertices carry their own UV, and one
/// texture covers the whole model. What differs is where that texture name
/// comes from. A `.dae` holds no Spring texture binding, and flove's models
/// name none in their materials either, so most of the time this arrives
/// empty and the Lua metafile beside the model is the only source. The caller
/// applies that, because reading it needs the archive.
///
/// `format` is the real extension rather than a word covering all five, so the
/// unit page can name the format and `locate_texture` keeps its one `.3do`
/// branch instead of gaining a list.
fn from_assimp(path: &str, model: &coilbox_assimp::Model, format: &str) -> UnitModelOutput {
    let texture = model
        .material_texture
        .clone()
        .filter(|name| !name.trim().is_empty());
    UnitModelOutput {
        format: format.to_string(),
        path: path.to_string(),
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        root: Some(assimp_piece(&model.root, texture.as_deref())),
        textures: texture
            .map(|name| {
                vec![ModelTexture {
                    name,
                    ..Default::default()
                }]
            })
            .unwrap_or_default(),
        texture2: None,
        palette_faces: 0,
        invert_team_colour: false,
        errors: Vec::new(),
    }
}

fn assimp_piece(piece: &coilbox_assimp::Piece, texture: Option<&str>) -> ModelPiece {
    let groups = piece
        .meshes
        .iter()
        .filter(|mesh| !mesh.indices.is_empty())
        .map(|mesh| {
            let mut positions = Vec::with_capacity(mesh.vertices.len() * 3);
            let mut normals = Vec::with_capacity(mesh.vertices.len() * 3);
            let mut uvs = Vec::with_capacity(mesh.vertices.len() * 2);
            for v in &mesh.vertices {
                positions.extend_from_slice(&v.pos);
                normals.extend_from_slice(&v.normal);
                uvs.extend_from_slice(&v.uv);
            }
            ModelGroup {
                texture: texture.map(str::to_string),
                positions,
                normals,
                uvs,
                indices: mesh.indices.clone(),
            }
        })
        .collect();
    ModelPiece {
        name: piece.name.clone(),
        offset: piece.offset,
        groups,
        children: piece
            .children
            .iter()
            .map(|c| assimp_piece(c, texture))
            .collect(),
    }
}

// ---------------------------------------------------------------- 3do

/// Flatten a `.3do`. A face names its own texture and has no UV, so a piece
/// becomes one batch per distinct texture, and each face's corners are expanded
/// rather than shared: two faces meeting at a corner have different normals for
/// it, and under different textures they cannot share a vertex at all.
fn from_3do(
    path: &str,
    model: &coilbox_3do::Model,
    palette: Option<&coilbox_3do::Palette>,
) -> UnitModelOutput {
    let mut names: Vec<String> = Vec::new();
    let mut palette_faces = 0u32;
    let mut palette_colours: BTreeMap<String, [u8; 3]> = BTreeMap::new();
    let root = do3_piece(
        &model.root,
        &mut names,
        &mut palette_faces,
        &mut palette_colours,
        palette,
    );
    UnitModelOutput {
        format: "3do".into(),
        path: path.to_string(),
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        root: Some(root),
        textures: names
            .into_iter()
            .map(|name| {
                let palette_colour = palette_colours.get(&name).copied();
                ModelTexture {
                    name,
                    palette_colour,
                    ..Default::default()
                }
            })
            .collect(),
        // A `.3do` has no second texture: its team-colour regions are named
        // face by face, and `resolve_texture` flags them instead.
        texture2: None,
        palette_faces,
        invert_team_colour: false,
        errors: Vec::new(),
    }
}

fn do3_piece(
    piece: &coilbox_3do::Piece,
    names: &mut Vec<String>,
    palette_faces: &mut u32,
    palette_colours: &mut BTreeMap<String, [u8; 3]>,
    palette: Option<&coilbox_3do::Palette>,
) -> ModelPiece {
    // Ordered so a piece's batches come out in a stable order, and so the
    // untextured batch (the `None` key) is always first.
    let mut batches: BTreeMap<Option<String>, ModelGroup> = BTreeMap::new();

    for prim in &piece.primitives {
        let key = match &prim.texture {
            // Any name, empty included, resolves against `unittextures/tatex/`
            // the same way: the engine's `S3DOPiece::GetTexture`
            // (`rts/Rendering/Models/3DOParser.cpp`) appends `00` to whatever
            // the file gives and an empty name is not in `teamtex.txt` either,
            // so it becomes `"00"` and looks up real artwork rather than
            // drawing plain (issue #2610).
            coilbox_3do::Texture::Name(n) => {
                if !names.iter().any(|k| k == n) {
                    names.push(n.clone());
                }
                Some(n.clone())
            }
            // A palette entry that resolves gets its own synthetic name, one
            // per entry the model actually uses, so it draws in its real
            // colour rather than the plain grey an unresolved face falls back
            // to below.
            coilbox_3do::Texture::Palette(n) => match resolve_palette_entry(palette, *n) {
                Some(rgb) => {
                    let name = palette_tile_name(*n);
                    if !names.iter().any(|k| k == &name) {
                        names.push(name.clone());
                    }
                    palette_colours.insert(name.clone(), rgb);
                    Some(name)
                }
                None => {
                    *palette_faces += 1;
                    None
                }
            },
        };
        let group = batches.entry(key.clone()).or_insert_with(|| ModelGroup {
            texture: key,
            ..Default::default()
        });
        let base = (group.positions.len() / 3) as u32;
        for (corner, &vi) in prim.indices.iter().enumerate() {
            let pos = piece.vertices[vi as usize];
            let normal = prim
                .vertex_normals
                .get(corner)
                .copied()
                .unwrap_or(prim.normal);
            group.positions.extend_from_slice(&pos);
            group.normals.extend_from_slice(&normal);
            // A `.3do` face is stretched over the whole of its texture, so its
            // corners take the corners of the texture rather than a stored UV.
            group
                .uvs
                .extend_from_slice(&coilbox_3do_convert::corner_uv(corner, prim.indices.len()));
        }
        // A face of any corner count is a fan around its first corner. The
        // reader has already dropped everything with fewer than three.
        //
        // Wound backwards, because the engine derives a `.3do` face normal as
        // the negative of the usual right-handed cross product. Winding the fan
        // forwards would make the side the normals point at the back face, and
        // every lit face would come out dark.
        for i in 1..prim.indices.len().saturating_sub(1) {
            group
                .indices
                .extend_from_slice(&[base, base + i as u32 + 1, base + i as u32]);
        }
    }

    ModelPiece {
        name: piece.name.clone(),
        offset: piece.offset,
        groups: batches.into_values().collect(),
        children: piece
            .children
            .iter()
            .map(|c| do3_piece(c, names, palette_faces, palette_colours, palette))
            .collect(),
    }
}

// ---------------------------------------------------------------- lookup

/// Find the archive member a unitdef's `objectname` refers to.
///
/// The field is written however the game's author felt like: `"ARMCOM"`,
/// `"arm_commander.s3o"`, or a path with a subfolder and Windows separators. A
/// name with no extension means the engine tries `.3do` first and `.s3o` after:
/// `CModelLoader::FindModelPath` in `rts/Rendering/Models/IModelParser.cpp`
/// walks `parsers` in registration order, and `RegisterModelFormats` registers
/// `3do` before `s3o`. That is the order tried here.
///
/// A caller that already holds a member path, the archive browser previewing the
/// file somebody clicked (issue #698), gets that member and not a namesake: a
/// whole-path match is taken first, and only for a name that is already a model
/// file. The suffix matching below would otherwise hand back whichever model
/// under `objects3d/` shares its file name.
fn find_model(list: &[(String, String)], object_name: &str) -> Option<String> {
    let want = object_name.trim().replace('\\', "/").to_lowercase();
    if want.is_empty() {
        return None;
    }
    if is_model_file(&want) {
        if let Some((_, real)) = list.iter().find(|(lower, _)| *lower == want) {
            return Some(real.clone());
        }
    }
    let candidates: Vec<String> = if is_model_file(&want) {
        vec![want]
    } else {
        MODEL_EXTS
            .iter()
            .map(|ext| format!("{want}.{ext}"))
            .collect()
    };
    // The declared folder first, then the same name anywhere, which catches the
    // games that put models under their own subfolders.
    for c in &candidates {
        if let Some(hit) = find_member(list, &format!("{MODEL_DIR}/{c}")) {
            return Some(hit);
        }
    }
    for c in &candidates {
        let base = c.rsplit('/').next().unwrap_or(c);
        if let Some(hit) = list
            .iter()
            .find(|(lower, _)| lower.starts_with(MODEL_DIR) && lower.ends_with(&format!("/{base}")))
        {
            return Some(hit.1.clone());
        }
    }
    None
}

/// Which fallback archive `object_name` is read from, or `None` to read it
/// from the game: the game has no model by that name and that fallback is the
/// first with one. The game is searched first, as the engine's VFS searches it
/// first.
fn fallback_with_model<'a>(
    game: &[(String, String)],
    mut fallbacks: impl Iterator<Item = &'a [(String, String)]>,
    object_name: &str,
) -> Option<usize> {
    if find_model(game, object_name).is_some() {
        return None;
    }
    fallbacks.position(|list| find_model(list, object_name).is_some())
}

/// Formats the engine draws but coilbox does not read. It has a parser of its
/// own for these rather than going through Assimp, so adding them here would be
/// a second reader rather than another extension in [`MODEL_EXTS`].
///
/// They are listed at all so a model in one of them can be named. A file that is
/// present, valid, and drawn in the game is not "no model", and reporting it as
/// one sends somebody looking for a file that is sitting in the archive.
const UNREADABLE_MODEL_EXTS: [&str; 2] = ["gltf", "glb"];

/// The model a unitdef meant, when coilbox has no reader for its format.
///
/// Only consulted once [`find_model`] has come back empty, so it costs nothing
/// in the normal case.
fn find_unreadable_model(list: &[(String, String)], object_name: &str) -> Option<String> {
    let want = object_name.trim().replace('\\', "/").to_lowercase();
    if want.is_empty() {
        return None;
    }
    let already_named = UNREADABLE_MODEL_EXTS
        .iter()
        .any(|ext| want.ends_with(&format!(".{ext}")));
    if already_named {
        return find_member(list, &want)
            .or_else(|| find_member(list, &format!("{MODEL_DIR}/{want}")));
    }
    UNREADABLE_MODEL_EXTS
        .iter()
        .find_map(|ext| find_member(list, &format!("{MODEL_DIR}/{want}.{ext}")))
}

/// Read `unittextures/tatex/teamtex.txt`: the names a `.3do` face can use.
///
/// A property of the archive rather than of a model, so a batch reads it once
/// for the whole list.
/// without the `00` suffix the engine otherwise appends. Lower cased, because
/// the file is written in the original mixed case and the models are not.
pub(crate) fn read_teamtex(us: &Unitsync, handle: i32, list: &[(String, String)]) -> Vec<String> {
    teamtex_in(list, |member, cap| {
        us.read_archive_member(handle, member, cap)
            .map(|(_, bytes)| bytes)
    })
}

/// [`read_teamtex`], with `read` returning an archive member up to a cap.
pub(crate) fn teamtex_in(
    list: &[(String, String)],
    read: impl FnOnce(&str, usize) -> Option<Vec<u8>>,
) -> Vec<String> {
    let Some(actual) = find_member(list, TEAMTEX_LIST) else {
        return Vec::new();
    };
    let Some(bytes) = read(&actual, 64 * 1024) else {
        return Vec::new();
    };
    String::from_utf8_lossy(&bytes)
        .lines()
        .map(|l| l.trim().to_lowercase())
        .filter(|l| !l.is_empty())
        .collect()
}

/// Read and parse `unittextures/tatex/palette.pal`: the colour a `.3do` face
/// takes when it names no texture at all, indexed by the entry the file gives.
///
/// Through [`Unitsync::read_vfs_file`] rather than [`Unitsync::read_archive_member`]
/// on the opened handle, because the file is not necessarily the game's own.
/// Balanced Annihilation, for one, ships its own `teamtex.txt` and its own full
/// `tatex` tile set but not `palette.pal`, and still draws it correctly because
/// the engine finds it in `springcontent.sdz`. The single-archive API this
/// module reads everything else through only sees one archive's own contents,
/// so a lookup through it would miss and every palette face would fall back to
/// grey.
///
/// A property of the archive rather than of a model, so a batch reads it once
/// for the whole list, the same as [`read_teamtex`]. `None` when nothing
/// answers to the name, or answers with fewer than the 256 entries the engine
/// expects: a face naming an entry is then drawn plain rather than guessed at.
pub(crate) fn read_palette(us: &Unitsync) -> Option<coilbox_3do::Palette> {
    palette_in(|path, cap| us.read_vfs_file(path, cap))
}

/// [`read_palette`], with `read` returning a file from the VFS up to a cap.
pub(crate) fn palette_in(
    read: impl FnOnce(&str, usize) -> Option<Vec<u8>>,
) -> Option<coilbox_3do::Palette> {
    let bytes = read(PALETTE_FILE, PALETTE_READ_CAP)?;
    coilbox_3do::read_palette(&bytes)
}

/// The colour a resolved [`coilbox_3do::Texture::Palette`] entry means, or
/// `None` when there is no palette table or the entry falls outside it.
fn resolve_palette_entry(palette: Option<&coilbox_3do::Palette>, entry: i32) -> Option<[u8; 3]> {
    let index = usize::try_from(entry).ok()?;
    palette?.get(index).copied()
}

/// The synthetic [`ModelTexture::name`] a resolved palette entry is filed
/// under. Distinct for every entry a model actually uses, so two different
/// colours never collapse onto one material, and safe from colliding with a
/// real `.3do` texture name, which the format stores with no path separator.
fn palette_tile_name(entry: i32) -> String {
    format!("/palette/{entry}")
}

/// Resolve one texture name to an archive member, and copy its bytes into the
/// cache dir under a name the asset protocol can serve. Leaves `tex.file` empty
/// when nothing matches, which the viewer reports rather than drawing a mesh
/// with no texture and no explanation.
fn resolve_texture(
    us: &Unitsync,
    sources: &[TextureSource],
    format: &str,
    teamtex: &[String],
    cache: Option<(&Path, &str)>,
    tex: &mut ModelTexture,
) {
    // A resolved palette entry was already given its colour when the model was
    // flattened, straight out of the archive's own palette table rather than
    // this lookup, so there is no archive member to find for it here.
    if tex.palette_colour.is_some() {
        return;
    }
    if format == "3do" && teamtex.contains(&tex.name.trim().to_lowercase()) {
        tex.team_colour = true;
        return;
    }
    let Some((found, actual)) = locate_texture_across(sources, format, teamtex, &tex.name) else {
        return;
    };
    let handle = found.handle;
    tex.source = actual.clone();

    let Some((dir, base)) = cache else { return };
    let ext = actual.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
    let file = cache_file_name(base, &actual, ext);
    let dest = dir.join(&file);
    // Written once per archive and texture: the same atlas is shared by
    // hundreds of units, and it can be 64 MiB.
    if dest.is_file() {
        tex.file = file;
        return;
    }
    let Some((_, bytes)) = us.read_archive_member(handle, &actual, TEXTURE_READ_CAP) else {
        return;
    };
    let _ = std::fs::create_dir_all(dir);
    let payload = to_webview_format(ext, &bytes, format == "s3o");
    if std::fs::write(&dest, payload.as_deref().unwrap_or(&bytes)).is_ok() {
        tex.file = file;
    }
}

/// Record where `model` was written, so [`read_entry`] finds it. Skipped for a
/// model that did not read, and for one with a texture that resolved to a member
/// but failed to reach the cache dir: either is a read worth trying again, not
/// an answer.
pub(crate) fn write_entry(
    cache_dir: &Path,
    base: &str,
    object: &str,
    model: &UnitModelOutput,
    file: &str,
) {
    let textures = model.textures.iter().chain(model.texture2.iter());
    if model.root.is_none()
        || textures
            .clone()
            .any(|t| !t.source.is_empty() && t.file.is_empty())
    {
        return;
    }
    let entry = ModelEntry {
        version: ENTRY_VERSION,
        object: entry_object(object),
        file: file.to_string(),
        path: model.path.clone(),
        format: model.format.clone(),
        textures: textures
            .filter(|t| !t.file.is_empty())
            .map(|t| t.file.clone())
            .collect(),
    };
    let Ok(json) = serde_json::to_vec(&entry) else {
        return;
    };
    let name = entry_file(base, object);
    let tmp = cache_dir.join(format!("{name}.{}.tmp", std::process::id()));
    let written = std::fs::create_dir_all(cache_dir)
        .and_then(|()| std::fs::write(&tmp, json))
        .and_then(|()| std::fs::rename(&tmp, cache_dir.join(&name)));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
}

/// A model read back whole, as [`render`] would have returned it. `None` when
/// there is no entry, a file is missing, or the JSON does not parse as a model.
fn read_cached_model(cache_dir: &Path, base: &str, object: &str) -> Option<UnitModelOutput> {
    let entry = read_entry(cache_dir, base, object)?;
    let raw = std::fs::read(cache_dir.join(entry.file)).ok()?;
    serde_json::from_slice(&raw).ok()
}

/// Re-encode a texture the webview cannot decode, or `None` to write the bytes
/// through untouched.
///
/// `.bmp` and `.tga` are most of what the legacy games ship, 358 and 192 files
/// respectively in Balanced Annihilation. `.tif` is rarer and matters more:
/// macOS's webview decodes one and Windows's and Linux's do not, so before this
/// covered them Basically OTA's `CORE_T1_BOT_Crasher` drew painted on one
/// platform and bare on the other two (issue #1915).
///
/// Which formats those are is [`coilbox_texture::needs_webview_transcode`], so the
/// unit builder's texture store answers the question the same way. `.pcx` is the
/// worker's own addition: no game ships a model texture in one, but the archive
/// preview reads build pics through here and every legacy game's are `.pcx`.
///
/// `keep_alpha` is whether the model is an `.s3o`, and it decides whether the
/// alpha channel survives. An `.s3o`'s first texture keeps the team-colour mask
/// there, so dropping it paints the whole unit in the player's colour. A `.3do`
/// keeps reflectivity there, which the engine moves into the second texture's
/// green and coilbox does not draw at all, so it goes.
///
/// Everything else passes through. `.dds` above all, because decoding a shared
/// 8192 square atlas would cost 256 MiB for one texture and the webview can
/// upload it compressed.
fn to_webview_format(ext: &str, bytes: &[u8], keep_alpha: bool) -> Option<Vec<u8>> {
    if !coilbox_texture::needs_webview_transcode(ext) && !ext.eq_ignore_ascii_case("pcx") {
        return None;
    }
    let img = crate::texture::decode_texture(ext, bytes)?;
    if keep_alpha {
        coilbox_texture::encode_png(&img)
    } else {
        coilbox_texture::encode_rgb_png(&image::DynamicImage::ImageRgba8(img).to_rgb8())
    }
}

/// The archive member a model's texture name means.
///
/// An `.s3o` names a file, extension included, under `unittextures/`. A `.3do`
/// names an entry in the atlas the engine packs out of `unittextures/tatex/`,
/// with no extension and with `00` appended unless the name is in `teamtex.txt`.
/// That suffix rule applies to an empty name too (issue #2610): the engine
/// does not treat it specially, so it becomes `"00"` and resolves to real
/// artwork, e.g. Balanced Annihilation's `unittextures/tatex/00.bmp`.
fn locate_texture(
    list: &[(String, String)],
    format: &str,
    teamtex: &[String],
    name: &str,
) -> Option<String> {
    let want = name.trim().replace('\\', "/").to_lowercase();
    if format == "3do" {
        // A name in `teamtex.txt` is a team-colour region, not artwork. The
        // file behind it is a flat magenta placeholder the engine paints over
        // with the player's colour, so there is nothing here worth reading.
        // `teamtex` never holds an empty entry (`read_teamtex` filters blank
        // lines), so an empty `want` always falls through to the suffix rule.
        if teamtex.contains(&want) {
            return None;
        }
        return find_with_ext(list, TATEX_DIR, &format!("{want}00"));
    }
    if want.is_empty() {
        return None;
    }
    // Named with its extension, which is the normal case.
    if let Some(hit) = find_member(list, &format!("{S3O_TEXTURE_DIR}/{want}")) {
        return Some(hit);
    }
    // Named with the wrong extension, which happens when a game reskins a model
    // from `.tga` to `.dds` without rewriting its headers.
    let stem = want.rsplit_once('.').map(|(s, _)| s).unwrap_or(&want);
    find_with_ext(list, S3O_TEXTURE_DIR, stem)
}

/// [`locate_texture`] across the archives the engine mounts together, in the
/// order it searches them: the first archive that holds the texture wins. Says
/// which archive that was, so the bytes are read from it.
fn locate_texture_across<'a>(
    sources: &[TextureSource<'a>],
    format: &str,
    teamtex: &[String],
    name: &str,
) -> Option<(TextureSource<'a>, String)> {
    sources.iter().find_map(|source| {
        locate_texture(source.list, format, teamtex, name).map(|member| (*source, member))
    })
}

/// Find `<dir>/<stem>.<ext>` for the first extension that exists.
pub(crate) fn find_with_ext(list: &[(String, String)], dir: &str, stem: &str) -> Option<String> {
    TEXTURE_EXTS
        .iter()
        .find_map(|ext| find_member(list, &format!("{dir}/{stem}.{ext}")))
}

/// Find an archive member whose path equals or ends with `/<target_lc>`
/// (case-insensitive). Mirrors the build-pic and sidepic resolvers.
pub(crate) fn find_member(list: &[(String, String)], target_lc: &str) -> Option<String> {
    let suffix = format!("/{target_lc}");
    list.iter()
        .find(|(lower, _)| lower == target_lc || lower.ends_with(&suffix))
        .map(|(_, real)| real.clone())
}

// ---------------------------------------------------------------- cache

/// Cheap, stable per-game cache identity (path + size + mtime + version salt).
/// Mirrors `factionlogo::cache_key_base`.
///
/// With a `cache_dir`, also writes the key's source record there (see
/// [`record_source`]) before anything is cached under the key, so the startup
/// sweep can tell when the archive behind it is gone or has changed.
pub(crate) fn cache_key_base(
    us: &Unitsync,
    archive_name: &str,
    cache_dir: Option<&Path>,
) -> Option<String> {
    let stamp = crate::infocache::archive_stamp(us, archive_name)?;
    let key = cachekey::model_key(&stamp);
    if let Some(cache_dir) = cache_dir {
        record_source(cache_dir, &key, stamp.path(), stamp.size(), stamp.mtime());
    }
    Some(key)
}

/// Write `v<CACHE_VERSION>-<key>.source` into the cache dir: the archive path,
/// size and mtime the key was worked out from, as JSON (issue #1921).
///
/// The key is a hash, so nothing can read those three back out of a file name.
/// The record lets `tauri-plugin-coilbox-unitsync`'s startup sweep
/// (`modelcache.rs`) check them against the file system without unitsync: once
/// the archive is deleted, or replaced by a new version, the record no longer
/// matches and every file under the key goes. A key with no record is deleted
/// too, so a failed write here costs a re-extract rather than a leak.
///
/// Skipped when the record is already there, since every file under one key
/// shares it.
pub(crate) fn record_source(cache_dir: &Path, key: &str, archive: &Path, size: u64, mtime: u64) {
    let dest = cache_dir.join(format!("v{CACHE_VERSION}-{key}.source"));
    if dest.is_file() {
        return;
    }
    // A path that is not UTF-8 cannot go into JSON, and gets no record. Its
    // files are then swept on every launch and re-extracted on demand.
    let Some(archive) = archive.to_str() else {
        return;
    };
    let record = serde_json::json!({ "path": archive, "size": size, "mtime": mtime });
    let _ = std::fs::create_dir_all(cache_dir);
    let _ = std::fs::write(dest, record.to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listing(paths: &[&str]) -> Vec<(String, String)> {
        paths
            .iter()
            .map(|p| (p.to_lowercase(), p.to_string()))
            .collect()
    }

    /// What `springcontent.sdz` holds under `objects3d/` in engine 2026.07.04.
    fn base_content() -> Vec<(String, String)> {
        listing(&[
            "objects3d/fir_tree_large.s3o",
            "objects3d/fir_tree_medium.s3o",
            "objects3d/fir_tree_small.s3o",
            "objects3d/fir_tree_smallest.s3o",
        ])
    }

    /// Which fallback reads `object_name`, given the game's listing and the
    /// fallbacks' listings in search order.
    fn reads_from(
        game: &[(String, String)],
        fallbacks: &[Vec<(String, String)>],
        object_name: &str,
    ) -> Option<usize> {
        fallback_with_model(game, fallbacks.iter().map(Vec::as_slice), object_name)
    }

    #[test]
    fn a_model_only_base_content_has_is_read_from_there() {
        let game = listing(&["objects3d/armcom.s3o"]);
        let fallbacks = [base_content()];
        assert_eq!(
            reads_from(&game, &fallbacks, "fir_tree_smallest.s3o"),
            Some(0)
        );
        assert_eq!(reads_from(&game, &fallbacks, "FIR_TREE_SMALLEST"), Some(0));
    }

    #[test]
    fn a_game_s_own_model_wins_over_base_content() {
        let game = listing(&["objects3d/Features/fir_tree_smallest.s3o"]);
        let fallbacks = [base_content()];
        assert_eq!(reads_from(&game, &fallbacks, "fir_tree_smallest.s3o"), None);
        assert_eq!(
            reads_from(&listing(&["objects3d/armcom.s3o"]), &fallbacks, "armcom"),
            None
        );
    }

    #[test]
    fn a_name_neither_has_is_not_read_from_base_content() {
        let game = listing(&["objects3d/armcom.s3o"]);
        assert_eq!(reads_from(&game, &[base_content()], "pinetree"), None);
    }

    /// Dynamic Robot Defense on this machine ships none of the units it plays
    /// with. They and their models come from Tech Annihilation.
    #[test]
    fn a_model_only_a_dependency_has_is_read_from_it() {
        let game = listing(&["objects3d/rroost.3do"]);
        let dependency = listing(&["objects3d/arm_big_bertha.3do", "objects3d/rroost.3do"]);
        let fallbacks = [dependency, base_content()];

        assert_eq!(reads_from(&game, &fallbacks, "arm_big_bertha"), Some(0));
        assert_eq!(reads_from(&game, &fallbacks, "rroost"), None);
    }

    #[test]
    fn a_dependency_wins_over_base_content_and_an_earlier_one_over_a_later() {
        let game = listing(&["objects3d/armcom.s3o"]);
        let first = listing(&["objects3d/fir_tree_smallest.s3o"]);
        let second = listing(&["objects3d/fir_tree_smallest.s3o", "objects3d/corcom.s3o"]);
        let fallbacks = [first, second, base_content()];

        assert_eq!(reads_from(&game, &fallbacks, "fir_tree_smallest"), Some(0));
        assert_eq!(reads_from(&game, &fallbacks, "corcom"), Some(1));
        assert_eq!(reads_from(&game, &fallbacks, "fir_tree_large"), Some(2));
    }

    #[test]
    fn dependencies_keep_the_engine_order_and_drop_any_without_a_file() {
        let deps = [
            "Spring content v1".to_string(),
            "Spring Bitmaps".to_string(),
            "Tech Annihilation test-10905-59391bf".to_string(),
            "Spring Features v1.9".to_string(),
        ];
        let files = BTreeMap::from([
            (
                "Spring Features v1.9".to_string(),
                "2fc302bf07ed8f0fe5294ef914d67020.sdp".to_string(),
            ),
            (
                "Tech Annihilation test-10905-59391bf".to_string(),
                "4811bb933441bb755f993d63bf595684.sdp".to_string(),
            ),
        ]);

        assert_eq!(
            order_dependencies(&deps, &files),
            [
                "4811bb933441bb755f993d63bf595684.sdp",
                "2fc302bf07ed8f0fe5294ef914d67020.sdp"
            ]
        );
    }

    /// `CModelLoader::FindModelPath` (`rts/Rendering/Models/IModelParser.cpp`)
    /// walks `parsers` in registration order, and `RegisterModelFormats`
    /// registers `3do` before `s3o`, so a name that resolves to both is drawn
    /// by the engine as a `.3do`.
    #[test]
    fn objectname_without_extension_prefers_3do() {
        let list = listing(&["Objects3D/armcom.s3o", "Objects3D/armcom.3do"]);
        assert_eq!(
            find_model(&list, "ARMCOM").as_deref(),
            Some("Objects3D/armcom.3do")
        );
    }

    #[test]
    fn objectname_without_extension_falls_back_to_s3o() {
        let list = listing(&["Objects3D/ARMCOM.s3o"]);
        assert_eq!(
            find_model(&list, "ARMCOM").as_deref(),
            Some("Objects3D/ARMCOM.s3o")
        );
    }

    #[test]
    fn objectname_without_extension_finds_a_dae() {
        let list = listing(&["Objects3d/spire.dae"]);
        assert_eq!(
            find_model(&list, "Spire").as_deref(),
            Some("Objects3d/spire.dae")
        );
    }

    /// `.3do` and `.s3o` are registered before the Assimp formats, so a game
    /// shipping the same model twice is drawn from the one the engine picks.
    #[test]
    fn a_3do_wins_over_a_dae_of_the_same_name() {
        let list = listing(&["Objects3d/tree.dae", "Objects3d/tree.3do"]);
        assert_eq!(
            find_model(&list, "tree").as_deref(),
            Some("Objects3d/tree.3do")
        );
    }

    /// An `objectname` that already names the file is taken as written, which is
    /// how the archive browser previews the member somebody clicked.
    #[test]
    fn an_objectname_naming_a_dae_is_taken_as_written() {
        let list = listing(&["Objects3d/spire.dae"]);
        assert_eq!(
            find_model(&list, "spire.dae").as_deref(),
            Some("Objects3d/spire.dae")
        );
    }

    /// flove writes both spellings the engine accepts: `spire.dae.lua` beside
    /// `spire.dae`, and `MushroomCluster.lua` beside `MushroomCluster.dae`.
    #[test]
    fn a_metafile_is_found_by_either_spelling() {
        let beside = listing(&["Objects3d/spire.dae", "Objects3d/spire.dae.lua"]);
        assert_eq!(
            find_metafile(&beside, "Objects3d/spire.dae").as_deref(),
            Some("Objects3d/spire.dae.lua")
        );
        let replacing = listing(&[
            "Objects3d/MushroomCluster.dae",
            "Objects3d/MushroomCluster.lua",
        ]);
        assert_eq!(
            find_metafile(&replacing, "Objects3d/MushroomCluster.dae").as_deref(),
            Some("Objects3d/MushroomCluster.lua")
        );
    }

    /// The model path carries the archive's own casing while the listing is
    /// matched lowercased, so passing it straight through found nothing and
    /// every model read as one with no metafile.
    #[test]
    fn a_metafile_is_found_whatever_case_the_archive_used() {
        let list = listing(&["Objects3D/Spire.DAE.lua"]);
        assert!(find_metafile(&list, "Objects3D/Spire.DAE").is_some());
    }

    /// Run [`METAFILE_SCRIPT`] in stock Lua 5.1 with `VFS.Include` returning
    /// what `file` returns, and read its chunks back the way the FFI does.
    fn metafile_json(file: &str) -> serde_json::Value {
        let lua = mlua::Lua::new();
        lua.load(format!(
            "VFS = {{ Include = function() {file} end }}\n__cb_file = 'x.lua'"
        ))
        .exec()
        .expect("the stub should load");
        let script = format!("{}{METAFILE_SCRIPT}", crate::lua::CHUNKED_RESULT);
        let out: mlua::Table = lua.load(script).eval().expect("the script should run");
        let n: usize = out
            .get::<String>("resultChunks")
            .expect("a chunk count")
            .parse()
            .expect("a number");
        let raw: String = (1..=n)
            .map(|i| out.get::<String>(format!("result{i}")).expect("a chunk"))
            .collect();
        serde_json::from_str(&raw).unwrap_or_else(|e| panic!("not JSON: {e}: {raw}"))
    }

    /// Every key the reader looks at has to survive the trip from Lua to JSON,
    /// a list as an array and a table of names as an object.
    #[test]
    fn a_metafile_table_reaches_the_reader_whole() {
        let table = metafile_json(
            r#"return {
                tex1 = "skin.png", s3ocompat = true, fliptextures = false,
                mins = { -1, -2, -3.5 }, radius = 12,
                pieces = { Turret = { offset = { 0, 5, 0 }, barrel = { rotatey = 90 } } },
            }"#,
        );
        let meta = coilbox_assimp::Metafile::from_value(&table);
        assert_eq!(meta.tex1, "skin.png");
        assert!(meta.s3o_compat);
        assert!(!meta.flip_textures);
        assert_eq!(meta.mins, Some([-1.0, -2.0, -3.5]));
        assert_eq!(meta.radius, Some(12.0));
        assert_eq!(
            table["pieces"]["Turret"]["barrel"]["rotatey"],
            serde_json::json!(90)
        );
    }

    /// The engine inverts an Assimp model's mask unless the metafile says not
    /// to, and never inverts a `.dds`.
    #[test]
    fn the_team_colour_mask_is_inverted_as_the_engine_would() {
        let tex = |source: &str| {
            vec![ModelTexture {
                source: source.to_string(),
                ..Default::default()
            }]
        };
        let meta = |value| coilbox_assimp::Metafile::from_value(&value);
        let unset = meta(serde_json::json!({}));
        let on = meta(serde_json::json!({ "invertteamcolor": true }));
        let off = meta(serde_json::json!({ "invertteamcolor": false }));
        let png = tex("unittextures/skin.png");
        assert!(team_colour_inverted("dae", &unset, &png));
        assert!(team_colour_inverted("obj", &on, &png));
        assert!(!team_colour_inverted("dae", &off, &png));
        assert!(!team_colour_inverted(
            "dae",
            &unset,
            &tex("unittextures/skin.DDS")
        ));
        // The default metafile says "invert", but only Assimp models have one.
        assert!(!team_colour_inverted("s3o", &unset, &png));
    }

    /// A name with a quote, a backslash or a control character in it must still
    /// come out as JSON the reader can parse.
    #[test]
    fn a_metafile_string_is_escaped_for_json() {
        let table = metafile_json(r#"return { tex1 = "a\"b\\c\nd" }"#);
        assert_eq!(table["tex1"], serde_json::json!("a\"b\\c\nd"));
    }

    /// A table that holds itself is cut off rather than followed for ever.
    #[test]
    fn a_metafile_table_that_holds_itself_still_ends() {
        let table = metafile_json("local t = { tex1 = 'x' }\nt.me = t\nreturn t");
        assert_eq!(table["tex1"], serde_json::json!("x"));
    }

    /// A model with nothing beside it is the common case for the other two
    /// formats, and must not be mistaken for one whose metafile failed.
    #[test]
    fn a_model_with_no_metafile_finds_nothing() {
        let list = listing(&["Objects3d/spire.dae"]);
        assert!(find_metafile(&list, "Objects3d/spire.dae").is_none());
    }

    /// A `.gltf` is drawn by the engine and unreadable here, so it has to be
    /// named rather than reported as a missing file.
    #[test]
    fn a_model_in_an_unreadable_format_is_found_so_it_can_be_named() {
        let list = listing(&["Objects3d/hover.gltf"]);
        assert_eq!(
            find_unreadable_model(&list, "hover").as_deref(),
            Some("Objects3d/hover.gltf")
        );
        assert_eq!(
            find_unreadable_model(&list, "hover.gltf").as_deref(),
            Some("Objects3d/hover.gltf")
        );
    }

    /// A unit naming a model nothing in the archive answers to keeps the older
    /// message, which is the honest one for that case.
    #[test]
    fn a_unit_with_no_model_at_all_finds_no_unreadable_one_either() {
        let list = listing(&["Objects3d/other.s3o"]);
        assert!(find_unreadable_model(&list, "hover").is_none());
    }

    #[test]
    fn objectname_is_found_in_a_subfolder() {
        let list = listing(&["Objects3D/units/goldtree.s3o"]);
        assert_eq!(
            find_model(&list, "goldtree").as_deref(),
            Some("Objects3D/units/goldtree.s3o")
        );
    }

    #[test]
    fn objectname_with_a_windows_path_resolves() {
        let list = listing(&["Objects3D/units/goldtree.s3o"]);
        assert_eq!(
            find_model(&list, "units\\GoldTree.s3o").as_deref(),
            Some("Objects3D/units/goldtree.s3o")
        );
    }

    #[test]
    fn a_model_outside_objects3d_is_not_a_model() {
        let list = listing(&["scripts/armcom.s3o"]);
        assert_eq!(find_model(&list, "armcom"), None);
    }

    /// What the archive browser asks with: the member it is showing. The one it
    /// clicked, not the one of that name the suffix search would find first.
    #[test]
    fn a_whole_member_path_resolves_to_that_member() {
        let list = listing(&[
            "Objects3D/units/tree.s3o",
            "Objects3D/features/tree.s3o",
            "Objects3D/armcom.3do",
        ]);
        assert_eq!(
            find_model(&list, "Objects3D/features/tree.s3o").as_deref(),
            Some("Objects3D/features/tree.s3o")
        );
        assert_eq!(
            find_model(&list, "objects3d/armcom.3do").as_deref(),
            Some("Objects3D/armcom.3do")
        );
    }

    /// A model an archive keeps outside `objects3d/` is still a file somebody
    /// can click, so previewing it works even though no unitdef could name it.
    #[test]
    fn a_whole_member_path_resolves_outside_objects3d() {
        let list = listing(&["scripts/armcom.s3o"]);
        assert_eq!(
            find_model(&list, "scripts/armcom.s3o").as_deref(),
            Some("scripts/armcom.s3o")
        );
    }

    /// The whole-path match only ever fires for a name that is already a model
    /// file, so an `objectname` cannot reach a member of some other kind that
    /// happens to be spelled the same.
    #[test]
    fn a_whole_path_match_needs_a_model_extension() {
        let list = listing(&["Objects3D/armcom.s3o", "scripts/armcom"]);
        assert_eq!(
            find_model(&list, "scripts/armcom").as_deref(),
            Some("Objects3D/armcom.s3o")
        );
    }

    /// A `.3do` face's name gets `00` appended. A name `teamtex.txt` claims is
    /// a team-colour region, and its file is a magenta placeholder worth
    /// nothing, so it resolves to no texture at all.
    #[test]
    fn tatex_names_take_the_suffix_unless_teamtex_claims_them() {
        let list = listing(&[
            "unittextures/tatex/arm01a00.tga",
            "unittextures/tatex/arm32lt.bmp",
        ]);
        let teamtex = vec!["arm32lt".to_string()];
        assert_eq!(
            locate_texture(&list, "3do", &teamtex, "ARM01A").as_deref(),
            Some("unittextures/tatex/arm01a00.tga")
        );
        assert_eq!(locate_texture(&list, "3do", &teamtex, "Arm32Lt"), None);
    }

    #[test]
    fn a_texture_only_a_dependency_holds_is_found_there() {
        let game = listing(&["objects3d/armsolar.3do"]);
        let dep = listing(&["unittextures/tatex/32xgouraud00.tga"]);
        let sources = [
            TextureSource {
                handle: 1,
                list: &game,
            },
            TextureSource {
                handle: 2,
                list: &dep,
            },
        ];
        let (from, member) = locate_texture_across(&sources, "3do", &[], "32xgouraud")
            .expect("found in the dependency");
        assert_eq!(from.handle, 2);
        assert_eq!(member, "unittextures/tatex/32xgouraud00.tga");
    }

    #[test]
    fn a_texture_the_game_replaces_wins_over_its_dependency() {
        let game = listing(&["unittextures/tatex/metal3b00.tga"]);
        let dep = listing(&["unittextures/tatex/metal3b00.tga"]);
        let base = listing(&["unittextures/tatex/metal3b00.tga"]);
        let sources = [
            TextureSource {
                handle: 1,
                list: &game,
            },
            TextureSource {
                handle: 2,
                list: &dep,
            },
            TextureSource {
                handle: 3,
                list: &base,
            },
        ];
        let (from, _) = locate_texture_across(&sources, "3do", &[], "metal3b").expect("found");
        assert_eq!(from.handle, 1);
        let later = [sources[1], sources[2]];
        let (from, _) = locate_texture_across(&later, "3do", &[], "metal3b").expect("found");
        assert_eq!(
            from.handle, 2,
            "an earlier dependency wins over a later one"
        );
    }

    #[test]
    fn a_texture_in_no_archive_is_not_found() {
        let game = listing(&["objects3d/armsolar.3do"]);
        let sources = [TextureSource {
            handle: 1,
            list: &game,
        }];
        assert!(locate_texture_across(&sources, "3do", &[], "missing").is_none());
    }

    #[test]
    fn a_models_texture_in_a_dependency_is_read_from_it() {
        let (us, cache) = stub_session("dep-texture");
        // The game holds the model and not the texture it names. The stub
        // answers every archive from one member set, so the listings are what
        // say which archive holds what.
        let game = listing(&["objects3d/armcom.s3o"]);
        let teamtex = Vec::new();
        let dependency = ModelArchive {
            name: "dependency.sdz".into(),
            handle: 7,
            list: listing(&["unittextures/arm.png"]),
            teamtex: Vec::new(),
        };
        let out = read_model(
            &us,
            1,
            &game,
            &teamtex,
            None,
            Some((cache.as_path(), "k")),
            World::GAME,
            "ArmCom",
            std::slice::from_ref(&dependency),
        );
        assert!(out.root.is_some(), "{:?}", out.errors);
        let tex = out.textures.first().expect("a texture");
        assert_eq!(tex.source, "unittextures/arm.png");
        assert!(!tex.file.is_empty(), "the texture was not copied out");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// Issue #4249: the digest is the identity of a cached unit picture, so a
    /// texture only a dependency holds has to be part of it.
    #[test]
    fn a_texture_only_a_dependency_holds_is_part_of_the_digest() {
        let (us, cache) = stub_session("dep-digest");
        let game = listing(&["objects3d/armcom.s3o"]);
        let dependency = ModelArchive {
            name: "dependency.sdz".into(),
            handle: 7,
            list: listing(&["unittextures/arm.png"]),
            teamtex: Vec::new(),
        };
        let without = source_digest(&us, 1, &game, "ArmCom", &[]).expect("digest");
        let with = source_digest(&us, 1, &game, "ArmCom", std::slice::from_ref(&dependency))
            .expect("digest");
        assert_eq!(without.1, with.1, "the model is the game's either way");
        assert_ne!(without.0, with.0, "the dependency's texture was left out");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// Issue #4260: a unit whose model only a dependency holds got no digest,
    /// so it was skipped as having no model and never got a picture.
    #[test]
    fn a_model_only_a_dependency_holds_has_a_digest() {
        let (us, cache) = stub_session("dep-model-digest");
        let game = listing(&["unittextures/other.png"]);
        let dependency = ModelArchive {
            name: "dependency.sdz".into(),
            handle: 7,
            list: listing(&["objects3d/armcom.s3o"]),
            teamtex: Vec::new(),
        };
        assert!(source_digest(&us, 1, &game, "ArmCom", &[]).is_err());
        let fallbacks = std::slice::from_ref(&dependency);
        let (_, member) = source_digest(&us, 1, &game, "ArmCom", fallbacks).expect("digest");
        assert_eq!(member, "objects3d/armcom.s3o");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn an_s3o_texture_resolves_by_name_then_by_stem() {
        let list = listing(&[
            "unittextures/lego2skin_explorer.dds",
            "UnitTextures/armcom.dds",
        ]);
        assert_eq!(
            locate_texture(&list, "s3o", &[], "lego2skin_explorer.dds").as_deref(),
            Some("unittextures/lego2skin_explorer.dds")
        );
        // Header says `.tga`, archive ships `.dds`.
        assert_eq!(
            locate_texture(&list, "s3o", &[], "armcom.tga").as_deref(),
            Some("UnitTextures/armcom.dds")
        );
        assert_eq!(locate_texture(&list, "s3o", &[], "missing.dds"), None);
    }

    #[test]
    fn cache_file_name_is_one_flat_segment_keeping_the_extension() {
        let name = cache_file_name("abcd", "UnitTextures/Lego Skin.DDS", "DDS");
        assert_eq!(
            name,
            format!("v{CACHE_VERSION}-abcd_unittextures_lego_skin_dds.dds")
        );
        assert!(!name.contains('/'));
    }

    /// The sweep in `tauri-plugin-coilbox-unitsync/src/modelcache.rs` tells a
    /// current file from an orphan by this exact prefix, so it has to be at the
    /// front of the name and it has to spell the real constant.
    #[test]
    fn cache_file_name_starts_with_the_literal_cache_version() {
        let name = cache_file_name("abcd", "unittextures/skin.dds", "dds");
        assert!(
            name.starts_with(&format!("v{CACHE_VERSION}-")),
            "got: {name}"
        );
    }

    /// The sweep in `modelcache.rs` reads this record back by name and field,
    /// so both are pinned here.
    #[test]
    fn a_key_s_source_record_names_the_archive_it_was_worked_out_from() {
        let dir = std::env::temp_dir().join(format!("coilbox-source-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        record_source(&dir, "abcd", Path::new("/games/ba.sdz"), 42, 1700000000);

        let raw = std::fs::read_to_string(dir.join(format!("v{CACHE_VERSION}-abcd.source")))
            .expect("the record was written");
        let back: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(back["path"], "/games/ba.sdz");
        assert_eq!(back["size"], 42);
        assert_eq!(back["mtime"], 1700000000);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A transcoded texture is named for what it was written as, not what it
    /// came from, so the webview picks a loader that can read it and the asset
    /// protocol puts an image content type on it.
    #[test]
    fn a_transcoded_texture_is_named_png() {
        assert_eq!(
            cache_file_name("abcd", "unittextures/tatex/glow00.bmp", "bmp"),
            format!("v{CACHE_VERSION}-abcd_unittextures_tatex_glow00_bmp.png")
        );
        assert_eq!(
            cache_file_name("abcd", "unittextures/tatex/arm01a00.tga", "tga"),
            format!("v{CACHE_VERSION}-abcd_unittextures_tatex_arm01a00_tga.png")
        );
        // Every extension `to_webview_format` re-encodes belongs on the list, in
        // whichever case the artist happened to save it in.
        for ext in ["tif", "tiff", "pcx", "BMP", "TGA", "TIF"] {
            let name = cache_file_name("abcd", &format!("unittextures/skin.{ext}"), ext);
            assert!(name.ends_with(".png"), "got: {name}");
        }
    }

    /// The whole point of the cache (issue #1676): the second model to draw
    /// with an atlas does not read it again. Splinter Faction is 158 units on
    /// one 64 MiB `.dds`, so this is the difference between 64 MiB of reads and
    /// 10 GB of them.
    #[test]
    fn a_texture_a_second_model_draws_with_is_not_read_again() {
        let reads = RefCell::new(Vec::<String>::new());
        let mut cache = TextureCache::new(1024);
        let mut read = |member: &str| {
            cache.get(member, || {
                reads.borrow_mut().push(member.to_string());
                Some(vec![7u8; 16])
            })
        };

        assert_eq!(read("unittextures/atlas.dds").unwrap().len(), 16);
        assert_eq!(read("unittextures/atlas.dds").unwrap().len(), 16);
        assert_eq!(read("unittextures/other.dds").unwrap().len(), 16);
        assert_eq!(read("unittextures/atlas.dds").unwrap().len(), 16);
        assert_eq!(
            *reads.borrow(),
            vec!["unittextures/atlas.dds", "unittextures/other.dds"]
        );
    }

    /// The identity rests on the cache handing back the bytes the archive gave,
    /// so a hit and a miss are the same digest input. A cache that returned the
    /// wrong member's bytes would move every digest that touched it, and every
    /// render already uploaded would become unreachable.
    #[test]
    fn a_hit_returns_the_bytes_that_member_was_read_as() {
        let mut cache = TextureCache::new(1024);
        let read = |bytes: &'static [u8]| move || Some(bytes.to_vec());
        assert_eq!(*cache.get("a.dds", read(b"aaa")).unwrap(), b"aaa".to_vec());
        assert_eq!(*cache.get("b.dds", read(b"bb")).unwrap(), b"bb".to_vec());
        // Both again, with a reader that would give the wrong answer if it ran.
        assert_eq!(*cache.get("a.dds", read(b"xxx")).unwrap(), b"aaa".to_vec());
        assert_eq!(*cache.get("b.dds", read(b"yy")).unwrap(), b"bb".to_vec());
    }

    /// A texture that did not read is not remembered as missing, so a caller
    /// asking again pays a lookup rather than getting a stale "no".
    #[test]
    fn a_member_that_does_not_read_holds_nothing() {
        let mut cache = TextureCache::new(1024);
        assert!(cache.get("gone.dds", || None).is_none());
        assert_eq!(cache.entries.len(), 0);
        assert_eq!(cache.bytes, 0);
    }

    /// The bound on what a batch holds. Without it a game with hundreds of
    /// distinct unit textures would keep every one of them for the length of the
    /// run, which is a roster's worth of art resident to digest a roster.
    #[test]
    fn the_cache_evicts_the_least_recently_used_once_it_is_over_budget() {
        let mut cache = TextureCache::new(100);
        let read = |n: usize| move || Some(vec![0u8; n]);
        cache.get("a", read(40));
        cache.get("b", read(40));
        // Touching `a` makes `b` the least recently used one.
        cache.get("a", read(40));
        cache.get("c", read(40));
        assert_eq!(cache.bytes, 80);
        let held: Vec<&str> = cache.entries.iter().map(|(key, _)| key.as_str()).collect();
        assert_eq!(held, vec!["a", "c"]);

        // A texture bigger than the whole budget is still handed back rather
        // than read and thrown away.
        assert_eq!(cache.get("huge", read(500)).unwrap().len(), 500);
        assert_eq!(cache.bytes, 500);
    }

    /// Only the formats a webview cannot read are re-encoded. A `.dds` above
    /// all must reach the GPU still compressed.
    #[test]
    fn only_the_legacy_formats_are_transcoded() {
        assert!(to_webview_format("dds", b"not really a dds", true).is_none());
        assert!(to_webview_format("png", b"not really a png", true).is_none());
        assert!(to_webview_format("jpg", b"not really a jpeg", true).is_none());
        // Undecodable bytes fall through to being written as they are, rather
        // than the texture going missing.
        assert!(to_webview_format("bmp", b"not really a bmp", true).is_none());
        assert!(to_webview_format("pcx", b"not really a pcx", true).is_none());
    }

    /// The archive spells an extension however the artist saved it, and 1086 of
    /// the installed games' 1680 `.bmp` textures are `.BMP`. Every one of those
    /// used to be written through raw (issue #1915).
    #[test]
    fn an_upper_case_extension_is_transcoded_like_any_other() {
        let png = to_webview_format("TGA", &tga_rgba(), true).expect("a .TGA is transcoded");
        assert_eq!(
            image::load_from_memory(&png)
                .expect("the output is a png")
                .color(),
            image::ColorType::Rgba8
        );
    }

    /// One 2 by 1 uncompressed 32-bit TGA: an opaque red pixel and a
    /// transparent green one. Written bottom-up, which is what the games ship.
    fn tga_rgba() -> Vec<u8> {
        let mut raw = vec![0u8; 18];
        raw[2] = 2; // uncompressed true colour
        raw[12] = 2; // width
        raw[14] = 1; // height
        raw[16] = 32; // bits a pixel
        raw[17] = 8; // eight alpha bits
        raw.extend_from_slice(&[0, 0, 0xff, 0xff]); // BGRA: opaque red
        raw.extend_from_slice(&[0, 0xff, 0, 0x00]); // BGRA: transparent green
        raw
    }

    /// The team-colour mask an `.s3o` keeps in its first texture's alpha, which
    /// is the whole reason a unit has markings rather than being painted in the
    /// player's colour from end to end.
    #[test]
    fn an_s3o_texture_keeps_its_alpha_through_the_transcode() {
        let png = to_webview_format("tga", &tga_rgba(), true).expect("a tga is transcoded");
        let img = image::load_from_memory(&png).expect("the output is a png");
        assert_eq!(img.color(), image::ColorType::Rgba8);
        let rgba = img.to_rgba8();
        assert_eq!(rgba.get_pixel(0, 0).0, [0xff, 0, 0, 0xff]);
        assert_eq!(rgba.get_pixel(1, 0).0, [0, 0xff, 0, 0x00]);
    }

    /// A `.3do` keeps reflectivity in the same channel, and coilbox draws no
    /// reflections, so the alpha is dead weight on every legacy game's atlas.
    #[test]
    fn a_3do_texture_drops_its_alpha() {
        let png = to_webview_format("tga", &tga_rgba(), false).expect("a tga is transcoded");
        let img = image::load_from_memory(&png).expect("the output is a png");
        assert_eq!(img.color(), image::ColorType::Rgb8);
    }

    /// A `.pcx` model texture is the third format of the legacy era, and a
    /// webview renders it no better than the other two.
    #[test]
    fn a_pcx_texture_is_re_encoded_as_png() {
        // One red pixel: a 128-byte header then three 8-bit planes. 0xff cannot
        // travel as a literal, so the red plane goes out as a run of one.
        let mut raw = vec![0u8; 128];
        raw[0] = 0x0a;
        raw[1] = 5;
        raw[2] = 1;
        raw[3] = 8;
        raw[65] = 3;
        raw[66] = 1;
        raw.extend_from_slice(&[0xc1, 0xff, 0x00, 0x00]);

        let png = to_webview_format("pcx", &raw, false).expect("a pcx is transcoded");
        let img = image::load_from_memory(&png).expect("the output is a png");
        assert_eq!(img.to_rgba8().get_pixel(0, 0).0, [0xff, 0, 0, 255]);
    }

    /// A `.tif` is the format that made this a platform bug rather than a bug:
    /// macOS's webview decodes one and the other two do not, so Basically OTA's
    /// `CORE_T1_BOT_Crasher` drew painted here and bare there (issue #1915).
    /// Alpha survives, because both its textures are `.tif` and the engine reads
    /// the second one's alpha as the unit's cut-out mask.
    #[test]
    fn a_tif_texture_is_re_encoded_as_png_with_its_alpha() {
        let mut src = image::RgbaImage::from_pixel(2, 1, image::Rgba([0xff, 0, 0, 0xff]));
        src.put_pixel(1, 0, image::Rgba([0, 0xff, 0, 0x00]));
        let mut tiff = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(src)
            .write_to(&mut tiff, image::ImageFormat::Tiff)
            .expect("encode a tiff");
        let tiff = tiff.into_inner();

        let png = to_webview_format("tif", &tiff, true).expect("a tif is transcoded");

        let img = image::load_from_memory(&png).expect("the output is a png");
        assert_eq!(img.color(), image::ColorType::Rgba8);
        let rgba = img.to_rgba8();
        assert_eq!(rgba.get_pixel(0, 0).0, [0xff, 0, 0, 0xff]);
        assert_eq!(rgba.get_pixel(1, 0).0[3], 0x00);
        // Both spellings, and undecodable bytes still fall through to being
        // written as they arrived rather than the texture going missing.
        assert!(to_webview_format("tiff", &tiff, true).is_some());
        assert!(to_webview_format("tif", b"II not really a tiff", true).is_none());
    }

    #[test]
    fn cache_file_name_passes_a_normal_extension_through_lower_cased() {
        let name = cache_file_name("abc123", "unittextures/skin.PNG", "PNG");
        assert!(name.ends_with(".png"), "got: {name}");
    }

    /// A zip entry named `unittextures/logo.png/x` gives `rsplit_once('.')` an
    /// extension of `png/x`. Written unchanged it would send the cache write to
    /// a directory that does not exist, so the file is never written and the
    /// texture never appears.
    #[test]
    fn cache_file_name_falls_back_to_bin_for_an_extension_with_a_slash() {
        let name = cache_file_name("abc123", "unittextures/logo.png/x", "png/x");
        assert!(name.ends_with(".bin"), "got: {name}");
        assert!(!name.contains('/'), "got: {name}");
    }

    /// A zip entry named `unittextures/skin.d:ds` gives an extension of `d:ds`.
    /// A colon fails outright on Windows, and on NTFS a colon in the middle of a
    /// name selects an alternate data stream rather than the file.
    #[test]
    fn cache_file_name_falls_back_to_bin_for_an_extension_with_a_colon() {
        let name = cache_file_name("abc123", "unittextures/skin.d:ds", "d:ds");
        assert!(name.ends_with(".bin"), "got: {name}");
        assert!(!name.contains(':'), "got: {name}");
    }

    // ------------------------------------------------------- palette

    fn a_palette() -> coilbox_3do::Palette {
        let mut palette = [[0u8; 3]; 256];
        palette[3] = [10, 20, 30];
        palette
    }

    fn palette_face(entry: i32) -> coilbox_3do::Primitive {
        coilbox_3do::Primitive {
            indices: vec![0, 1, 2],
            texture: coilbox_3do::Texture::Palette(entry),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: vec![[0.0, 1.0, 0.0]; 3],
        }
    }

    fn named_face(name: &str) -> coilbox_3do::Primitive {
        coilbox_3do::Primitive {
            indices: vec![0, 1, 2],
            texture: coilbox_3do::Texture::Name(name.into()),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: vec![[0.0, 1.0, 0.0]; 3],
        }
    }

    fn a_piece(primitives: Vec<coilbox_3do::Primitive>) -> coilbox_3do::Piece {
        coilbox_3do::Piece {
            name: "body".into(),
            offset: [0.0, 0.0, 0.0],
            vertices: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 0.0, 1.0]],
            primitives,
            children: Vec::new(),
        }
    }

    /// The UVs of the one face in a single-face model, two floats a corner.
    fn uvs_of_one_face(corners: usize) -> Vec<f32> {
        let mut root = a_piece(vec![coilbox_3do::Primitive {
            indices: (0..corners as u32).collect(),
            texture: coilbox_3do::Texture::Name("arm2".into()),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: vec![[0.0, 1.0, 0.0]; corners],
        }]);
        root.vertices = (0..corners).map(|i| [i as f32, 0.0, 0.0]).collect();
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root,
        };
        let out = from_3do("objects3d/armcom.3do", &model, None);
        out.root.expect("root").groups[0].uvs.clone()
    }

    #[test]
    fn a_triangle_takes_the_first_three_corners_of_its_texture() {
        assert_eq!(uvs_of_one_face(3), vec![0.0, 0.0, 1.0, 0.0, 1.0, 1.0]);
    }

    #[test]
    fn a_quad_takes_all_four_corners_of_its_texture() {
        assert_eq!(
            uvs_of_one_face(4),
            vec![0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0]
        );
    }

    /// The engine's `S3DOPiece::PostProcessGeometry` gives every vertex of a
    /// face with more than four corners the texture's top left, so the whole
    /// face is one colour in game (issue #4240).
    #[test]
    fn a_face_with_more_than_four_corners_is_all_the_textures_top_left() {
        assert_eq!(uvs_of_one_face(5), vec![0.0; 10]);
        assert_eq!(uvs_of_one_face(6), vec![0.0; 12]);
    }

    #[test]
    fn resolve_palette_entry_reads_the_table_by_index() {
        let palette = a_palette();
        assert_eq!(resolve_palette_entry(Some(&palette), 3), Some([10, 20, 30]));
    }

    #[test]
    fn resolve_palette_entry_refuses_a_negative_or_out_of_range_index() {
        let palette = a_palette();
        assert_eq!(resolve_palette_entry(Some(&palette), -1), None);
        assert_eq!(resolve_palette_entry(Some(&palette), 256), None);
    }

    #[test]
    fn resolve_palette_entry_refuses_with_no_table_at_all() {
        assert_eq!(resolve_palette_entry(None, 3), None);
    }

    /// The specimen this issue is about: a face naming a palette entry the
    /// table holds draws in that entry's colour, batched under its own
    /// synthetic texture rather than the grey placeholder.
    #[test]
    fn a_resolved_palette_face_is_drawn_in_its_own_colour_and_not_counted() {
        let palette = a_palette();
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: a_piece(vec![palette_face(3)]),
        };

        let out = from_3do("objects3d/armcom.3do", &model, Some(&palette));

        assert_eq!(out.palette_faces, 0);
        let group = &out.root.expect("root").groups[0];
        assert_eq!(group.texture.as_deref(), Some("/palette/3"));
        let texture = out
            .textures
            .iter()
            .find(|t| t.name == "/palette/3")
            .expect("the resolved entry is in the texture list");
        assert_eq!(texture.palette_colour, Some([10, 20, 30]));
        assert!(texture.source.is_empty(), "nothing in the archive backs it");
    }

    /// An index the table does not have, either because there is no
    /// `palette.pal` in the archive or the file names an entry past 255, is
    /// still drawn plain and still counted, exactly as an untextured face
    /// always has been.
    #[test]
    fn an_unresolved_palette_face_falls_back_to_the_grey_placeholder_and_is_counted() {
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: a_piece(vec![palette_face(9)]),
        };

        let out = from_3do("objects3d/armcom.3do", &model, None);

        assert_eq!(out.palette_faces, 1);
        let group = &out.root.expect("root").groups[0];
        assert_eq!(group.texture, None);
        assert!(out.textures.is_empty());
    }

    /// A face naming an empty string is not the same as one naming nothing at
    /// all (issue #2610): it gets its own texture entry and batch, same as a
    /// real name would, rather than falling into the untextured (`None`)
    /// group above.
    #[test]
    fn an_empty_named_face_gets_its_own_texture_entry() {
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: a_piece(vec![named_face("")]),
        };

        let out = from_3do("objects3d/armcom.3do", &model, None);

        assert_eq!(out.palette_faces, 0);
        let group = &out.root.expect("root").groups[0];
        assert_eq!(group.texture.as_deref(), Some(""));
        assert_eq!(out.textures.len(), 1);
        assert_eq!(out.textures[0].name, "");
    }

    /// Once resolution has run, an empty name is reported as `"00"`, the name
    /// it actually resolves to, rather than the blank the file stores
    /// (issue #2610). `ModelGroup::texture` is rewritten alongside
    /// `ModelTexture::name` so the viewer's own lookup between the two still
    /// lines up.
    #[test]
    fn rename_empty_textures_turns_a_blank_name_into_00() {
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: a_piece(vec![named_face(""), named_face("arm2")]),
        };
        let mut out = from_3do("objects3d/armcom.3do", &model, None);

        rename_empty_textures(&mut out);

        assert!(
            out.textures.iter().all(|t| !t.name.is_empty()),
            "no texture name should ever be reported blank"
        );
        assert!(out.textures.iter().any(|t| t.name == "00"));
        assert!(out.textures.iter().any(|t| t.name == "arm2"));
        let groups = &out.root.expect("root").groups;
        assert!(groups.iter().any(|g| g.texture.as_deref() == Some("00")));
        assert!(groups.iter().any(|g| g.texture.as_deref() == Some("arm2")));
    }

    /// Two faces naming the same entry share one material rather than one
    /// each, the same way two faces naming the same real texture do.
    #[test]
    fn two_faces_sharing_a_palette_entry_share_one_texture() {
        let palette = a_palette();
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: a_piece(vec![palette_face(3), palette_face(3)]),
        };

        let out = from_3do("objects3d/armcom.3do", &model, Some(&palette));

        assert_eq!(out.textures.len(), 1);
        assert_eq!(out.root.expect("root").groups.len(), 1);
    }

    // ---- a cached model mounts nothing (issue #3724)

    use crate::ffi::stub::{calls, install, World};

    fn stub_session(tag: &str) -> (Unitsync, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-unitmodel-test-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        install(World::with_game(&dir.join("games")));
        (Unitsync::stub(), dir.join("cache"))
    }

    fn files_ending(dir: &std::path::Path, suffix: &str) -> Vec<std::path::PathBuf> {
        std::fs::read_dir(dir)
            .expect("cache dir")
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.to_string_lossy().ends_with(suffix))
            .collect()
    }

    #[test]
    fn a_cached_model_does_not_mount_the_game() {
        let (us, cache) = stub_session("hit");
        let fresh = render_with(&us, World::GAME, "ArmCom", Some(&cache));
        assert!(fresh.root.is_some(), "{:?}", fresh.errors);
        assert_eq!(calls("AddAllArchives"), 1, "a miss mounts the game");
        assert_eq!(calls("OpenArchive"), 1);

        let cached = render_with(&us, World::GAME, "ArmCom", Some(&cache));
        assert_eq!(calls("AddAllArchives"), 1, "a hit mounted the game");
        assert_eq!(calls("OpenArchive"), 1, "a hit opened the archive");
        assert_eq!(
            serde_json::to_value(&fresh).unwrap(),
            serde_json::to_value(&cached).unwrap()
        );
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn a_changed_archive_is_read_again() {
        let (us, cache) = stub_session("changed");
        render_with(&us, World::GAME, "ArmCom", Some(&cache));
        let archive = cache.parent().unwrap().join("games").join(World::GAME);
        std::fs::write(&archive, b"a game archive, now a different size").expect("rewrite");

        render_with(&us, World::GAME, "ArmCom", Some(&cache));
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
        render_with(&us, World::GAME, "ArmCom", Some(&cache));
        let records = files_ending(&cache, ".entry");
        assert_eq!(records.len(), 1, "the first read stored a record");
        let mut value: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&records[0]).unwrap()).unwrap();
        value["version"] = serde_json::json!(0);
        std::fs::write(&records[0], value.to_string()).unwrap();

        render_with(&us, World::GAME, "ArmCom", Some(&cache));
        assert_eq!(calls("AddAllArchives"), 2, "an old record was served");
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    /// The model names a texture file, so a hit whose texture was swept away
    /// would draw a model with a missing skin and nothing to say why.
    #[test]
    fn a_model_whose_texture_file_is_gone_is_read_again() {
        let (us, cache) = stub_session("texture");
        let fresh = render_with(&us, World::GAME, "ArmCom", Some(&cache));
        let texture = &fresh.textures[0].file;
        assert!(!texture.is_empty());
        std::fs::remove_file(cache.join(texture)).expect("drop the texture");

        let again = render_with(&us, World::GAME, "ArmCom", Some(&cache));
        assert_eq!(calls("AddAllArchives"), 2, "served a model with no texture");
        assert!(cache.join(&again.textures[0].file).is_file());
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }
}
