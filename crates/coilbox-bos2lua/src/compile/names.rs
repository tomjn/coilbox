//! What a script declares, and the names it may not use twice.

use crate::fault::{Fault, Place, Remark};
use crate::parse::{Func, Item, ItemKind, Stmt, StmtKind, Word};
use std::collections::HashMap;

/// Names of one kind, numbered from 0 in the order they are declared.
#[derive(Default)]
pub struct Table {
    pub spelled: Vec<String>,
    /// The number of the first name with each spelling, in lower case.
    first: HashMap<String, usize>,
}

impl Table {
    pub fn add(&mut self, name: &str) {
        let number = self.spelled.len();
        self.spelled.push(name.to_string());
        self.first
            .entry(name.to_ascii_lowercase())
            .or_insert(number);
    }

    pub fn find(&self, name: &str) -> Option<usize> {
        self.first.get(&name.to_ascii_lowercase()).copied()
    }
}

/// Everything declared outside a function.
#[derive(Default)]
pub struct Names {
    pub pieces: Table,
    pub statics: Table,
    pub functions: Table,
}

/// The names in `items`, and a warning for each one that differs from an
/// earlier one only in letter case.
pub fn declare(items: &[Item]) -> Result<(Names, Vec<Remark>), Fault> {
    let mut declarer = Declarer::default();
    for item in items {
        declarer.item(item)?;
    }
    Ok((declarer.names, declarer.warnings))
}

/// Calls `found` with each name that a `var` in `stmt` declares, in order.
pub fn each_local<'s, E>(
    stmt: &'s Stmt,
    found: &mut dyn FnMut(&'s Word) -> Result<(), E>,
) -> Result<(), E> {
    let mut all = |stmts: &'s [Stmt]| stmts.iter().try_for_each(|s| each_local(s, found));
    match &stmt.kind {
        StmtKind::Var(_) => stmt.names.iter().try_for_each(found),
        StmtKind::Block(body, _) | StmtKind::While { body, .. } => all(body),
        StmtKind::If { then, els, .. } => {
            all(then)?;
            els.as_ref().map_or(Ok(()), |(body, _)| all(body))
        }
        StmtKind::For {
            init, step, body, ..
        } => {
            for clause in [init, step].into_iter().flatten() {
                all(std::slice::from_ref(clause))?;
            }
            all(body)
        }
        _ => Ok(()),
    }
}

/// In the order a value looks a name up, last first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    Function,
    Piece,
    Static,
    Local,
}

impl Kind {
    fn described(self) -> &'static str {
        match self {
            Kind::Function => "function",
            Kind::Piece => "piece",
            Kind::Static => "static-var",
            Kind::Local => "local variable",
        }
    }
}

/// Names that a later one is checked against.
#[derive(Default)]
struct Taken {
    exact: HashMap<String, Kind>,
    /// The first name with each spelling, by that spelling in lower case.
    alike: HashMap<String, (String, Kind)>,
}

impl Taken {
    fn add(&mut self, name: &str, kind: Kind) {
        self.exact.insert(name.to_string(), kind);
        self.alike
            .entry(name.to_ascii_lowercase())
            .or_insert_with(|| (name.to_string(), kind));
    }
}

#[derive(Default)]
struct Declarer {
    names: Names,
    functions: Taken,
    pieces_and_statics: Taken,
    /// The locals of every function read so far.
    locals: Taken,
    warnings: Vec<Remark>,
}

impl Declarer {
    fn item(&mut self, item: &Item) -> Result<(), Fault> {
        match &item.kind {
            ItemKind::Pieces(_) => self.outside(&item.names, Kind::Piece),
            ItemKind::Statics(_) => self.outside(&item.names, Kind::Static),
            ItemKind::Func(func) => self.function(func, &item.names),
            ItemKind::Stray { text, line } => {
                let place = Place {
                    file: item.file,
                    line: *line,
                };
                self.warnings.push((
                    place,
                    format!("`{text}` does nothing, because it is outside any function"),
                ));
                Ok(())
            }
            _ => Ok(()),
        }
    }

    fn outside(&mut self, words: &[Word], kind: Kind) -> Result<(), Fault> {
        for word in words {
            let warning = check(word, kind, &[&self.pieces_and_statics, &self.locals])?;
            self.warnings.extend(warning);
            self.pieces_and_statics.add(&word.text, kind);
            let table = match kind {
                Kind::Piece => &mut self.names.pieces,
                _ => &mut self.names.statics,
            };
            table.add(&word.text);
        }
        Ok(())
    }

    fn function(&mut self, func: &Func, words: &[Word]) -> Result<(), Fault> {
        let Some((name, params)) = words.split_first() else {
            return Ok(());
        };
        let warning = check(name, Kind::Function, &[&self.functions])?;
        self.warnings.extend(warning);
        self.functions.add(&name.text, Kind::Function);
        self.names.functions.add(&name.text);

        let mut own = Taken::default();
        let mut add = |word: &Word| {
            let warning = check(word, Kind::Local, &[&own, &self.pieces_and_statics])?;
            self.warnings.extend(warning);
            own.add(&word.text, Kind::Local);
            self.locals.add(&word.text, Kind::Local);
            Ok(())
        };
        params.iter().try_for_each(&mut add)?;
        func.body
            .iter()
            .try_for_each(|stmt| each_local(stmt, &mut add))
    }
}

/// Refuses a name that is taken, and warns about one that is taken in another
/// letter case.
fn check(word: &Word, kind: Kind, taken: &[&Taken]) -> Result<Option<Remark>, Fault> {
    let name = &word.text;
    if let Some(earlier) = taken.iter().find_map(|t| t.exact.get(name)) {
        let message = if *earlier == kind {
            format!("{name} is declared twice")
        } else {
            format!("{name} is already a {}", earlier.described())
        };
        return Err(Fault::new(word.place, message));
    }
    let lower = name.to_ascii_lowercase();
    let alike = taken.iter().find_map(|t| t.alike.get(&lower));
    Ok(alike.map(|(earlier, earlier_kind)| {
        let meaning = if *earlier_kind == kind {
            format!("both mean {earlier}")
        } else {
            format!(
                "both mean the {} in a value",
                kind.max(*earlier_kind).described()
            )
        };
        let message = format!("{name} and {earlier} differ only in letter case, so {meaning}");
        (word.place, message)
    }))
}
