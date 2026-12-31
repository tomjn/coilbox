//! The colours and metals of the styles, from `ground` and `scene` in `scripts/indoor-kit/styles.mjs`.
//!
//! All but the military style have other numbers here, which were chosen in a game. The engine adds
//! the sun's reflection to the colour in full for bare metal, and a pale floor was white towards the
//! sun. The light floors and `STYLE_SKIES` in `src/mapconv/lookSkies.ts` go together: a floor that is
//! brighter hides the light of its lamps.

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

/// The colour of what is locked, in every style.
const ALARM: u32 = 0xff3a24;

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
    /// The metal that patterns are laid in.
    pub inlay: Metal,
    /// White and yellow paint, and how worn it is, from 0 to 1. They are `white`, `hazard` and `wear`
    /// in `src/lego/indoor/styles.json`.
    pub paint: [Colour; 2],
    pub worn: f64,
    /// The bottom of a drop, and what the haze in it adds where it is thickest.
    pub deep: Colour,
    pub haze: Colour,
    /// The sky of the style in `STYLE_SKIES`, which is what one sees beyond the map. The engine draws the
    /// glow and the sky as they are written.
    pub beyond: Colour,
    /// The colours of light on a floor: ordinary, energy, alarm, and that of the posts of a deck.
    pub lights: [Colour; 4],
    /// How much light the strongest lamp of each of those gives, where 1 is that of the sun.
    pub powers: [f64; 4],
    /// How soon light gets less with the distance from its lamp.
    pub fade: f64,
    /// Whether water stands on the floors.
    pub wet: bool,
}

/// The colours that a style has on the minimap alone. `wall` and `door` are `trim` and `hazard` in
/// `src/lego/indoor/styles.json`, but the doors of the dim style are as much brighter as its paint is.
pub(super) struct Marks {
    pub wall: Colour,
    pub door: Colour,
    pub metal: Colour,
    pub vent: Colour,
    /// How many times as bright as in the game floors are, and solid. It is less for what is bright
    /// already.
    pub floor: f64,
    pub solid: f64,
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

    pub(super) fn marks(self) -> Marks {
        let (wall, door, floor, solid) = match self {
            Self::Flagship => (0xd2994c, 0xeadfc4, 1.4, 0.6),
            Self::Military => (0x82888d, 0xe2a616, 1.0, 0.6),
            Self::Research => (0xe4ebf0, 0xff8a3a, 1.2, 0.6),
            Self::Dim => (0x7b8285, 0xe8b320, 2.2, 1.2),
        };
        Marks {
            wall: colour(wall),
            door: colour(door),
            metal: colour(0xb58cff),
            vent: colour(0xff9a3c),
            floor,
            solid,
        }
    }

    pub(super) fn palette(self) -> Palette {
        let (metals, (deep, haze), lights, powers) = match self {
            Self::Flagship => (
                [
                    (0x8a7045, 0.4, 0.4),
                    (0x54402b, 0.6, 0.4),
                    (0x6b5231, 0.5, 0.45),
                    (0xc89a48, 0.5, 0.35),
                    (0x534330, 0.5, 0.44),
                ],
                (0x000000, 0x1a140c),
                [0xffe6b0, 0x58f2e2, ALARM, 0xffe6b0],
                [1.0; 4],
            ),
            Self::Military => (
                [
                    (0xa3a299, 0.15, 0.46),
                    (0x596067, 0.65, 0.42),
                    (0x585d62, 0.8, 0.5),
                    (0x7b8186, 0.9, 0.4),
                    (0x454b51, 0.7, 0.5),
                ],
                (0x56646c, 0x212a2e),
                [0xffb45e, 0x86d6ff, ALARM, 0xffb45e],
                [2.6; 4],
            ),
            Self::Research => (
                [
                    (0x99a2a8, 0.3, 0.3),
                    (0x2c394b, 0.7, 0.26),
                    (0x7f8f9f, 0.5, 0.35),
                    (0xe6ebef, 0.4, 0.3),
                    (0x3f4a56, 0.7, 0.45),
                ],
                (0x2b6272, 0x1a3036),
                [0xdff8ff, 0x47f3ff, ALARM, 0xdff8ff],
                [1.0; 4],
            ),
            Self::Dim => (
                [
                    (0x1f2326, 0.9, 0.2),
                    (0x15191d, 1.0, 0.12),
                    (0x272b2f, 0.8, 0.4),
                    (0x45494c, 0.9, 0.4),
                    (0x202428, 0.7, 0.5),
                ],
                (0x2a2024, 0x1a1a22),
                // The ordinary lamps are weak, or the floor is brown.
                [0x6b4a3c, 0x35c8b4, ALARM, 0x9db6e0],
                [4.6, 6.4, 28.0, 4.7],
            ),
        };
        let beyond = match self {
            Self::Flagship => 0x030305,
            Self::Military => 0x273136,
            Self::Research => 0x1f3c44,
            Self::Dim => 0x1e1e27,
        };
        // In the mockup the inlays are red in the military and the dim style, bright blue in the
        // flagship and cyan in research. Those hide red and blue units, or draw the eye off them.
        let (inlay, paint, worn) = match self {
            Self::Flagship => ((0x33415a, 0.6, 0.15), [0xefe6d0, 0xeadfc4], 0.0),
            Self::Military => ((0x585d62, 0.8, 0.3), [0xd9d6c8, 0xe2a616], 0.9),
            Self::Research => ((0x3b7a85, 0.5, 0.2), [0xdfe5e9, 0xff8a3a], 0.0),
            Self::Dim => ((0x272b2f, 0.8, 0.3), [0x8f8c82, 0xa07c16], 0.55),
        };
        let [light, dark, second, trim, hull] =
            metals.map(|(hex, metal, rough)| Metal(colour(hex), metal, rough));
        Palette {
            light,
            dark,
            second,
            trim,
            hull,
            inlay: Metal(colour(inlay.0), inlay.1, inlay.2),
            paint: paint.map(colour),
            worn,
            deep: colour(deep),
            haze: colour(haze),
            beyond: colour(beyond),
            lights: lights.map(colour),
            powers,
            fade: if self == Self::Dim { 1.0 } else { 1.35 },
            wet: self == Self::Dim,
        }
    }
}
