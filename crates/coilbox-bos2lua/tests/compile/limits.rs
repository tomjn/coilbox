//! Source that would crash a careless compiler, or keep it busy without end.
//!
//! Each test runs on the small stack `cargo test` gives a thread.

use super::common::{self, compile_text, compile_with, error, script, Cob};
use std::fmt::Write;

const MANY: usize = 100_000;
/// Nesting that has to be accepted.
const FINE: usize = 100;

fn too_deep(source: &str, line: u32) {
    let error = error(source);
    assert!(error.message.contains("deep"), "{error}");
    assert_eq!(error.line, Some(line), "{error}");
}

/// `open` and `close` around `middle`, `times` over.
fn nest(open: &str, middle: &str, close: &str, times: usize) -> String {
    format!("{}{middle}{}", open.repeat(times), close.repeat(times))
}

/// Everything that can hold itself inside a value.
const VALUES: [(&str, &str, &str); 11] = [
    ("(", "1", ")"),
    ("- ", "a", ""),
    ("!", "1", ""),
    ("not ", "1", ""),
    ("get ", "1", ""),
    ("get (", "1", ")"),
    ("get 1(", "1", ")"),
    ("rand(1, ", "1", ")"),
    ("rand(", "1", ", 1)"),
    ("1 + (", "1", ")"),
    ("-(!(", "1", "))"),
];

#[test]
fn values_inside_values() {
    for (open, middle, close) in VALUES {
        let value = nest(open, middle, close, MANY);
        too_deep(&script(&format!("a = {value};")), 3);
        let fine = nest(open, middle, close, if open == "-(!(" { 50 } else { FINE });
        compile_text(&script(&format!("a = {fine};"))).unwrap();
    }
}

#[test]
fn values_nested_in_other_places() {
    let value = nest("(", "1", ")", MANY);
    too_deep(&script(&format!("sleep {value};")), 3);
    too_deep(&script(&format!("call-script F({value});")), 3);
    too_deep(&format!("a = {value};\nF() {{ }}"), 1);
    // Never closed.
    error(&script(&format!("a = {};", "(".repeat(MANY))));
    error(&script(&format!("a = {};", "get 1(".repeat(MANY))));
}

/// Up to the limit and past it, so that the deepest source that is accepted
/// goes through every part of the compiler.
#[test]
fn every_depth_near_the_limit() {
    for times in FINE..230 {
        for (open, middle, close) in VALUES {
            let value = nest(open, middle, close, times);
            let _ = compile_text(&script(&format!("a = {value};")));
        }
        for (open, middle, close) in STATEMENTS {
            let _ = compile_text(&script(&nest(open, middle, close, times)));
        }
        let steps = format!("{}a = 1{}", "for (;;".repeat(times), ") ;".repeat(times));
        let _ = compile_text(&script(&steps));
    }
}

/// Everything that can hold itself inside a statement.
const STATEMENTS: [(&str, &str, &str); 9] = [
    ("{", ";", "}"),
    ("if (a) ", ";", ""),
    ("if (a) {", ";", "}"),
    ("while (a) ", ";", ""),
    ("while (a) {", ";", "}"),
    ("if (a) ; else ", ";", ""),
    ("if (a) ; else {", ";", "}"),
    ("for (;;) ", "break;", ""),
    ("for (;;) {", "break;", "}"),
];

#[test]
fn statements_inside_statements() {
    for (open, middle, close) in &STATEMENTS[..5] {
        too_deep(&script(&nest(open, middle, close, MANY)), 3);
        compile_text(&script(&nest(open, middle, close, FINE))).unwrap();
    }
}

#[test]
fn more_statements_inside_statements() {
    for (open, middle, close) in &STATEMENTS[5..] {
        too_deep(&script(&nest(open, middle, close, MANY)), 3);
        compile_text(&script(&nest(open, middle, close, FINE))).unwrap();
    }
}

