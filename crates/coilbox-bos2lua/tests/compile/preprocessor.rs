//! Comments and directives.

use super::common::{code, compile_text, compile_with, error, script, Cob};

const NUMBER: u32 = 0x1002_1001;
const STATIC: u32 = 0x1002_1004;
const STORE: u32 = 0x1002_3004;

/// The code of `F` in a script that starts with `lines`.
fn code_after(lines: &str, body: &str) -> Vec<u32> {
    let source = format!("{lines}\n{}", script(body));
    let compiled = compile_text(&source).unwrap_or_else(|e| panic!("{source}\n{e}"));
    let cob = Cob::read(&compiled.cob);
    cob.check();
    let code = cob.function("F");
    code[..code.len() - 3].to_vec()
}

/// What `a = value;` pushes after `lines`.
fn value_after(lines: &str, value: &str) -> Vec<u32> {
    let mut code = code_after(lines, &format!("a = {value};"));
    assert_eq!(code.split_off(code.len() - 2), [STORE, 0]);
    code
}

/// Whether `#if condition` keeps what follows it.
fn holds(condition: &str) -> bool {
    let body = format!("#if {condition}\na = 1;\n#endif");
    !code_after("#define THREE 3\n#define EMPTY", &body).is_empty()
}

#[test]
fn comments_are_space() {
    assert_eq!(value_after("", "1 /* a\nb */ + // c \\\n 2"), [NUMBER, 3]);
    assert_eq!(value_after("/* x */ #define N 4 // four", "N"), [NUMBER, 4]);
    assert_eq!(
        value_after("#define N 4 /* over\ntwo lines */ + 1", "N"),
        [NUMBER, 5]
    );
    assert_eq!(value_after("#define N/**/(4)", "N"), [NUMBER, 4]);
}

#[test]
fn directives_can_be_spaced_continued_and_in_any_case() {
    assert_eq!(
        value_after("  # DEFINE N 1 \\\n + \\\n 2", "N"),
        [NUMBER, 3]
    );
    assert_eq!(value_after("#\n#define N 1", "N"), [NUMBER, 1]);
}

#[test]
fn a_directive_can_stand_inside_a_statement() {
    let body = "a = 1\n#ifdef NO\n + 5\n#else\n + 2\n#endif\n;";
    assert_eq!(code(body), [NUMBER, 3, STORE, 0]);
    let body = "if (a)\n#define N 2\n a = N;\nelse\n#undef N\n;";
    compile_text(&script(body)).unwrap();
}

#[test]
fn predefined_names() {
    assert_eq!(value_after("", "TRUE + TRUE + FALSE"), [NUMBER, 2]);
    assert_eq!(code("get UNKNOWN_UNIT_VALUE(82);")[..2], [NUMBER, 82]);
    assert_eq!(
        value_after("#undef TRUE\n#define TRUE 7", "TRUE"),
        [NUMBER, 7]
    );
}

#[test]
fn defined_names_match_in_exact_case() {
    let source = script("a = speed;").replace("a, b", "a, speed");
    compile_text(&format!("#define SPEED 5\n{source}")).unwrap();
}

#[test]
fn text_goes_in_as_it_stands() {
    assert_eq!(value_after("#define N 1 + 2", "N * 3"), [NUMBER, 7]);
    assert_eq!(value_after("#define X (1 + 2)", "X * 3"), [NUMBER, 9]);
    assert_eq!(value_after("#define M(x) x * 2", "M(1 + 2)"), [NUMBER, 5]);
    assert_eq!(
        value_after("#define FAST 90\n#define LOW -2", "<FAST> + [LOW]"),
        { [NUMBER, (16380 - 131_072) as u32] }
    );
}

#[test]
fn names_expand_as_in_c() {
    let twice = "#define TWICE(x) (x * 2)";
    assert_eq!(value_after(twice, "TWICE(TWICE(3))"), [NUMBER, 12]);
    assert_eq!(
        value_after(&format!("{twice}\n#define T TWICE"), "T(3)"),
        [NUMBER, 6]
    );
}

