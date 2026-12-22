//! Builds small archives, maps and sections, so no file from either game has to
//! be in the repo.

use std::io::Write;

use flate2::write::ZlibEncoder;
use flate2::Compression;

pub const TRAILER: &[u8] = b"Copyright 1997 Cavedog Entertainment";

#[derive(Clone, Copy, PartialEq)]
pub enum Pack {
    Stored,
    Lz77,
    Zlib,
}

pub fn words(values: &[u32]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect()
}

pub fn put(bytes: &mut [u8], at: usize, value: u32) {
    bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

/// Plain bytes, except that a run of one byte becomes matches one byte back.
fn lz77(data: &[u8]) -> Vec<u8> {
    let mut items: Vec<Vec<u8>> = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let run = data[i..].iter().take_while(|&&b| b == data[i]).count();
        items.push(vec![data[i]]);
        // The window is filled from 1, so this byte is at `i + 1`.
        let from = (i + 1) % 4096;
        i += 1;
        // Position 0 would end the data.
        if from != 0 && run > 3 {
            let len = (run - 1).min(17);
            let pair = (from as u16) << 4 | (len as u16 - 2);
            items.push(pair.to_le_bytes().to_vec());
            i += len;
        }
    }
    items.push(vec![0, 0]);
    let mut out = Vec::new();
    for group in items.chunks(8) {
        let flags = group
            .iter()
            .enumerate()
            .map(|(bit, item)| u8::from(item.len() == 2) << bit)
            .sum();
        out.push(flags);
        out.extend(group.concat());
    }
    out
}

/// One `SQSH` block.
pub fn chunk(data: &[u8], pack: Pack, scrambled: bool) -> Vec<u8> {
    let mut packed = match pack {
        Pack::Stored => data.to_vec(),
        Pack::Lz77 => lz77(data),
        Pack::Zlib => {
            let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(data).unwrap();
            encoder.finish().unwrap()
        }
    };
    if scrambled {
        for (i, byte) in packed.iter_mut().enumerate() {
            *byte = (*byte ^ i as u8).wrapping_add(i as u8);
        }
    }
    let mut out = b"SQSH".to_vec();
    out.extend([2, pack as u8, u8::from(scrambled)]);
    let sum = packed.iter().map(|&byte| u32::from(byte)).sum();
    out.extend(words(&[packed.len() as u32, data.len() as u32, sum]));
    out.extend(packed);
    out
}

/// A folder or a file, to put in an archive.
pub enum Node<'a> {
    Folder(&'a str, Vec<Node<'a>>),
    File(&'a str, Vec<u8>, Pack),
}

pub fn file(name: &str, data: impl Into<Vec<u8>>) -> Node<'_> {
    Node::File(name, data.into(), Pack::Lz77)
}

/// A version 1 archive, enciphered with the key Cavedog used.
pub fn ta_archive(root: &[Node]) -> Vec<u8> {
    ta_archive_with_key(root, 0xbf)
}

pub fn ta_archive_with_key(root: &[Node], seed: u8) -> Vec<u8> {
    let mut directory = vec![0; 20];
    let mut files = Vec::new();
    ta_folder(root, &mut directory, &mut files);

    let mut out = directory;
    for (details, data, pack) in files {
        let at = out.len() as u32;
        put(&mut out, details, at);
        if pack == Pack::Stored {
            out.extend(data);
        } else {
            let chunks: Vec<_> = data.chunks(65536).map(|c| chunk(c, pack, true)).collect();
            for chunk in &chunks {
                out.extend(words(&[chunk.len() as u32]));
            }
            out.extend(chunks.concat());
        }
    }
    // Where the directory ends does not matter to the reader, as long as it
    // covers the directory, so the whole file can be one enciphered stretch.
    let end = out.len() as u32;
    if !matches!(seed, 0 | 0xff) {
        for (i, byte) in out.iter_mut().enumerate().skip(20) {
            *byte ^= i as u8 ^ seed.rotate_left(2);
        }
    }
    out[..4].copy_from_slice(b"HAPI");
    for (i, value) in [0x10000, end, u32::from(seed), 20].into_iter().enumerate() {
        put(&mut out, 4 + i * 4, value);
    }
    out.extend(TRAILER);
    out
}

type Pending = (usize, Vec<u8>, Pack);

fn ta_folder(nodes: &[Node], out: &mut Vec<u8>, files: &mut Vec<Pending>) {
    let list = out.len() + 8;
    out.extend(words(&[nodes.len() as u32, list as u32]));
    out.resize(list + nodes.len() * 9, 0);
    for (i, node) in nodes.iter().enumerate() {
        let entry = list + i * 9;
        let name_at = out.len() as u32;
        put(out, entry, name_at);
        let (Node::Folder(name, _) | Node::File(name, _, _)) = node;
        out.extend(name.bytes().chain([0]));
        let details = out.len() as u32;
        put(out, entry + 4, details);
        match node {
            Node::Folder(_, inside) => {
                out[entry + 8] = 1;
                ta_folder(inside, out, files);
            }
            Node::File(_, data, pack) => {
                files.push((out.len(), data.clone(), *pack));
                out.extend(words(&[0, data.len() as u32]));
                out.push(*pack as u8);
            }
        }
    }
}

