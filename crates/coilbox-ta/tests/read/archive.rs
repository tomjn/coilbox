use crate::build::{
    chunk, file, kingdoms_archive, put, ta_archive, ta_archive_with_key, Node, Pack,
};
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

/// Where the first file's block starts in a TA:K archive.
const FIRST_BLOCK: usize = 32;

/// Where a block's header states its unpacked size.
const STATED_SIZE: usize = 11;

#[test]
fn block_that_grows_a_lot_is_read_when_it_is_honest() {
    let zeros = vec![0; 1 << 20];
    let nodes = [Node::File("a", zeros.clone(), Pack::Zlib)];
    for bytes in [ta_archive(&nodes), kingdoms_archive(&nodes, true)] {
        assert!(bytes.len() < zeros.len() / 100, "{} bytes", bytes.len());
        let archive = Archive::from_bytes(bytes).unwrap();
        assert!(archive.read("a").unwrap().unwrap() == zeros);
    }
}

/// The data is spoiled as well, so an error about the size shows that nothing
/// was unpacked first.
#[test]
fn block_that_states_the_wrong_size_is_refused_before_it_is_unpacked() {
    let nodes = [Node::File("a", vec![0; 1000], Pack::Zlib)];
    let ta = ta_archive_with_key(&nodes, 0);
    let ta_block = ta.windows(4).position(|bytes| bytes == b"SQSH").unwrap();
    for (bytes, block) in [
        (ta, ta_block),
        (kingdoms_archive(&nodes, false), FIRST_BLOCK),
    ] {
        for size in [999, 1001, u32::MAX] {
            let mut bytes = bytes.clone();
            put(&mut bytes, block + STATED_SIZE, size);
            bytes[block + 19] ^= 0xff;
            let error = Archive::from_bytes(bytes).unwrap().read("a").unwrap_err();
            assert!(
                matches!(error, Error::BadChunk("it states the wrong size")),
                "{size}: {error}"
            );
        }
    }
}

#[test]
fn block_that_grows_past_its_stated_size_is_an_error() {
    let mut bytes = kingdoms_archive(&[Node::File("a", vec![0; 1000], Pack::Zlib)], false);
    // Put a block of 1 MiB of zeros at the end, stating 1,000 bytes.
    let mut block = chunk(&[0; 1 << 20], Pack::Zlib, false);
    put(&mut block, STATED_SIZE, 1000);
    let entry = bytes.len() - 3 - 24;
    let at = bytes.len() as u32;
    put(&mut bytes, entry + 4, at);
    put(&mut bytes, entry + 12, block.len() as u32);
    bytes.extend(block);
    let error = Archive::from_bytes(bytes).unwrap().read("a").unwrap_err();
    assert!(
        matches!(error, Error::BadChunk("it unpacks to the wrong size")),
        "{error}"
    );
}

#[test]
fn kingdoms_list_that_grows_too_large_is_refused() {
    let list = chunk(&vec![0; (4 << 20) + 1], Pack::Zlib, true);
    // The header has the place and size of the folders, then of the names.
    for field in [8, 16] {
        let mut bytes = kingdoms_archive(&[], false);
        let at = bytes.len() as u32;
        put(&mut bytes, field, at);
        put(&mut bytes, field + 4, list.len() as u32);
        bytes.extend(&list);
        assert!(bytes.len() < 10_000, "{} bytes", bytes.len());
        assert!(matches!(
            Archive::from_bytes(bytes),
            Err(Error::TooLarge { .. })
        ));
    }
}

#[test]
fn ta_directory_that_is_too_large_is_refused() {
    let mut bytes = ta_archive_with_key(&[], 0);
    // The directory starts at 20, and the header says where it ends.
    let end = 20 + (4 << 20) + 1;
    bytes.resize(end, 0);
    put(&mut bytes, 8, end as u32);
    assert!(matches!(
        Archive::from_bytes(bytes),
        Err(Error::TooLarge { .. })
    ));
}

#[test]
fn ta_folder_list_before_the_directory_gets_no_extra_room() {
    let mut bytes = ta_archive_with_key(&[], 0);
    bytes.truncate(20);
    // An entry at 20, then the directory at 29: one folder of one entry, which
    // the directory's 8 bytes have no room for.
    bytes.resize(29, 0);
    bytes.extend(crate::build::words(&[1, 20]));
    put(&mut bytes, 8, 37);
    put(&mut bytes, 16, 29);
    assert!(matches!(
        Archive::from_bytes(bytes),
        Err(Error::BadDirectory(_))
    ));
}

#[test]
fn file_over_the_limit_is_refused() {
    let mut bytes = kingdoms_archive(&[Node::File("a", vec![0; 1000], Pack::Zlib)], false);
    let size = (128 << 20) + 1;
    // The names, "" and "a", are last, and the file's entry is before them.
    let entry = bytes.len() - 3 - 24;
    put(&mut bytes, entry + 8, size);
    put(&mut bytes, FIRST_BLOCK + STATED_SIZE, size);
    let archive = Archive::from_bytes(bytes).unwrap();
    assert_eq!(archive.entry("a").unwrap().size(), size);
    assert!(matches!(archive.read("a"), Err(Error::TooLarge { .. })));
}
