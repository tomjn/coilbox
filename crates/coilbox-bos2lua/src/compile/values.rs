//! Values: what a statement pushes on the stack before its instruction.

use super::code::{place_of, Writer};
use super::opcodes as op;
use crate::fault::Fault;
use crate::parse::{Expr, Stmt};

/// How many values `get` always passes when it passes any.
const GET_VALUES: usize = 4;

/// What a name in a value stands for, with its number.
pub enum Meaning {
    Local(u32),
    Static(u32),
    Piece(u32),
}

impl Writer<'_> {
    /// Writes code that pushes `value`, which is part of `stmt`. Returns the
    /// number it pushes when that is known already, in which case the code is
    /// that one push and nothing else.
    pub fn value(&mut self, value: &Expr, stmt: &Stmt) -> Result<Option<i32>, Fault> {
        // `a + b + c` is a tree that leans left, as deep as it is long. This
        // walks down that side in a loop so that a long one is no trouble.
        let mut waiting = Vec::new();
        let mut first = value;
        while let Expr::Bin(operator, left, right) = first {
            waiting.push((operator, right));
            first = left;
        }
        let start = self.position();
        let mut known = self.operand(first, stmt)?;
        while let Some((operator, right)) = waiting.pop() {
            let right = self.value(right, stmt)?;
            known = self.operate(operator, start, known, right);
        }
        Ok(known)
    }

    pub fn number(&mut self, value: i32) -> Option<i32> {
        self.emit(&[op::PUSH_NUMBER, value as u32]);
        Some(value)
    }

    /// Writes one operator, or replaces the two numbers pushed since `start`
    /// with the answer.
    fn operate(
        &mut self,
        operator: &str,
        start: u32,
        left: Option<i32>,
        right: Option<i32>,
    ) -> Option<i32> {
        let answer = left
            .zip(right)
            .and_then(|(left, right)| answer(operator, left, right));
        if let Some(answer) = answer {
            self.rewind(start);
            return self.number(answer);
        }
        self.emit(&[instruction(operator)]);
        None
    }

    /// Anything but an operator between two values.
    fn operand(&mut self, value: &Expr, stmt: &Stmt) -> Result<Option<i32>, Fault> {
        match value {
            // Numbers above 2147483647 keep their 32 bits.
            Expr::Num(n) | Expr::Angle(_, n) | Expr::Linear(_, n) => {
                return Ok(self.number(*n as i32))
            }
            Expr::Name(name) | Expr::Const(name) => self.named(name, stmt)?,
            Expr::Neg(inner) => {
                let start = self.position();
                self.number(0);
                let inner = self.value(inner, stmt)?;
                return Ok(self.operate("-", start, Some(0), inner));
            }
            Expr::Not(inner) => {
                self.value(inner, stmt)?;
                self.emit(&[op::NOT]);
            }
            Expr::Rand(low, high) => {
                self.value(low, stmt)?;
                self.value(high, stmt)?;
                self.emit(&[op::RAND]);
            }
            Expr::Get(id, values) => self.get(id, values, stmt)?,
            Expr::Bin(..) => return self.value(value, stmt),
        }
        Ok(None)
    }

    fn get(&mut self, id: &Expr, values: &[Expr], stmt: &Stmt) -> Result<(), Fault> {
        self.value(id, stmt)?;
        if values.is_empty() {
            self.emit(&[op::GET]);
            return Ok(());
        }
        for value in values {
            self.value(value, stmt)?;
        }
        for _ in values.len()..GET_VALUES {
            self.number(0);
        }
        self.emit(&[op::GET_WITH_VALUES]);
        Ok(())
    }

    fn named(&mut self, name: &str, stmt: &Stmt) -> Result<(), Fault> {
        let push = match self.meaning(name, stmt)? {
            Meaning::Local(number) => [op::PUSH_LOCAL, number],
            Meaning::Static(number) => [op::PUSH_STATIC, number],
            Meaning::Piece(number) => [op::PUSH_NUMBER, number],
        };
        self.emit(&push);
        Ok(())
    }

    /// What `name` stands for in a value or on the left of an `=`.
    pub fn meaning(&self, name: &str, stmt: &Stmt) -> Result<Meaning, Fault> {
        let find = |table: &super::names::Table| table.find(name).map(|number| number as u32);
        let meaning = find(&self.locals)
            .map(Meaning::Local)
            .or_else(|| find(&self.names.statics).map(Meaning::Static))
            .or_else(|| find(&self.names.pieces).map(Meaning::Piece));
        meaning.ok_or_else(|| {
            let message = if self.names.functions.find(name).is_some() {
                format!("{name} is a function, and only call-script or start-script can use it")
            } else {
                format!("{name} is not declared before it is used here")
            };
            Fault::new(place_of(stmt, name), message)
        })
    }
}

/// The answer the engine would give, for the operators worked out in advance.
fn answer(operator: &str, left: i32, right: i32) -> Option<i32> {
    Some(match operator {
        "+" => left.wrapping_add(right),
        "-" => left.wrapping_sub(right),
        "*" => left.wrapping_mul(right),
        // Left to the engine when `right` is 0 or the answer does not fit.
        "/" => left.checked_div(right)?,
        "%" => left.checked_rem(right)?,
        "&" => left & right,
        "|" => left | right,
        "^" => left ^ right,
        _ => return None,
    })
}

/// The instruction for an operator, as the parser spells it.
fn instruction(operator: &str) -> u32 {
    match operator {
        "+" => op::ADD,
        "-" => op::SUBTRACT,
        "*" => op::MULTIPLY,
        "/" => op::DIVIDE,
        "%" => op::REMAINDER,
        "&" => op::BIT_AND,
        "|" => op::BIT_OR,
        "^" => op::BIT_XOR,
        "<" => op::LESS,
        "<=" => op::LESS_OR_EQUAL,
        ">" => op::GREATER,
        ">=" => op::GREATER_OR_EQUAL,
        "==" => op::EQUAL,
        "!=" => op::NOT_EQUAL,
        "&&" => op::AND,
        "||" => op::OR,
        "^^" => op::XOR,
        other => unreachable!("the parser has no operator {other}"),
    }
}
