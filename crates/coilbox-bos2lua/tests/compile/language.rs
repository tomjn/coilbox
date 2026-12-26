//! Names, statements and values.

use super::common::{code, compile_text, compile_with, error, script, Cob};

const NUMBER: u32 = 0x1002_1001;
const LOCAL: u32 = 0x1002_1002;
const STATIC: u32 = 0x1002_1004;
const MAKE_LOCAL: u32 = 0x1002_2000;
const STORE_LOCAL: u32 = 0x1002_3002;
const STORE: u32 = 0x1002_3004;
const JUMP: u32 = 0x1006_4000;
const JUMP_IF_ZERO: u32 = 0x1006_6000;
const RETURN: u32 = 0x1006_5000;

/// What `a = value;` pushes.
fn value(value: &str) -> Vec<u32> {
    let mut code = code(&format!("a = {value};"));
    assert_eq!(code.split_off(code.len() - 2), [STORE, 0], "{value}");
    code
}

fn warnings(source: &str) -> Vec<String> {
    let compiled = compile_text(source).unwrap_or_else(|e| panic!("{source}\n{e}"));
    compiled.warnings.iter().map(|w| w.to_string()).collect()
}

fn fails_at(source: &str, line: u32, words: &str) {
    let error = error(source);
    assert_eq!(error.line, Some(line), "{source}\n{error}");
    assert!(error.message.contains(words), "{source}\n{error}");
    assert_eq!(error.file.as_deref(), Some("main.bos"));
}

#[test]
fn whole_numbers() {
    for (text, number) in [
        ("0", 0),
        ("007", 7),
        ("2147483648", 1 << 31),
        ("4294967295", u32::MAX),
        ("0xFFFFFFFF", u32::MAX),
        ("0X1f", 31),
        ("- 5", 5u32.wrapping_neg()),
        ("-2147483648", 1 << 31),
        ("-0x80000000", 1 << 31),
        ("1.0", 1),
        ("5.", 5),
        ("4294967295.0", u32::MAX),
    ] {
        assert_eq!(value(text), [NUMBER, number], "{text}");
        assert!(warnings(&script(&format!("a = {text};"))).is_empty());
    }
    for text in [
        "4294967296",
        "-2147483649",
        "0x100000000",
        "-0xffffffff",
        "0x",
        "0.75.",
        "1.2.3",
        "1..2",
        "99999999999999999999999999",
        "0xfffffffffffffffffffffff",
        ".",
        "-4294967295",
    ] {
        fails_at(&script(&format!("\na = {text};")), 4, "");
    }
}

#[test]
fn fractions_are_dropped_with_a_warning() {
    for (text, number) in [
        ("3.99", 3),
        (".5", 0),
        ("-.5", 0),
        ("-2.5", -2),
        ("0.5 + 0.5", 0),
    ] {
        assert_eq!(value(text), [NUMBER, number as u32], "{text}");
        assert_eq!(
            warnings(&script(&format!("a = {text};"))).len(),
            1,
            "{text}"
        );
    }
    let given = warnings(&script("a = 1.5;\na = 1.5;"));
    assert_eq!(given.len(), 2);
    assert!(given[0].starts_with("main.bos line 3: 1.5 "), "{given:?}");
    // The same place through a name used twice on a line.
    let twice = format!("#define N 1.5\n{}", script("a = N + N;"));
    assert_eq!(warnings(&twice).len(), 1);
}

#[test]
fn distances_and_angles() {
    for (text, number) in [
        ("[1]", 65536),
        ("[-1.25]", -81920),
        ("[ - .5 ]", -32768),
        ("<90>", 16380),
        ("<-0.5>", -91),
        ("< 1.999 >", 363),
        ("[-32768]", i32::MIN),
        ("[65535.99999]", 4_294_967_295_u32 as i32),
    ] {
        assert!(warnings(&script(&format!("a = {text};"))).is_empty());
        if text != "[65535.99999]" {
            assert_eq!(value(text), [NUMBER, number as u32], "{text}");
        }
    }
    for text in [
        "[65536]",
        "[-32769]",
        "<99999999>",
        "[1",
        "[a]",
        "<1",
        "[1.2.3]",
        "[]",
    ] {
        fails_at(&script(&format!("a = {text};")), 3, "");
    }
    // An angle beside comparisons.
    let two = [STATIC, 0, NUMBER, 182];
    assert_eq!(value("a < <1>"), [&two[..], &[0x1005_1000]].concat());
    assert_eq!(value("a><1>"), [&two[..], &[0x1005_3000]].concat());
    assert_eq!(value("<1>==<1>"), [NUMBER, 182, NUMBER, 182, 0x1005_5000]);
    assert_eq!(value("<1>>=<1>"), [NUMBER, 182, NUMBER, 182, 0x1005_4000]);
}

