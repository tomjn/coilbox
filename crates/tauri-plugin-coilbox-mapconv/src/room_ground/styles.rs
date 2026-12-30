//! The colours of the styles, from `ground` in `scripts/indoor-kit/styles.mjs`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Flagship,
    Military,
    Research,
    Dim,
}

type Colour = [f64; 3];

/// The colours of the ground in a style, from 0 to 255.
pub(super) struct Palette {
    pub light: Colour,
    pub dark: Colour,
    /// The second metal of a floor, and the rim of solid.
    pub second: Colour,
    pub trim: Colour,
    pub hull: Colour,
    /// The bottom of a drop.
    pub deep: Colour,
}

impl Style {
    pub(super) fn palette(self) -> Palette {
        let [light, dark, second, trim, hull, deep] = match self {
            Self::Flagship => [0xc7ab70, 0x54432f, 0x8f7446, 0xcfa650, 0x4b453e, 0x000000],
            Self::Military => [0xa3a299, 0x596067, 0x585d62, 0x7b8186, 0x454b51, 0x56646c],
            Self::Research => [0xb4bec6, 0x2c394b, 0x7f8f9f, 0xe6ebef, 0x3f4a56, 0x2b6272],
            Self::Dim => [0x34393d, 0x15191d, 0x272b2f, 0x45494c, 0x202428, 0x2a2024],
        }
        .map(|colour: u32| {
            let [_, red, green, blue] = colour.to_be_bytes();
            [red, green, blue].map(f64::from)
        });
        Palette {
            light,
            dark,
            second,
            trim,
            hull,
            deep,
        }
    }
}
