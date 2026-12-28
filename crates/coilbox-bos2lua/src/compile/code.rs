//! Functions and statements, as instructions.

use super::names::{each_local, Names, Table};
use super::opcodes as op;
use super::values::Meaning;
use crate::fault::{Fault, Place, Remark};
use crate::parse::{Axis, Expr, Func, Hint, Item, ItemKind, Stmt, StmtKind};

/// The code of every function, end to end.
pub struct Code {
    pub words: Vec<u32>,
    /// Where each function starts in `words`.
    pub starts: Vec<u32>,
}

pub fn write(items: &[Item], names: &Names) -> Result<(Code, Vec<Remark>), Fault> {
    let mut writer = Writer {
        names,
        words: Vec::new(),
        locals: Table::default(),
        loops: Vec::new(),
        scale_warning: None,
    };
    let mut starts = Vec::new();
    for item in items {
        if let ItemKind::Func(func) = &item.kind {
            starts.push(writer.position());
            writer.function(func)?;
        }
    }
    let code = Code {
        words: writer.words,
        starts,
    };
    Ok((code, writer.scale_warning.into_iter().collect()))
}

/// Where `name` is in `stmt`.
pub fn place_of(stmt: &Stmt, name: &str) -> Place {
    let word = stmt.names.iter().find(|word| word.text == name);
    word.map_or(start_of(stmt), |word| word.place)
}

fn start_of(stmt: &Stmt) -> Place {
    Place {
        file: stmt.file,
        line: stmt.line,
    }
}

/// The jumps out of a loop, or on to its next round, whose targets are not
/// known until the rest of the loop is written.
#[derive(Default)]
struct Loop {
    breaks: Vec<Jump>,
    continues: Vec<Jump>,
}

/// Where the target of a jump goes, once it is known.
struct Jump(usize);

pub struct Writer<'n> {
    pub names: &'n Names,
    words: Vec<u32>,
    /// The locals declared so far in the function being written.
    pub locals: Table,
    loops: Vec<Loop>,
    /// Given once, for the first statement about size.
    scale_warning: Option<Remark>,
}