#[test]
fn a_bracket_can_be_on_the_next_line() {
    assert_eq!(
        value_after("#define M(x, y) x + y", "M\n(\n1,\n2\n)"),
        [NUMBER, 3]
    );
}

#[test]
fn a_later_define_holds_from_there_on() {
    let body = "a = N;\n#define N 2\na = N;\n#undef N\n#define N 3\na = N;";
    let code = code_after("#define N 1", body);
    assert_eq!([code[1], code[5], code[9]], [1, 2, 3]);
    // The text is worked out where the name is used, not where it is defined.
    assert_eq!(value_after("#define P Q\n#define Q 5", "P"), [NUMBER, 5]);
}

#[test]
fn wrong_arguments() {
    let two = "#define M(x, y) x\n";
    for (define, body) in [
        (two, "a = M(1);"),
        (two, "a = M();"),
        (two, "a = M(1, 2, 3);"),
        ("#define M() 1\n", "a = M(1);"),
        ("#define M(x, ...) x\n#define N(x, y, ...) x\n", "a = N(1);"),
    ] {
        let error = error(&format!("{define}static-var a;\nF() {{ {body} }}"));
        assert!(error.message.contains("argument"), "{error}");
        assert_eq!(error.line, Some(define.lines().count() as u32 + 2));
    }
    assert_eq!(value_after("#define M() 1", "M()"), [NUMBER, 1]);
    assert!(error("#define M(x) x\nF() { M(1")
        .message
        .contains("closed"));
    assert!(error("#define M(x y) x\nF() { }").message.contains("M"));
}

#[test]
fn any_number_of_arguments() {
    let define =
        "#define CALL(f, ...) call-script f(__VA_ARGS__);\n#define TAIL(x, ...) x, ## __VA_ARGS__";
    let calls = |body: &str| code_after(define, body);
    assert_eq!(calls("CALL(F)"), [0x1006_2000, 0, 0]);
    assert_eq!(calls("CALL(F, 1, (2))").last(), Some(&2));
    assert_eq!(calls("CALL(F, TAIL(1))").last(), Some(&1));
    assert_eq!(calls("CALL(F, TAIL(1, 2, 3))").last(), Some(&3));
}

#[test]
fn the_number_of_a_line_is_the_line_of_the_outermost_use() {
    let lines = "#define HERE __LINE__\n#define OUTER HERE \\\n + 0";
    assert_eq!(value_after(lines, "OUTER"), [NUMBER, 6]);
    let files = [(
        "lines.h",
        "\n#define HERE __LINE__\nstatic-var a;\nG() { a = HERE; }\n",
    )];
    let source = "#include \"lines.h\"\nF() {\n a = HERE; }";
    let cob = Cob::read(&compile_with(source, &files).unwrap().cob);
    assert_eq!(cob.function("G")[1], 4);
    assert_eq!(cob.function("F")[1], 3);
}

#[test]
fn conditions() {
    for yes in [
        "1",
        "THREE == 3",
        "THREE > 1 + 1",
        "defined THREE",
        "defined(THREE) and not defined(FOUR)",
        "!FOUR",
        "0x10 == 16",
        "(1 | 2) == 3",
        "10 - 3 - 2 == 5",
        "TRUE",
        "THREE EMPTY",
        "0 xor 1",
        "4294967295 > 0",
        "1 || 1 / 0",
        "!(0 && 1 / 0)",
        "- -1",
    ] {
        assert!(holds(yes), "{yes}");
    }
    for no in [
        "0",
        "FOUR",
        "THREE < 3",
        "defined FOUR",
        "1 && FALSE",
        "-1 + 1",
    ] {
        assert!(!holds(no), "{no}");
    }
    for nonsense in [
        "",
        "EMPTY",
        "1 +",
        "(1",
        "1)",
        "1 2",
        "1 / 0",
        "defined",
        "defined(THREE",
        "defined(3)",
        "1.5",
        "and",
        "\"a\"",
        "[1]",
        "1 = 1",
        "99999999999999999999",
    ] {
        let error = error(&format!(
            "#define EMPTY\n#define THREE 3\n#if {nonsense}\n#endif\nF() {{ }}"
        ));
        assert_eq!(error.line, Some(3), "{nonsense}: {error}");
    }
}