#[test]
fn known_numbers_wrap_and_leave_what_the_engine_must_do() {
    for (text, number) in [
        ("0xffff0000 / 65536", -1),
        ("-2147483648 - 1", i32::MAX),
        ("4294967295 + 2", 1),
        ("7 % -3", 1),
        ("-7 % 3 * 2", -2),
        ("6 ^ 3", 5),
        ("-(2 + 3)", -5),
        ("- -3", 3),
        ("[0.5] + <1>", 32950),
    ] {
        assert_eq!(value(text), [NUMBER, number as u32], "{text}");
    }
    let least = i32::MIN as u32;
    let minus_one = u32::MAX;
    assert_eq!(
        value("-2147483648 / -1"),
        [NUMBER, least, NUMBER, minus_one, 0x1003_4000]
    );
    assert_eq!(
        value("-2147483648 % -1"),
        [NUMBER, least, NUMBER, minus_one, 0x1003_4001]
    );
    assert_eq!(
        value("1 + 5 / 0"),
        [NUMBER, 1, NUMBER, 5, NUMBER, 0, 0x1003_4000, 0x1003_1000]
    );
    assert_eq!(
        value("b - 2 - 3"),
        [STATIC, 1, NUMBER, 2, 0x1003_2000, NUMBER, 3, 0x1003_2000]
    );
    assert_eq!(value("-b"), [NUMBER, 0, STATIC, 1, 0x1003_2000]);
}

#[test]
fn both_sides_are_always_worked_out() {
    let get = [NUMBER, 5, 0x1004_2000];
    assert_eq!(
        value("0 && get 5"),
        [&[NUMBER, 0], &get[..], &[0x1005_7000]].concat()
    );
    assert_eq!(
        value("1 or get 5"),
        [&[NUMBER, 1], &get[..], &[0x1005_8000]].concat()
    );
}

#[test]
fn get_takes_a_term_and_up_to_four_values() {
    assert_eq!(
        value("get b + 1"),
        [STATIC, 1, 0x1004_2000, NUMBER, 1, 0x1003_1000]
    );
    assert_eq!(value("get (1 + 2)"), [NUMBER, 3, 0x1004_2000]);
    assert_eq!(value("GET 5 ( )"), [NUMBER, 5, 0x1004_2000]);
    fails_at(&script("\nget 5(1, 2, 3, 4, 5);"), 4, "4 values");
}

#[test]
fn any_order_of_declarations() {
    let source =
        "F() { g = 1; hide leg; call-script Z(); }\npiece leg;\nstatic-var g;\nZ() { }\npiece p;";
    let cob = Cob::read(&compile_text(source).unwrap().cob);
    assert_eq!(cob.pieces, ["leg", "p"]);
    assert_eq!(cob.statics, 1);
}

#[test]
fn keywords_can_be_names() {
    let words = "x y z axis drop attach shadow stop wait now turn move spin scale signal sleep set hide \
        show explode emit speed to around along from type accelerate decelerate cache dont play mission \
        call start script if else while for break continue return var piece static sound unit sfx mask rand";
    for word in words.split(' ') {
        // As a static, and as a local.
        let body = format!("{word} = {word} + 1; ++{word}; if ({word}) {word} = 2; sleep {word} * 1000; \
             if ({word}<5) {word} = {word} - {word}; signal !{word}; set {word} to {word}; get 1({word}); \
             start-script F({word}, 1 + {word}); return {word}; {word} = 3;");
        compile_text(&format!("static-var {word};\nF() {{ {body} }}"))
            .unwrap_or_else(|e| panic!("{word}: {e}"));
        compile_text(&format!("F({word}) {{ {body} }}")).unwrap_or_else(|e| panic!("{word}: {e}"));
        let moves = format!(
            "turn {word} to {}-axis {word} speed 1; hide {word}; show {word}; explode {word} type 1; \
             emit-sfx {word} from {word}; cache {word}; dont-cache {word}; spin {word} around x-axis speed 1; \
             stop-spin {word} around x-axis; wait-for-move {word} along x-axis; call-script {word}({word});",
            word.chars().next().filter(|c| "xyz".contains(*c)).unwrap_or('x')
        );
        let source = format!("piece {word};\n{word}(p) {{ }}\nF() {{ {moves} }}");
        compile_text(&source).unwrap_or_else(|e| panic!("{word}: {e}"));
        assert_eq!(
            warnings(&format!("static-var {word};\n{word} = 5;\nF() {{ }}")).len(),
            1
        );
    }
    let speeds =
        "static-var speed, now;\npiece turn;\nF() { turn turn to x-axis speed speed speed; \
        turn turn to x-axis now now; spin turn around y-axis speed now accelerate speed; }";
    compile_text(speeds).unwrap();
}