#[test]
fn statements_that_never_end() {
    error(&script(&"{".repeat(MANY)));
    error(&script(&"if (a) ".repeat(MANY)));
    // A loop in the first clause of a loop, and in the last.
    error(&script(&"for (".repeat(MANY)));
    error(&script(&"for (;;".repeat(MANY)));
    // `else if` in a row nests too, as far as the parser is concerned.
    let row = "if (a) ; else ".repeat(FINE);
    compile_text(&script(&format!("{row} ;"))).unwrap();
}

#[test]
fn as_deep_as_is_accepted_with_a_long_value_at_the_bottom() {
    let value = nest("(", "1", ")", 95);
    let sum = vec!["a"; 900].join(" + ");
    let body = format!("a = {value} + {sum};");
    for (open, _, close) in STATEMENTS {
        compile_text(&script(&nest(open, &body, close, FINE))).unwrap();
    }
}

#[test]
fn nesting_in_the_text_of_a_define() {
    for (open, middle, close) in VALUES {
        let value = nest(open, middle, close, MANY);
        too_deep(&format!("#define DEEP {value}\n{}", script("a = DEEP;")), 4);
    }
    for (open, middle, close) in STATEMENTS {
        let text = nest(open, middle, close, MANY);
        too_deep(&format!("#define DEEP {text}\n{}", script("DEEP")), 4);
    }
}

#[test]
fn nesting_in_a_condition() {
    for (open, close) in [
        ("(", ")"),
        ("!", ""),
        ("- ", ""),
        ("not ", ""),
        ("1 + (", ")"),
    ] {
        let value = nest(open, "1", close, MANY);
        too_deep(&format!("#if {value}\n#endif\nF() {{ }}"), 1);
        too_deep(&format!("#if 0\n#elif {value}\n#endif\nF() {{ }}"), 2);
        too_deep(
            &format!("#define DEEP {value}\n#if DEEP\n#endif\nF() {{ }}"),
            2,
        );
        let fine = nest(open, "1", close, FINE);
        compile_text(&format!("#if {fine}\n#endif\nF() {{ }}")).unwrap();
    }
}

/// `#define` lines for N0 to N`times`, each made from the one before.
fn chain(times: usize, text: impl Fn(usize) -> String, first: &str) -> String {
    let mut source = format!("#define N0 {first}\n");
    for i in 1..=times {
        writeln!(source, "#define N{i} {}", text(i - 1)).unwrap();
    }
    source
}

#[test]
fn a_define_that_uses_another_that_uses_another() {
    let names = chain(MANY, |i| format!("N{i}"), "1");
    let use_line = MANY as u32 + 4;
    too_deep(
        &format!("{names}{}", script(&format!("a = N{MANY};"))),
        use_line,
    );
    let condition = format!("{names}#if N{MANY}\n#endif\nF() {{ }}");
    too_deep(&condition, use_line - 2);

    let calls = chain(MANY, |i| format!("N{i}"), "1").replace(" N", "(x) N");
    error(&format!("{calls}{}", script(&format!("a = N{MANY}(1);"))));

    let fine = chain(FINE, |i| format!("N{i}"), "1");
    compile_text(&format!("{fine}{}", script(&format!("a = N{FINE};")))).unwrap();
}

#[test]
fn arguments_inside_arguments() {
    let define = "#define F1(x) x\n#define G(...) __VA_ARGS__\n";
    for name in ["F1(", "G("] {
        let source = |times| {
            let value = nest(name, "1", ")", times);
            format!("{define}{}", script(&format!("a = {value};")))
        };
        too_deep(&source(MANY), 5);
        compile_text(&source(FINE)).unwrap();
        error(&format!("{define}{}", script(&name.repeat(MANY))));
    }
}

#[test]
fn defines_that_double_each_time() {
    for text in [
        |i: usize| format!("N{i} N{i}"),
        |i: usize| format!("N{i} + N{i}"),
    ] {
        for first in ["1", ""] {
            let names = chain(90, text, first);
            let error = error(&format!("{names}{}", script("a = N90;")));
            assert!(error.message.contains("too much text"), "{error}");
            assert_eq!(error.line, Some(94));
        }
    }
    let names = chain(90, |i| format!("N{i} + N{i}"), "1");
    common::error(&format!("{names}#if N90\n#endif\nF() {{ }}"));
    // Doubling an argument, which is expanded before it is put in.
    let mut call = "1".to_string();
    for _ in 0..90 {
        call = format!("D({call})");
    }
    let source = format!("#define D(x) x + x\n{}", script(&format!("a = {call};")));
    assert!(error(&source).message.contains("too much text"));
}

