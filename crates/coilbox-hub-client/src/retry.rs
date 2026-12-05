//! How a hub's answer decides whether a request is sent again.

use std::time::Duration;

use serde::Serialize;

/// How many times one request may be sent before the run gives up on it.
///
/// Only a [`Verdict::Transient`] answer is ever sent twice, and a run that
/// exhausts these ends, so a hub answering 503 to everything costs three requests
/// rather than three hundred. That second bound is the point: an unbounded retry
/// on a persistent 5xx is a worse bug than the one this file is fixing.
pub const UPLOAD_ATTEMPTS: u32 = 3;

/// How long to wait before the second attempt, doubled before the third.
///
/// Short, because the failure being waited out is an answer rather than a
/// silence: a cold start is already covered by the request timeout, and a 502 or
/// a quota read that failed comes back straight away. So the whole of a
/// request's retry budget is a second and a half.
pub const RETRY_BACKOFF: Duration = Duration::from_millis(500);

/// Whether another request would say anything different (issue #1634).
///
/// The same split `coilbox_oauth::AuthError::needs_sign_in` makes one layer
/// down, and made for the same reason: a failure that will never come out
/// differently has to be told apart from one that will, or the client sends the
/// same bytes until something else stops it.
///
/// Read off the hub's status alone. The hub's own words are what a person is
/// shown, but nothing here parses them: a rule about a message is a rule that
/// breaks when somebody rewords an error.
///
/// # What the hub actually answers, and what each one means
///
/// Replayed through the hub's own `checkAssetImage` and read out of its upload
/// route (`app/api/v1/assets/upload/route.ts`), rather than assumed:
///
/// - **400** the bytes are not what the class is: not square, not lossless, too
///   few bits a channel, not grayscale, no header the hub can measure, a variant
///   it stores nothing for, or a declaration it will not parse.
/// - **413** too many pixels on the longest edge, more bytes than the class
///   allows, or an account over its storage quota.
/// - **415** the declared type is not the class's, or the bytes are not the
///   declared type.
/// - **403** the hub has no recorded permission to redistribute pictures for that
///   game or map.
/// - **409** the identity is another account's, or was rejected by a moderator, or
///   is already held at this `source_hash`, or the unit is at its render ceiling.
/// - **401** no token, or one the hub will not take.
/// - **429** more uploads for that game, or for maps, than the hourly cap.
/// - **5xx** the asset store refused, a quota could not be read, the row could not
///   be written, or the hub is not configured.
///
/// Every one of those is refused before a byte is written, which is why retrying
/// one costs the hub nothing and buys the sender nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// These bytes get this answer for ever. Sent once, never again, and somebody
    /// is told: a dimension or type refusal means coilbox made a picture that does
    /// not match the class it labelled it with, which is a bug here rather than
    /// anything the hub or the user did.
    ///
    /// The run carries on to the next picture, because this is about one picture.
    /// `SAME_REFUSAL_LIMIT` in the app's picture upload is what stops that being
    /// true three hundred times in a row.
    Terminal,
    /// The hub could not answer just now. Tried again, up to [`UPLOAD_ATTEMPTS`],
    /// and the run ends if it still cannot.
    Transient,
    /// Not about this picture at all: the account, or the allowance. The same
    /// answer for every asset left in the run and not one another request changes,
    /// so the run ends without a retry.
    Blocked,
}

/// What the hub's status is worth doing about.
///
/// 429 is [`Verdict::Blocked`] rather than [`Verdict::Transient`] on purpose. It
/// is worth trying again, but not in this run: the cap is a count of rows written
/// in the last hour, so a second attempt half a second later asks a question whose
/// answer cannot have moved. Ending the run is what "later" means here.
///
/// Two of these are imprecise and cannot be made precise from a status. The
/// account storage quota shares 413 with the pixel and byte caps, and the hub's
/// monthly allowance shares 503 with the failures that really are transient. Both
/// err in the affordable direction: the quota costs at most
/// `SAME_REFUSAL_LIMIT` requests before the run stops, and the allowance at most
/// [`UPLOAD_ATTEMPTS`].
pub fn verdict_for(status: u16) -> Verdict {
    match status {
        401 | 429 => Verdict::Blocked,
        500..=599 => Verdict::Transient,
        _ => Verdict::Terminal,
    }
}