#[test]
fn names_that_clash() {
    for (source, line) in [
        ("static-var a;\npiece a;\nF() { }", 2),
        ("piece base,\n arm,\n arm;\nF() { }", 3),
        ("F(p,\n p) { }", 2),
        ("F(p) {\n if (p) { var p; } }", 2),
        ("F() { var x; }\nstatic-var x;", 2),
        ("F() { var x; }\npiece x;", 2),
        ("piece x;\nF(x) { }", 2),
        ("F() { { var x; }\n { var x; } }", 2),
    ] {
        fails_at(source, line, "");
    }
    // The same local in two functions is two locals.
    compile_text("F() { var x; }\nG(x) { }").unwrap();
}

#[test]
fn names_that_differ_in_case() {
    for (source, line) in [
        ("piece arm, ARM;\nF() { }", 1),
        ("F(p) { }\nstatic-var P;", 2),
        ("static-var P;\nF(p) { }", 2),
        ("F() { var x,\n X; }", 2),
        ("F() { }\nf() { }", 2),
    ] {
        let given = warnings(source);
        assert_eq!(given.len(), 1, "{source}: {given:?}");
        assert!(given[0].contains(&format!("line {line}:")), "{given:?}");
    }
    // A static comes before a piece, wherever they are declared.
    let cob = compile_text("piece arm;\nstatic-var ARM;\nF() { arm = arm; }")
        .unwrap()
        .cob;
    assert_eq!(Cob::read(&cob).code[..4], [STATIC, 0, STORE, 0]);
    // A local counts only once it is declared.
    let source = "static-var X;\nF() { x = 1; var x; x = 2; }";
    let cob = Cob::read(&compile_text(source).unwrap().cob);
    assert_eq!(
        cob.code[2..9],
        [STORE, 0, MAKE_LOCAL, NUMBER, 2, STORE_LOCAL, 0]
    );
    // The first of two functions.
    let cob = compile_text("G() { }\ng() { }\nF() { call-script g(); }")
        .unwrap()
        .cob;
    assert_eq!(Cob::read(&cob).function("F")[..3], [0x1006_2000, 0, 0]);
}

#[test]
fn undeclared_names() {
    for (body, line, words) in [
        ("a = 1 +\n c;", 4, "c is not declared"),
        ("a = x;\nvar x;", 3, "x is not declared"),
        ("if (a) { x = 1;\nvar x; }", 3, "x is not declared"),
        ("a = F;", 3, "function"),
        ("turn\n leg to x-axis 1 now;", 4, "no piece called leg"),
        ("hide a;", 3, "no piece called a"),
        ("start-script base();", 3, "no function called base"),
        ("++arm;", 3, "arm is a piece"),
        ("base = 1;", 3, "base is a piece"),
        ("--c;", 3, "c is not declared"),
        ("return (\nc);", 4, "c is not declared"),
    ] {
        fails_at(&script(body), line, words);
    }
}

#[test]
fn locals_are_made_once_before_the_statement_that_holds_them() {
    let body =
        "a = 1; while (a) { var x, y; if (a) { var z; z = 1; } } var w; w = 2; { var v; v = 3; }";
    let code = code(body);
    let made: Vec<usize> = (0..code.len()).filter(|i| code[*i] == MAKE_LOCAL).collect();
    assert_eq!(made, [4, 5, 6, 21, 26]);
    // z is the third local made, w the fourth, v the fifth.
    let stored: Vec<u32> = code
        .windows(2)
        .filter(|pair| pair[0] == STORE_LOCAL)
        .map(|pair| pair[1])
        .collect();
    assert_eq!(stored, [2, 3, 4]);
}