#[test]
fn a_define_that_comes_round_to_itself() {
    let error = error(&format!("#define P Q\n#define Q P\n{}", script("a = P;")));
    assert_eq!(error.line, Some(5));
    // The name that is left is a name like any other.
    compile_text("static-var s, t;\n#define s (s)\nF() { t = s; }").unwrap();
    common::error("#define A(x) A(x) A(x)\nF() { A(A(1)) }");
    compile_text("#define A B\n#define B A\n#if A\n#endif\nF() { }").unwrap();
}

#[test]
fn files_that_include_each_other() {
    let files = [
        ("a.h", "#include \"b.h\"\n"),
        ("b.h", "\n#include \"a.h\"\n"),
    ];
    let error = compile_with("#include \"a.h\"\nF() { }", &files).unwrap_err();
    assert!(error.message.contains("deep"), "{error}");
    assert!(error.file.is_some_and(|f| f.ends_with(".h")));
}

/// Files 0 to `times`, each including the one before `each` times.
fn include_chain(times: usize, each: usize) -> Vec<(String, String)> {
    let mut files = vec![("0.h".to_string(), "static-var s;\n".to_string())];
    for i in 1..=times {
        let line = format!("#include \"{}.h\"\n", i - 1);
        files.push((format!("{i}.h"), line.repeat(each)));
    }
    files
}

#[test]
fn a_long_chain_of_includes() {
    let compile_chain = |times: usize, each: usize| {
        let files = include_chain(times, each);
        let files: Vec<(&str, &str)> = files.iter().map(|(n, t)| (&n[..], &t[..])).collect();
        compile_with(&format!("#include \"{times}.h\"\nF() {{ s = 1; }}"), &files)
    };
    compile_chain(99, 1).unwrap();
    let error = compile_chain(MANY, 1).unwrap_err();
    assert!(error.message.contains("deep"), "{error}");
    // Each file includes the next twice, so 2 to the power 90 in all.
    let error = compile_chain(90, 2).unwrap_err();
    assert!(error.message.contains("too much"), "{error}");
}

#[test]
fn many_includes_of_a_large_file() {
    let large = "// nothing here\n".repeat(200_000);
    let source = format!("{}F() {{ }}", "#include \"large.h\"\n".repeat(MANY));
    let error = compile_with(&source, &[("large.h", &large)]).unwrap_err();
    assert!(error.message.contains("too much"), "{error}");
}

#[test]
fn long_source_that_is_not_nested() {
    for operator in ["+", "xor"] {
        let row = vec!["a"; MANY].join(operator).replace("xor", " xor ");
        let error = error(&script(&format!("a = {row};")));
        assert_eq!(error.line, Some(3), "{error}");
        let row = format!("#if {}\n#endif\nF() {{ }}", row.replace('a', "1"));
        compile_text(&row).unwrap();
    }
    error(&script(&format!("{};", "if (a) ; else ".repeat(MANY))));
    let sum = vec!["a"; 1001].join(" + ");
    compile_text(&script(&format!("a = {sum};"))).unwrap();
}

