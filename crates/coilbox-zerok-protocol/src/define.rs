//! The macros that turn the list in [`crate::types`] into Rust types.
//!
//! A field is written `"WireName" field: Type` when it is always sent, and
//! `"WireName" field?: Type` when it can be missing. The second kind becomes an
//! `Option`, and is left out of the JSON when it is `None`.

/// One JSON object as a struct.
macro_rules! object {
    ($(#[$doc:meta])* $name:ident {
        $($(#[$note:meta])* $wire:literal $field:ident $(?: $maybe:ty)? $(: $always:ty)?),* $(,)?
    }) => {
        $(#[$doc])*
        #[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
        #[serde(default)]
        pub struct $name {
            $(
                $(#[$note])*
                $(#[serde(rename = $wire)] pub $field: $always,)?
                $(
                    #[serde(rename = $wire, skip_serializing_if = "Option::is_none")]
                    pub $field: Option<$maybe>,
                )?
            )*
        }

        impl $name {
            /// The name of each field on the wire.
            pub const FIELDS: &'static [&'static str] = &[$($wire),*];
        }
    };
}

/// A set of values that travel as numbers. A number the list does not have is
/// kept in `Other`, so it costs one field rather than the message.
macro_rules! numbers {
    ($($(#[$doc:meta])* $name:ident {
        $($(#[$note:meta])* $value:ident = $number:literal),* $(,)?
    })*) => {$(
        $(#[$doc])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
        #[serde(from = "i32", into = "i32")]
        pub enum $name {
            $($(#[$note])* $value,)*
            /// A number that is not in this list.
            Other(i32),
        }

        impl From<i32> for $name {
            fn from(number: i32) -> Self {
                match number {
                    $($number => Self::$value,)*
                    other => Self::Other(other),
                }
            }
        }

        impl From<$name> for i32 {
            fn from(value: $name) -> Self {
                match value {
                    $($name::$value => $number,)*
                    $name::Other(number) => number,
                }
            }
        }

        /// The server reads and writes a value nobody set as 0.
        impl Default for $name {
            fn default() -> Self {
                Self::from(0)
            }
        }
    )*};
}

/// The messages, and the objects inside them. A message is written
/// `Name: Side { fields }`, where the side is the one that sends it.
macro_rules! protocol {
    (
        messages { $($(#[$doc:meta])* $message:ident: $side:ident $fields:tt)* }
        objects { $($(#[$note:meta])* $object:ident $inner:tt)* }
    ) => {
        $(
            object! { $(#[$doc])* $message $fields }

            impl crate::Command for $message {
                const NAME: &'static str = stringify!($message);
                const DIRECTION: crate::Direction = crate::Direction::$side;
            }
        )*
        $(object! { $(#[$note])* $object $inner })*

        /// One message off the wire.
        #[derive(Clone, Debug, PartialEq)]
        pub enum ZerokMessage {
            $($(#[$doc])* $message($message),)*
            /// A message coilbox does not use.
            Unknown { name: String, body: String },
            /// A message coilbox uses, with a body that does not fit it.
            Invalid { name: String, body: String, error: String },
        }

        impl ZerokMessage {
            /// Read one message by name. This never fails: what cannot be read
            /// comes back as [`ZerokMessage::Unknown`] or
            /// [`ZerokMessage::Invalid`], and the caller can still show it.
            pub fn decode(name: &str, body: &str) -> ZerokMessage {
                let read = match name {
                    $(stringify!($message) => {
                        serde_json::from_str(body).map(ZerokMessage::$message)
                    })*
                    _ => {
                        return ZerokMessage::Unknown {
                            name: name.to_string(),
                            body: body.to_string(),
                        }
                    }
                };
                read.unwrap_or_else(|error| ZerokMessage::Invalid {
                    name: name.to_string(),
                    body: body.to_string(),
                    error: error.to_string(),
                })
            }

            /// The name the message came in under.
            pub fn name(&self) -> &str {
                match self {
                    $(ZerokMessage::$message(_) => stringify!($message),)*
                    ZerokMessage::Unknown { name, .. } | ZerokMessage::Invalid { name, .. } => name,
                }
            }
        }

        /// Every message in the list, with the side that sends it.
        pub const COMMANDS: &[(&str, crate::Direction)] =
            &[$((stringify!($message), crate::Direction::$side)),*];

        /// The wire name of every field in the list, for the check that none of
        /// them can put a secret in the lobby console.
        pub fn field_names() -> Vec<&'static str> {
            [$($message::FIELDS,)* $($object::FIELDS),*].concat()
        }

        /// Each type's name, and a function that reads JSON as that type and
        /// writes it out again.
        #[cfg(test)]
        pub(crate) const REWRITE: &[(&str, crate::tests::Rewrite)] = &[
            $((stringify!($message), crate::tests::rewrite::<$message>),)*
            $((stringify!($object), crate::tests::rewrite::<$object>),)*
        ];
    };
}