#[test]
fn a_part_that_is_left_out_is_not_looked_at() {
    let nonsense =
        "#if ) (\n#elif (\n#else\n#endif\n#include \"none.h\"\n#error\n#define\n'\" }{ [";
    compile_text(&format!("#if 0\n{nonsense}\n#endif\nF() {{ }}")).unwrap();
    compile_text(&format!("#if 1\n#elif )\n{nonsense}\n#endif\nF() {{ }}")).unwrap();
    compile_text(&format!("#ifdef NO\n{nonsense}\n#else\nF() {{ }}\n#endif")).unwrap();
}

#[test]
fn only_the_first_part_that_holds_is_kept() {
    let source = |x: &str| {
        let body =
            "#if N == 1\na = 1;\n#elif N < 3\na = 2;\n#elif N < 4\na = 3;\n#else\na = 4;\n#endif";
        code_after(&format!("#define N {x}"), body)[1]
    };
    assert_eq!(
        [source("1"), source("2"), source("3"), source("9")],
        [1, 2, 3, 4]
    );
}

#[test]
fn faulty_directives() {
    for (source, line) in [
        ("#elif 1", 1),
        ("\n#pragma once", 2),
        ("#define", 1),
        ("#define 5 6", 1),
        ("#undef", 1),
        ("#ifdef\n#endif", 1),
        ("#include", 1),
        ("#include nothing", 1),
        ("#if 1\n#else\n#else\n#endif", 3),
        ("#if 1\n#else\n#elif 1\n#endif", 3),
        ("#if 1\n#if 1\n#endif", 1),
    ] {
        let error = error(&format!("{source}\nF() {{ }}"));
        assert_eq!(error.line, Some(line), "{source}: {error}");
    }
}

#[test]
fn a_condition_belongs_to_one_file() {
    let include = "#if 1\n#include \"x.h\"\n#endif\nF() { }";
    for (text, line) in [("\n#endif\n", 2), ("#else\n", 1), ("\n\n#if 1\n", 3)] {
        let error = compile_with(include, &[("x.h", text)]).unwrap_err();
        assert_eq!(error.file.as_deref(), Some("x.h"));
        assert_eq!(error.line, Some(line), "{error}");
    }
}

#[test]
fn includes_are_asked_for_as_written() {
    let asked = std::cell::RefCell::new(Vec::new());
    let find = |wanted: &str, from: &str| {
        asked.borrow_mut().push(format!("{wanted} from {from}"));
        let text = if wanted == "b.h" {
            ""
        } else {
            "#include \"b.h\""
        };
        Some((format!("found/{wanted}"), text.to_string()))
    };
    let source = "#include \"..\\Dir\\a//b.H\"\n#define NAME \"b.h\"\n#include NAME\nF() { }";
    coilbox_bos2lua::compile(source, "x/main.bos", &find).unwrap();
    assert_eq!(
        *asked.borrow(),
        [
            "..\\Dir\\a//b.H from x/main.bos",
            "b.h from found/..\\Dir\\a//b.H",
            "b.h from x/main.bos"
        ]
    );
}

#[test]
fn a_file_can_be_included_twice() {
    let guarded = "#ifndef X_H\n#define X_H\nstatic-var x;\n#endif\n";
    let source = "#include \"x.h\"\n#include \"x.h\"\nF() { x = 1; }";
    compile_with(source, &[("x.h", guarded)]).unwrap();
}

#[test]
fn an_error_in_pasted_text_names_the_line_that_used_it() {
    let source = "#define BAD(x) hide x;\npiece base;\nF() {\n  BAD(base)\n  BAD(leg)\n}";
    let error = error(source);
    assert_eq!(
        error.to_string(),
        "main.bos line 5: there is no piece called leg"
    );
    assert_eq!(code_after("#define N 1", "a = b;"), [STATIC, 1, STORE, 0]);
}
