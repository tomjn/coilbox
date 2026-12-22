use crate::build::{file, kingdoms_archive, put, ta_archive, ta_archive_with_key, Node, Pack};
use coilbox_ta::{Archive, Error, Version};

/// More than one 64 KiB block, with runs for LZ77 to find and noise between.
fn long_file() -> Vec<u8> {
    (0..150_000u32)
        .map(|i| {
            if i % 300 < 200 {
                b'a'
            } else {
                ((i * 7919) >> 5) as u8
            }
        })
        .collect()
}

fn one_of_each() -> Vec<Node<'static>> {
    let packs = [
        ("stored.txt", Pack::Stored),
        ("lz77.txt", Pack::Lz77),
        ("zlib.txt", Pack::Zlib),
    ];
    let files = packs
        .into_iter()
        .map(|(name, pack)| Node::File(name, long_file(), pack))
        .collect();
    vec![Node::Folder("Maps", files), file("empty.txt", "")]
}

fn assert_holds_one_of_each(archive: &Archive) {
    let paths: Vec<_> = archive.entries().iter().map(|entry| entry.path()).collect();
    assert_eq!(paths.len(), 4, "{paths:?}");
    for name in ["stored.txt", "lz77.txt", "zlib.txt"] {
        let path = format!("Maps/{name}");
        assert!(paths.contains(&path.as_str()), "{paths:?}");
        assert_eq!(archive.entry(&path).unwrap().size(), 150_000);
        assert!(
            archive.read(&path).unwrap().unwrap() == long_file(),
            "{path}"
        );
    }
    assert_eq!(archive.read("empty.txt").unwrap().unwrap(), b"");
}

#[test]
fn ta_archive_unpacks_every_kind_of_compression() {
    let archive = Archive::from_bytes(ta_archive(&one_of_each())).unwrap();
    assert_eq!(archive.version(), Version::Ta);
    assert_holds_one_of_each(&archive);
    assert!(archive.has_trailer().unwrap());
}

#[test]
fn ta_archive_without_a_cipher_is_read_as_it_is() {
    for key in [0, 0xff] {
        let archive = Archive::from_bytes(ta_archive_with_key(&one_of_each(), key)).unwrap();
        assert_holds_one_of_each(&archive);
    }
}

#[test]
fn kingdoms_archive_unpacks_every_kind_of_compression() {
    for packed in [false, true] {
        let archive = Archive::from_bytes(kingdoms_archive(&one_of_each(), packed)).unwrap();
        assert_eq!(archive.version(), Version::Kingdoms);
        assert_holds_one_of_each(&archive);
    }
}

#[test]
fn archive_on_disk_reads_like_one_in_memory() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("a.hpi");
    std::fs::write(&path, ta_archive(&one_of_each())).unwrap();
    assert_holds_one_of_each(&Archive::open(&path).unwrap());
    assert!(matches!(
        Archive::open(folder.path().join("missing.hpi")),
        Err(Error::Io { .. })
    ));
}

#[test]
fn letter_case_and_slashes_do_not_matter() {
    let archive = Archive::from_bytes(ta_archive(&[Node::Folder(
        "Units",
        vec![file("ARMCOM.fbi", "x")],
    )]))
    .unwrap();
    assert!(archive.read(r"units\armcom.FBI").unwrap().is_some());
    assert!(archive.read("units/other.fbi").unwrap().is_none());
    assert!(archive.read("units").unwrap().is_none());
}

#[test]
fn last_of_two_names_that_differ_in_case_wins() {
    let nodes = [file("A.txt", "first"), file("a.TXT", "second")];
    for bytes in [ta_archive(&nodes), kingdoms_archive(&nodes, false)] {
        let archive = Archive::from_bytes(bytes).unwrap();
        assert_eq!(archive.entries().len(), 1);
        assert_eq!(archive.read("a.txt").unwrap().unwrap(), b"second");
    }
}