#[test]
fn a_local_can_be_used_after_its_block() {
    assert_eq!(
        code("{ var x; } x = 1;"),
        [MAKE_LOCAL, NUMBER, 1, STORE_LOCAL, 0]
    );
    compile_text(&script("if (a) var x; x = 1;")).unwrap();
}

#[test]
fn parameters_are_the_first_locals() {
    let source = "piece arm;\nQueryWeapon1(q, p) { var x; p = arm; }";
    let cob = Cob::read(&compile_text(source).unwrap().cob);
    assert_eq!(
        cob.code[..7],
        [
            MAKE_LOCAL,
            MAKE_LOCAL,
            MAKE_LOCAL,
            NUMBER,
            0,
            STORE_LOCAL,
            1
        ]
    );
}

/// The last words of a function whose body is `body`.
fn ending(body: &str) -> Vec<u32> {
    let cob = Cob::read(&compile_text(&script(body)).unwrap().cob);
    cob.check();
    cob.code[cob.code.len().saturating_sub(4)..].to_vec()
}

#[test]
fn a_function_never_runs_on() {
    let returns = [NUMBER, 0, RETURN];
    for body in [
        "{ return 1; }",
        "if (a) return 1;",
        "while (a) return 1;",
        "a = 1;",
        "return 1; a = 2;",
        "if (a) { return 1; } else { return 2; }",
    ] {
        assert_eq!(ending(body)[1..], returns, "{body}");
    }
    assert_eq!(ending("a = 1; return a;"), [0, STATIC, 0, RETURN]);
    assert_eq!(ending("a = 1; return a;;"), [0, STATIC, 0, RETURN]);
    let source = "F() { return 5; }\nG() { }";
    assert_eq!(Cob::read(&compile_text(source).unwrap().cob).starts, [0, 3]);
}

#[test]
fn the_shapes_of_choices_and_loops() {
    let set = |number| [NUMBER, number, STORE, 0];
    let choice = [
        &[STATIC, 0, JUMP_IF_ZERO, 10][..],
        &set(1),
        &[JUMP, 14],
        &set(2),
    ];
    assert_eq!(code("if (a) a = 1; else a = 2;"), choice.concat());
    // An else belongs to the nearest if.
    assert_eq!(code("if (a) if (b) ; else ;"), {
        [
            STATIC,
            0,
            JUMP_IF_ZERO,
            10,
            STATIC,
            1,
            JUMP_IF_ZERO,
            10,
            JUMP,
            10,
        ]
    });
    assert_eq!(code("while (a) ;"), [STATIC, 0, JUMP_IF_ZERO, 6, JUMP, 0]);
    assert_eq!(code("if (a);\n{ a = 1; }")[4..], set(1));
}

#[test]
fn for_break_and_continue_mean_what_they_do_in_c() {
    let code_of = |body| code(body);
    let step = [STATIC, 0, NUMBER, 1, 0x1003_1000, STORE, 0];
    let expected = [
        &[NUMBER, 0, STORE, 0, STATIC, 0, JUMP_IF_ZERO, 21][..],
        // `continue` goes to the last clause, and `break` past the end.
        &[JUMP, 12, JUMP, 21],
        &step,
        &[JUMP, 4],
    ];
    assert_eq!(
        code_of("for (a = 0; a; ++a) { continue; break; }"),
        expected.concat()
    );
    assert_eq!(code_of("while (1) { continue; break; }"), {
        [NUMBER, 1, JUMP_IF_ZERO, 10, JUMP, 8, JUMP, 10, JUMP, 0]
    });
    assert_eq!(
        code_of("while (1) { while (a) break; break; }")[8..],
        [JUMP, 12, JUMP, 4, JUMP, 16, JUMP, 0]
    );
    for body in [
        "break;",
        "if (a) continue;",
        "while (a) ; break;",
        "for (break;;) ;",
    ] {
        fails_at(&script(body), 3, "outside a loop");
    }
}