#[test]
fn long_lists_and_rows() {
    let long = |body: String| {
        Cob::read(&compile_text(&script(&body)).unwrap().cob)
            .code
            .len()
    };
    assert_eq!(long("a = 1;".repeat(MANY)), MANY * 4 + 3);
    assert_eq!(long(";".repeat(MANY)), 3);
    assert_eq!(
        long(format!("call-script F({});", vec!["1"; MANY].join(","))),
        MANY * 2 + 6
    );
    assert_eq!(long(format!("if (1{}", ")".repeat(MANY)) + ";"), 7);

    let conditions = "#if 1\n".repeat(MANY) + &"#endif\n".repeat(MANY);
    compile_text(&format!("{conditions}F() {{ }}")).unwrap();
    let continued = format!("#define LONG {}\nF() {{ }}", "a \\\n".repeat(MANY));
    compile_text(&continued).unwrap();
    let names: Vec<String> = (0..MANY).map(|i| format!("n{i}")).collect();
    let names = names.join(", ");
    compile_text(&format!("piece {names};\nF() {{ }}")).unwrap();
    compile_text(&format!("static-var {names};\nF() {{ }}")).unwrap();
    compile_text(&format!("F() {{ var {names}; }}")).unwrap();
    compile_text(&format!("F({names}) {{ }}")).unwrap();
}

/// A small fixed sequence of numbers that look random.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % sides as u64) as usize
    }
}

const WORDS: &[&str] = &[
    "piece ",
    "static-var ",
    "var ",
    "a",
    "b",
    "arm",
    "F",
    "(",
    ")",
    "{",
    "}",
    ";",
    ",",
    "=",
    "+",
    "-",
    "++",
    "--",
    "*",
    "/",
    "%",
    "<",
    ">",
    "<=",
    "[",
    "]",
    "&&",
    "!",
    " and ",
    " not ",
    " xor ",
    "0",
    "1",
    "2.5",
    ".5",
    "7.",
    "0x",
    "0xffffffff",
    "1.2.3",
    "99999999999999999999",
    "if",
    "else",
    "while",
    "for",
    " break",
    " continue",
    " return ",
    "turn ",
    " to ",
    "x-axis ",
    " speed ",
    " now",
    "get ",
    "rand",
    "call-script ",
    "emit-sfx ",
    " from ",
    "scale ",
    "\n",
    "\n#",
    "\n#define ",
    "\n#define M(x) ",
    "\n#define V(...) ",
    "\n#if ",
    "\n#elif ",
    "\n#else\n",
    "\n#endif\n",
    "\n#ifdef ",
    "\n#undef ",
    "\n#include \"x.h\"\n",
    "\n#include ",
    "M",
    "V",
    "__VA_ARGS__",
    "__LINE__",
    "##",
    "defined",
    "\"",
    "'",
    "\\\n",
    "/*",
    "*/",
    "//",
    "\u{e9}",
    "\u{0}",
    "\r",
    "...",
];

#[test]
fn nonsense_never_panics_and_always_gives_the_same_answer() {
    let mut dice = Dice(0x1234_5678_9ABC_DEF1);
    for _ in 0..20_000 {
        let length = dice.roll(40);
        let body: String = (0..length).map(|_| WORDS[dice.roll(WORDS.len())]).collect();
        let source = if dice.roll(2) == 0 {
            script(&body)
        } else {
            body
        };
        let files = [("x.h", "#define X M(1)\n")];
        let once = compile_with(&source, &files);
        let twice = compile_with(&source, &files);
        match (once, twice) {
            (Ok(once), Ok(twice)) => {
                assert_eq!(once.cob, twice.cob);
                Cob::read(&once.cob).check();
            }
            (Err(once), Err(twice)) => assert_eq!(once, twice),
            _ => panic!("two answers for {source}"),
        }
    }
}

/// Scripts that compile, with a few words put in, taken out or changed.
#[test]
fn damaged_examples_never_panic() {
    let mut dice = Dice(0xFEDC_BA98_7654_3211);
    for entry in std::fs::read_dir(common::examples()).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "bos") {
            continue;
        }
        let source: Vec<char> = std::fs::read_to_string(&path).unwrap().chars().collect();
        for _ in 0..1_000 {
            let mut damaged = source.clone();
            for _ in 0..=dice.roll(3) {
                let at = dice.roll(damaged.len());
                let end = (at + dice.roll(8)).min(damaged.len());
                damaged.splice(at..end, WORDS[dice.roll(WORDS.len())].chars());
            }
            let damaged: String = damaged.into_iter().collect();
            if let Ok(compiled) = compile_text(&damaged) {
                Cob::read(&compiled.cob).check();
            }
        }
    }
}