#[test]
fn names_that_leave_the_folder_are_left_out() {
    let archive = Archive::from_bytes(ta_archive(&[
        Node::Folder("..", vec![file("up.txt", "")]),
        file("../../slash.txt", ""),
        file(r"..\back.txt", ""),
        file("good.txt", ""),
    ]))
    .unwrap();
    let paths: Vec<_> = archive.entries().iter().map(|entry| entry.path()).collect();
    assert_eq!(paths, ["good.txt"]);
}

#[test]
fn other_files_are_not_archives() {
    for bytes in [&b""[..], b"HAPI", b"PK\x03\x04 and the rest of a zip"] {
        assert!(matches!(
            Archive::from_bytes(bytes.to_vec()),
            Err(Error::NotAnArchive)
        ));
    }
    let mut saved_game = ta_archive(&[]);
    put(&mut saved_game, 4, 0x30000);
    assert!(matches!(
        Archive::from_bytes(saved_game),
        Err(Error::UnknownVersion {
            version: 0x30000,
            ..
        })
    ));
}

/// Reads everything, so damage anywhere is met.
fn read_all(bytes: Vec<u8>) -> Result<(), Error> {
    let archive = Archive::from_bytes(bytes)?;
    for entry in archive.entries() {
        archive.read(entry.path())?;
    }
    Ok(())
}

fn small_archives() -> [Vec<u8>; 3] {
    let nodes = [
        Node::Folder("a", vec![file("b.txt", "bbbbbbbbbbbbbbbb")]),
        Node::File("c.txt", b"cccc".to_vec(), Pack::Zlib),
        Node::File("d.txt", b"dddd".to_vec(), Pack::Stored),
    ];
    let mut ta = ta_archive_with_key(&nodes, 0);
    ta.truncate(ta.len() - crate::build::TRAILER.len());
    [
        ta,
        kingdoms_archive(&nodes, false),
        kingdoms_archive(&nodes, true),
    ]
}

#[test]
fn archive_cut_short_anywhere_is_an_error() {
    for bytes in small_archives() {
        read_all(bytes.clone()).unwrap();
        for len in 0..bytes.len() {
            assert!(read_all(bytes[..len].to_vec()).is_err(), "cut at {len}");
        }
    }
}

/// Puts large and small numbers over every place an offset or a count could be.
/// Whether each is an error depends on what it lands on. It must not panic, run
/// for ever or ask for more memory than there is.
#[test]
fn damaged_archive_does_not_panic() {
    for bytes in small_archives() {
        for at in 0..bytes.len() - 3 {
            for value in [0, 1, 20, 0x7fff_ffff, 0x8000_0000, u32::MAX] {
                let mut damaged = bytes.clone();
                put(&mut damaged, at, value);
                let _ = read_all(damaged);
            }
        }
    }
}

#[test]
fn file_past_the_end_is_an_error() {
    let mut bytes = ta_archive_with_key(&[Node::File("a", b"abc".to_vec(), Pack::Stored)], 0);
    // Header 20, folder 8, entry 9, name 2, then the file's offset.
    put(&mut bytes, 39, 0xffff_fff0);
    let archive = Archive::from_bytes(bytes).unwrap();
    assert!(matches!(
        archive.read("a"),
        Err(Error::PastEnd {
            offset: 0xffff_fff0,
            len: 3,
            ..
        })
    ));
}

#[test]
fn folder_inside_itself_is_an_error() {
    let mut bytes = ta_archive_with_key(&[Node::Folder("a", vec![])], 0);
    // Point the folder's details back at the root.
    put(&mut bytes, 32, 20);
    assert!(matches!(
        Archive::from_bytes(bytes),
        Err(Error::BadDirectory(_))
    ));
}

#[test]
fn wrong_checksum_is_an_error() {
    let mut bytes = kingdoms_archive(&[file("a", "hello")], false);
    let archive = Archive::from_bytes(bytes.clone()).unwrap();
    assert_eq!(archive.read("a").unwrap().unwrap(), b"hello");
    // The file's block starts after the header, and its data 19 bytes later.
    bytes[32 + 19 + 1] ^= 1;
    let archive = Archive::from_bytes(bytes).unwrap();
    assert!(matches!(archive.read("a"), Err(Error::BadChunk(_))));
}
