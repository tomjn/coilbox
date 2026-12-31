//! The colours and metals of the styles, from `ground` and `scene` in `scripts/indoor-kit/styles.mjs`.
//!
//! The flagship and the dim style have other numbers here. The engine adds the sun's reflection to
//! the colour in full for bare metal, and a pale floor of it was white towards the sun.

use serde::{Deserialize, Serialize};

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Flagship,
    #[default]
    Military,
    Research,
    Dim,
}

type Colour = [f64; 3];

/// A colour from 0 to 255, how much of it is bare metal, and how rough it is, both from 0 to 1.
#[derive(Clone, Copy)]
pub(super) struct Metal(pub Colour, pub f64, pub f64);

/// The ground of a style.
pub(super) struct Palette {
    pub light: Metal,
    pub dark: Metal,
    /// The second metal of a floor, and the rim of solid.
    pub second: Metal,
    pub trim: Metal,
    pub hull: Metal,
    /// The bottom of a drop.
    pub deep: Colour,
    /// The colours of light on a floor.
    pub lights: [Colour; 2],
}

fn colour(hex: u32) -> Colour {
    let [_, red, green, blue] = hex.to_be_bytes();
    [red, green, blue].map(f64::from)
}

impl Style {
    /// The colour of energy, each part from 0 to 1.
    pub(crate) fn energy(self) -> Colour {
        self.palette().lights[1].map(|part| part / 255.0)
    }

    pub(super) fn palette(self) -> Palette {
        let (metals, deep, lights) = match self {
            Self::Flagship => (
                [
                    (0xb8955c, 0.4, 0.4),
                    (0x54402b, 0.6, 0.4),
                    (0x8f7143, 0.5, 0.45),
                    (0xc89a48, 0.5, 0.35),
                    (0x534330, 0.5, 0.44),
                ],
                0x000000,
                [0xffe6b0, 0x58f2e2],
            ),
            Self::Military => (
                [
                    (0xa3a299, 0.15, 0.46),
                    (0x596067, 0.65, 0.42),
                    (0x585d62, 0.8, 0.5),
                    (0x7b8186, 0.9, 0.4),
                    (0x454b51, 0.7, 0.5),
                ],
                0x56646c,
                [0xffb45e, 0x86d6ff],
            ),
            Self::Research => (
                [
                    (0xb4bec6, 0.3, 0.3),
                    (0x2c394b, 0.7, 0.26),
                    (0x7f8f9f, 0.5, 0.35),
                    (0xe6ebef, 0.4, 0.3),
                    (0x3f4a56, 0.7, 0.45),
                ],
                0x2b6272,
                [0xdff8ff, 0x47f3ff],
            ),
            Self::Dim => (
                [
                    (0x2d3236, 0.9, 0.2),
                    (0x15191d, 1.0, 0.12),
                    (0x272b2f, 0.8, 0.4),
                    (0x45494c, 0.9, 0.4),
                    (0x202428, 0.7, 0.5),
                ],
                0x2a2024,
                [0xff3a24, 0x35c8b4],
            ),
        };
        let [light, dark, second, trim, hull] =
            metals.map(|(hex, metal, rough)| Metal(colour(hex), metal, rough));
        Palette {
            light,
            dark,
            second,
            trim,
            hull,
            deep: colour(deep),
            lights: lights.map(colour),
        }
    }
}