#[test]
fn hyphenated_words_can_be_spaced_out() {
    let spaced =
        "wait -\n for - turn arm around y - axis; call - script F(); emit - sfx 1 from arm; \
        set - signal - mask 1; dont - shadow arm; attach - unit 1 to 2; drop - unit 1;";
    assert_eq!(
        code(spaced),
        code(&spaced.replace(" - ", "-").replace(" -\n ", "-"))
    );
    let subtract = "static-var set, signal, mask;\nF() { set = set-signal-mask; }";
    compile_text(subtract).unwrap();
}

#[test]
fn sounds_and_missions_are_refused_by_name() {
    for (body, name) in [
        ("play-sound(\"boom\", 1);", "play-sound"),
        ("Play-Sound \"boom\";", "play-sound"),
        ("stop-sound(\"boom\");", "stop-sound"),
        ("mission-command \"go\";", "mission-command"),
    ] {
        fails_at(&script(body), 3, name);
    }
    fails_at("sound a, b;\nF() { }", 1, "sound");
}

#[test]
fn things_that_are_not_statements() {
    for body in [
        "a;",
        "1;",
        "a + 1;",
        "F();",
        "turn arm to w-axis 1 now;",
        "turn arm to x-axis 1;",
        "hide;",
        "hide 1;",
        "a = 1 2;",
        "a == 1;",
        "var 5;",
        "var x = 1;",
        "if a = 1;",
        "if (a = 1) ;",
        "else a = 1;",
        "spin arm around x-axis;",
        "emit-sfx 1;",
        "a = b ? 1 : 2;",
        "a = \"text\";",
        "a = $;",
    ] {
        fails_at(&script(body), 3, "");
    }
    for source in [
        "piece;\nF() { }",
        "piece a b;\nF() { }",
        "F {\n}",
        "F() { } }\n",
        "5;\nF() { }",
    ] {
        fails_at(source, 1, "");
    }
}

#[test]
fn assignments_outside_functions() {
    let source = "static-var a;\na = 1.5; b = 2;\nF() { }\na = [1] * 2;";
    let given = warnings(source);
    assert_eq!(given.len(), 3, "{given:?}");
    assert!(
        given[0].starts_with("main.bos line 2: `a = 1.5;`"),
        "{given:?}"
    );
    // One with no `;` does not swallow the function after it.
    let cob = compile_text("static-var a;\na = 1\nF() { a = 2; }")
        .unwrap()
        .cob;
    assert_eq!(Cob::read(&cob).functions, ["F"]);
}

#[test]
fn one_warning_about_scale_for_the_script() {
    let body = "wait-for-scale arm along y-axis;\nscale arm to x-axis 1 now;";
    let given = warnings(&format!(
        "{}\nG() {{ scale base to z-axis 1 speed 2; }}",
        script(body)
    ));
    assert_eq!(given.len(), 1);
    assert!(given[0].starts_with("main.bos line 3:"), "{given:?}");
}

#[test]
fn lua_functions_are_functions() {
    let source = "lua_Go() { }\nF() { call-script LUA_go(1); }";
    let cob = Cob::read(&compile_text(source).unwrap().cob);
    assert_eq!(cob.functions, ["lua_Go", "F"]);
    assert_eq!(cob.function("F")[2..5], [0x1006_2000, 0, 1]);
}

#[test]
fn a_script_with_no_functions_is_refused() {
    fails_at("", 1, "no functions");
    fails_at("piece base;", 1, "no functions");
}

#[test]
fn errors_and_warnings_say_which_file() {
    let files = [("x.h", "static-var s;\nG() {\n s = 1.5;\n}\n")];
    let compiled = compile_with("#include \"x.h\"\nF() { s = 2.5; }", &files).unwrap();
    let given: Vec<(String, bool)> = compiled
        .warnings
        .iter()
        .map(|w| (w.to_string(), w.main))
        .collect();
    assert!(given[0].0.starts_with("x.h line 3:") && !given[0].1);
    assert!(given[1].0.starts_with("main.bos line 2:") && given[1].1);

    let error = compile_with("#include \"x.h\"\nF() {\n G = 1; }", &files).unwrap_err();
    assert!(
        error.to_string().starts_with("main.bos line 3: G is"),
        "{error}"
    );
    let error = coilbox_bos2lua::CompileError {
        file: None,
        line: None,
        message: "alone".to_string(),
    };
    assert_eq!(error.to_string(), "alone");
}

#[test]
fn locals_read_in_values() {
    let body = "var x; x = a; a = x;";
    assert_eq!(code(body)[5..], [LOCAL, 0, STORE, 0]);
}