impl Writer<'_> {
    pub fn emit(&mut self, words: &[u32]) {
        self.words.extend_from_slice(words);
    }

    /// How many words there are so far. `cob::layout` refuses a script with
    /// too many for this to hold.
    pub fn position(&self) -> u32 {
        self.words.len() as u32
    }

    /// Takes back everything written since `position`.
    pub fn rewind(&mut self, position: u32) {
        self.words.truncate(position as usize);
    }

    fn jump(&mut self, instruction: u32) -> Jump {
        self.emit(&[instruction, 0]);
        Jump(self.words.len() - 1)
    }

    /// Makes `jump` come here.
    fn land(&mut self, jump: Jump) {
        self.words[jump.0] = self.position();
    }

    fn function(&mut self, func: &Func) -> Result<(), Fault> {
        self.locals = Table::default();
        for param in &func.params {
            self.emit(&[op::MAKE_LOCAL]);
            self.locals.add(param);
        }
        for stmt in &func.body {
            self.make_locals(stmt)?;
            self.statement(stmt)?;
        }
        let mut written = func.body.iter().rev();
        let last = written.find(|stmt| !matches!(stmt.kind, StmtKind::Empty));
        if !last.is_some_and(|stmt| matches!(stmt.kind, StmtKind::Return(_))) {
            self.number(0);
            self.emit(&[op::RETURN]);
        }
        Ok(())
    }

    /// Makes every local declared anywhere in a statement at the top level of
    /// a function. Doing it here makes each one once, whatever the conditions
    /// and loops inside the statement do.
    fn make_locals(&mut self, stmt: &Stmt) -> Result<(), Fault> {
        each_local(stmt, &mut |_| {
            self.emit(&[op::MAKE_LOCAL]);
            Ok(())
        })
    }

    fn statements(&mut self, stmts: &[Stmt]) -> Result<(), Fault> {
        stmts.iter().try_for_each(|stmt| self.statement(stmt))
    }

    fn statement(&mut self, stmt: &Stmt) -> Result<(), Fault> {
        match &stmt.kind {
            StmtKind::Block(body, _) => self.statements(body),
            StmtKind::If {
                cond, then, els, ..
            } => {
                let els = els.as_ref().map(|(body, _)| &body[..]);
                self.choice(stmt, cond, then, els)
            }
            StmtKind::While { cond, body, .. } => self.repeat(stmt, Some(cond), None, body),
            StmtKind::For {
                init,
                cond,
                step,
                body,
                ..
            } => {
                if let Some(init) = init {
                    self.statement(init)?;
                }
                self.repeat(stmt, cond.as_ref(), step.as_deref(), body)
            }
            StmtKind::Break => self.leave(stmt, |inner| &mut inner.breaks),
            StmtKind::Continue => self.leave(stmt, |inner| &mut inner.continues),
            _ => self.simple(stmt),
        }
    }

    fn choice(
        &mut self,
        stmt: &Stmt,
        cond: &Expr,
        then: &[Stmt],
        els: Option<&[Stmt]>,
    ) -> Result<(), Fault> {
        self.value(cond, stmt)?;
        let to_else = self.jump(op::JUMP_IF_ZERO);
        self.statements(then)?;
        let Some(els) = els else {
            self.land(to_else);
            return Ok(());
        };
        let to_end = self.jump(op::JUMP);
        self.land(to_else);
        self.statements(els)?;
        self.land(to_end);
        Ok(())
    }

    /// A `while`, or a `for` after its first clause.
    fn repeat(
        &mut self,
        stmt: &Stmt,
        cond: Option<&Expr>,
        step: Option<&Stmt>,
        body: &[Stmt],
    ) -> Result<(), Fault> {
        let start = self.position();
        let mut to_end = None;
        if let Some(cond) = cond {
            self.value(cond, stmt)?;
            to_end = Some(self.jump(op::JUMP_IF_ZERO));
        }
        self.loops.push(Loop::default());
        self.statements(body)?;
        let Loop { breaks, continues } = self.loops.pop().unwrap_or_default();
        for jump in continues {
            self.land(jump);
        }
        if let Some(step) = step {
            self.statement(step)?;
        }
        self.emit(&[op::JUMP, start]);
        for jump in breaks.into_iter().chain(to_end) {
            self.land(jump);
        }
        Ok(())
    }

    /// A `break` or a `continue`, kept in the list that `list` picks.
    fn leave(&mut self, stmt: &Stmt, list: fn(&mut Loop) -> &mut Vec<Jump>) -> Result<(), Fault> {
        let jump = self.jump(op::JUMP);
        let Some(inner) = self.loops.last_mut() else {
            return Err(Fault::new(start_of(stmt), "this is outside a loop"));
        };
        list(inner).push(jump);
        Ok(())
    }

    /// A statement with no other statement inside it.
    fn simple(&mut self, stmt: &Stmt) -> Result<(), Fault> {
        match &stmt.kind {
            StmtKind::Empty | StmtKind::Define(_) => {}
            // `make_locals` has made them. From here on they can be used.
            StmtKind::Var(names) => names.iter().for_each(|name| self.locals.add(name)),

            StmtKind::Assign(name, value) => {
                self.value(value, stmt)?;
                self.store(name, stmt)?;
            }
            StmtKind::Inc(name) => self.change_by_one(name, op::ADD, stmt)?,
            StmtKind::Dec(name) => self.change_by_one(name, op::SUBTRACT, stmt)?,

            StmtKind::Turn {
                piece,
                axis,
                dest,
                speed,
            } => {
                let what = [op::TURN, op::TURN_NOW];
                self.towards(stmt, what, piece, Some(*axis), dest, speed.as_ref())?;
            }
            StmtKind::Move {
                piece,
                axis,
                dest,
                speed,
            } => {
                let what = [op::MOVE, op::MOVE_NOW];
                self.towards(stmt, what, piece, Some(*axis), dest, speed.as_ref())?;
            }
            // The engine changes the size of the whole piece, so no axis.
            StmtKind::Scale { piece, dest, speed } => {
                self.warn_about_scale(stmt);
                let what = [op::SCALE, op::SCALE_NOW];
                self.towards(stmt, what, piece, None, dest, speed.as_ref())?;
            }
            StmtKind::Spin {
                piece,
                axis,
                speed,
                accel,
            } => {
                self.value_or_zero(accel.as_ref(), stmt)?;
                self.value(speed, stmt)?;
                self.at_axis(stmt, op::SPIN, piece, *axis)?;
            }
            StmtKind::StopSpin { piece, axis, decel } => {
                self.value_or_zero(decel.as_ref(), stmt)?;
                self.at_axis(stmt, op::STOP_SPIN, piece, *axis)?;
            }
            StmtKind::WaitTurn(piece, axis) => {
                self.at_axis(stmt, op::WAIT_FOR_TURN, piece, *axis)?;
            }
            StmtKind::WaitMove(piece, axis) => {
                self.at_axis(stmt, op::WAIT_FOR_MOVE, piece, *axis)?;
            }
            StmtKind::WaitScale(piece) => {
                self.warn_about_scale(stmt);
                self.at_piece(stmt, op::WAIT_FOR_SCALE, piece)?;
            }

            StmtKind::Show(piece) => self.at_piece(stmt, op::SHOW, piece)?,
            StmtKind::Hide(piece) => self.at_piece(stmt, op::HIDE, piece)?,
            StmtKind::EmitSfx(effect, piece) => {
                self.value(effect, stmt)?;
                self.at_piece(stmt, op::EMIT_SFX, piece)?;
            }
            StmtKind::Explode(piece, flags) => {
                self.value(flags, stmt)?;
                self.at_piece(stmt, op::EXPLODE, piece)?;
            }
            StmtKind::Hint(hint, piece) => {
                let what = match hint {
                    Hint::Cache => op::CACHE,
                    Hint::DontCache => op::DONT_CACHE,
                    Hint::DontShade | Hint::DontShadow => op::DONT_SHADE_OR_SHADOW,
                };
                self.at_piece(stmt, what, piece)?;
            }

            StmtKind::Call(name, args) => self.run(stmt, op::CALL_SCRIPT, name, args)?,
            StmtKind::Start(name, args) => self.run(stmt, op::START_SCRIPT, name, args)?,
            StmtKind::Signal(mask) => self.with(stmt, &[mask], op::SIGNAL)?,
            StmtKind::SetSignalMask(mask) => self.with(stmt, &[mask], op::SET_SIGNAL_MASK)?,
            StmtKind::Sleep(time) => self.with(stmt, &[time], op::SLEEP)?,
            StmtKind::Return(value) => {
                self.value_or_zero(value.as_ref(), stmt)?;
                self.emit(&[op::RETURN]);
            }

            StmtKind::Set(id, value) => self.with(stmt, &[id, value], op::SET)?,
            StmtKind::Get(value) => self.with(stmt, &[value], op::DROP)?,
            StmtKind::AttachUnit(unit, piece) => {
                self.value(unit, stmt)?;
                self.value(piece, stmt)?;
                // A place on the stack that the engine does not use.
                self.number(0);
                self.emit(&[op::ATTACH_UNIT]);
            }
            StmtKind::DropUnit(unit) => self.with(stmt, &[unit], op::DROP_UNIT)?,

            // `parse_strict` gives none of these, and `statement` has dealt
            // with the ones that hold other statements.
            StmtKind::PlaySound(..)
            | StmtKind::MissionCommand(_)
            | StmtKind::Ignored
            | StmtKind::Block(..)
            | StmtKind::If { .. }
            | StmtKind::While { .. }
            | StmtKind::For { .. }
            | StmtKind::Break
            | StmtKind::Continue => {
                return Err(Fault::new(
                    start_of(stmt),
                    "this statement cannot be compiled",
                ));
            }
        }
        Ok(())
    }

    /// Pushes `values` in order, then writes `instruction`.
    fn with(&mut self, stmt: &Stmt, values: &[&Expr], instruction: u32) -> Result<(), Fault> {
        for value in values {
            self.value(value, stmt)?;
        }
        self.emit(&[instruction]);
        Ok(())
    }

    fn value_or_zero(&mut self, value: Option<&Expr>, stmt: &Stmt) -> Result<(), Fault> {
        match value {
            Some(value) => self.value(value, stmt)?,
            None => self.number(0),
        };
        Ok(())
    }

    fn change_by_one(&mut self, name: &str, operator: u32, stmt: &Stmt) -> Result<(), Fault> {
        self.value(&Expr::Name(name.to_string()), stmt)?;
        self.number(1);
        self.emit(&[operator]);
        self.store(name, stmt)
    }

    fn store(&mut self, name: &str, stmt: &Stmt) -> Result<(), Fault> {
        let store = match self.meaning(name, stmt)? {
            Meaning::Local(number) => [op::STORE_LOCAL, number],
            Meaning::Static(number) => [op::STORE_STATIC, number],
            Meaning::Piece(_) => {
                return Err(Fault::new(
                    place_of(stmt, name),
                    format!("{name} is a piece, and nothing can be stored in a piece"),
                ));
            }
        };
        self.emit(&store);
        Ok(())
    }

    /// A change to a piece that takes time at a speed, or none with `now`. The
    /// two instructions are for those two cases, in that order.
    fn towards(
        &mut self,
        stmt: &Stmt,
        [timed, at_once]: [u32; 2],
        piece: &str,
        axis: Option<Axis>,
        dest: &Expr,
        speed: Option<&Expr>,
    ) -> Result<(), Fault> {
        if let Some(speed) = speed {
            self.value(speed, stmt)?;
        }
        self.value(dest, stmt)?;
        let instruction = if speed.is_some() { timed } else { at_once };
        match axis {
            Some(axis) => self.at_axis(stmt, instruction, piece, axis),
            None => self.at_piece(stmt, instruction, piece),
        }
    }

    fn at_piece(&mut self, stmt: &Stmt, instruction: u32, piece: &str) -> Result<(), Fault> {
        let number = self.piece(stmt, piece)?;
        self.emit(&[instruction, number]);
        Ok(())
    }

    fn at_axis(
        &mut self,
        stmt: &Stmt,
        instruction: u32,
        piece: &str,
        axis: Axis,
    ) -> Result<(), Fault> {
        let axis = match axis {
            Axis::X => 0,
            Axis::Y => 1,
            Axis::Z => 2,
        };
        self.at_piece(stmt, instruction, piece)?;
        self.emit(&[axis]);
        Ok(())
    }

    fn piece(&self, stmt: &Stmt, name: &str) -> Result<u32, Fault> {
        let number = self.names.pieces.find(name);
        number.map(|number| number as u32).ok_or_else(|| {
            Fault::new(
                place_of(stmt, name),
                format!("there is no piece called {name}"),
            )
        })
    }

    fn run(
        &mut self,
        stmt: &Stmt,
        instruction: u32,
        name: &str,
        args: &[Expr],
    ) -> Result<(), Fault> {
        let Some(function) = self.names.functions.find(name) else {
            return Err(Fault::new(
                place_of(stmt, name),
                format!("there is no function called {name}"),
            ));
        };
        for arg in args {
            self.value(arg, stmt)?;
        }
        self.emit(&[instruction, function as u32, args.len() as u32]);
        Ok(())
    }

    fn warn_about_scale(&mut self, stmt: &Stmt) {
        self.scale_warning.get_or_insert_with(|| {
            let message = "the engine scales the whole piece, whatever axis is written";
            (start_of(stmt), message.to_string())
        });
    }
}