/// A version 2 archive. `packed` compresses its two lists.
pub fn kingdoms_archive(root: &[Node], packed: bool) -> Vec<u8> {
    let mut out = vec![0; 32];
    let mut names = vec![0];
    let mut directory = vec![0; 20];
    kingdoms_folder(root, 0, &mut directory, &mut names, &mut out);

    let mut header = Vec::new();
    for list in [directory, names] {
        let list = if packed {
            chunk(&list, Pack::Zlib, true)
        } else {
            list
        };
        header.extend(words(&[out.len() as u32, list.len() as u32]));
        out.extend(list);
    }
    out[..4].copy_from_slice(b"HAPI");
    put(&mut out, 4, 0x20000);
    out[8..24].copy_from_slice(&header);
    out
}

fn kingdoms_folder(
    nodes: &[Node],
    record: usize,
    directory: &mut Vec<u8>,
    names: &mut Vec<u8>,
    out: &mut Vec<u8>,
) {
    let mut name_at = |name: &str| {
        let at = names.len() as u32;
        names.extend(name.bytes().chain([0]));
        at
    };
    let mut folders = Vec::new();
    let mut files = Vec::new();
    for node in nodes {
        match node {
            Node::Folder(name, inside) => folders.push((name_at(name), inside)),
            Node::File(name, data, pack) => {
                let (stored, size) = match pack {
                    Pack::Stored => (data.clone(), 0),
                    pack => {
                        let chunk = chunk(data, *pack, false);
                        let size = chunk.len() as u32;
                        (chunk, size)
                    }
                };
                let at = out.len() as u32;
                files.extend(words(&[name_at(name), at, data.len() as u32, size, 0, 0]));
                out.extend(stored);
            }
        }
    }
    let first_folder = directory.len();
    directory.resize(first_folder + folders.len() * 20, 0);
    put(directory, record + 4, first_folder as u32);
    put(directory, record + 8, folders.len() as u32);
    let first_file = directory.len() as u32;
    put(directory, record + 12, first_file);
    put(directory, record + 16, files.len() as u32 / 24);
    directory.extend(files);
    for (i, (name, inside)) in folders.into_iter().enumerate() {
        let record = first_folder + i * 20;
        put(directory, record, name);
        kingdoms_folder(inside, record, directory, names, out);
    }
}

/// Two tiles, one all 7 and the other all 9.
fn two_tiles() -> Vec<u8> {
    [[7; 1024], [9; 1024]].concat()
}

fn feature_name(number: u32, name: &str) -> Vec<u8> {
    let mut entry = words(&[number]);
    entry.extend(name.bytes().chain([0]));
    // Cavedog's tools leave rubbish after the name.
    entry.resize(132, b'?');
    entry
}

/// Appends `part` and returns where it starts.
fn append(out: &mut Vec<u8>, part: &[u8]) -> u32 {
    let at = out.len() as u32;
    out.extend(part);
    at
}

/// Where the first number of the tile grid is in [`ta_map`].
pub const TA_MAP_GRID: usize = 64;

/// 4 by 2 cells on 2 by 1 tiles, with a feature, a hole and two odd numbers.
pub fn ta_map() -> Vec<u8> {
    let mut out = vec![0; 64];
    let grid = append(&mut out, &[1, 0, 0, 0]);
    let features: [u16; 8] = [0xffff, 1, 0xfffc, 0xfffe, 0, 2, 0xffff, 0xffff];
    let cells: Vec<u8> = (10..)
        .zip(features)
        .flat_map(|(height, feature)| {
            let [low, high] = feature.to_le_bytes();
            [height, low, high, 0]
        })
        .collect();
    let cells = append(&mut out, &cells);
    let tiles = append(&mut out, &two_tiles());
    let names = [feature_name(0, "Tree1"), feature_name(1, "Rock2")].concat();
    let names = append(&mut out, &names);
    let minimap = append(&mut out, &[words(&[2, 1]), vec![5, 0x64]].concat());
    let header = [
        0x2000, 4, 2, grid, cells, tiles, 2, 2, names, 75, minimap, 1,
    ];
    out[..48].copy_from_slice(&words(&header));
    out
}

/// 4 by 2 cells on two squares cut from two pictures.
pub fn kingdoms_map() -> Vec<u8> {
    let mut out = vec![0; 48];
    let heights = append(&mut out, &[1, 2, 3, 4, 5, 6, 7, 8]);
    let features: [u16; 8] = [0xffff, 0, 0xff00, 1, 0xffff, 0xffff, 0xffff, 0xffff];
    let features: Vec<u8> = features.into_iter().flat_map(u16::to_le_bytes).collect();
    let features = append(&mut out, &features);
    let names = append(&mut out, &feature_name(0, "SacredStone"));
    let pictures = append(&mut out, &words(&[0x1a2b, 0xdead_beef]));
    let columns = append(&mut out, &[3, 4]);
    let rows = append(&mut out, &[5, 6]);
    let minimap = append(&mut out, &[words(&[1, 2]), vec![8, 9]].concat());
    let header = [
        0x4000, 4, 2, 60, heights, features, names, 1, pictures, columns, rows, minimap,
    ];
    out[..48].copy_from_slice(&words(&header));
    out
}

/// Where the tile grid is in [`section`].
pub const SECTION_GRID: usize = 28 + 2 * 1024;

/// 2 by 1 tiles.
pub fn section(version: u32) -> Vec<u8> {
    let mut out = vec![0; 28];
    let tiles = append(&mut out, &two_tiles());
    let grid = append(&mut out, &[0, 0, 1, 0]);
    for height in 20..28 {
        out.extend([height, 0xff, 0xff, 0]);
        if version == 2 {
            out.extend([0; 4]);
        }
    }
    let minimap = append(&mut out, &[0; 128 * 128]);
    let header = [version, minimap, 2, tiles, 2, 1, grid];
    out[..28].copy_from_slice(&words(&header));
    out
}
