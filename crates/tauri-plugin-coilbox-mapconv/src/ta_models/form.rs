//! What kind of shape each of Total Annihilation's scenery pictures is laid on
//! (#6496). It goes by the definition's `category`, which is what TA's own
//! files sort their scenery by, and never by a feature's name. Only the metal
//! world's radar dishes are known by their pictures.

use coilbox_ta::Frame;

use super::shape::tree;
use super::shape::Dish;
use crate::ta_catalogue::upright;
use crate::ta_place::FeatureDef;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Form {
    /// Two crossed cards that stand on the anchor.
    Tree,
    /// The same for a gas plant, which TA drew from its camera and not face on.
    Balloon,
    /// Crossed cards for each separate strand of kelp.
    Strands,
    /// Low plants and dirt, which lie on the ground and follow it.
    Hug,
    /// A rounded rock for each separate part.
    Boulders,
    /// A clump of round branches, as tall as its painted shadow says. TA's files
    /// give corals no height, or all the same one. Their `aquacorals` are not these,
    /// but flat patches on the sea floor.
    Coral,
    /// Something round that narrows to its top, on a foot around the anchor.
    Tower,
    /// The same for a rock that stands up, which can lean or have several points.
    Stalagmite,
    /// A tower with corners, such as a building.
    Block,
    /// A car or a truck, as tall as its painted shadow says, up to what its
    /// picture has room for.
    Vehicle,
    /// A barrier along a street. The same picture can be of something long or of
    /// something tall, so it is no taller than it is wide.
    Barrier,
    /// Low things with upright sides, such as a ruin.
    Walls,
    /// Pipes on the ground.
    Tubes,
    /// A raised track.
    Rails,
    /// Boulders as tall as TA: Kingdoms says, which is true for small ones too.
    Rocks,
    /// Crossed cards, as tall as TA: Kingdoms says: a poplar or a bare pole.
    Slim,
    /// Crossed cards that stand at the anchor, with what the picture shows in
    /// front of that flat on the ground, such as roots.
    Rooted,
    /// A round head of leaves on a trunk.
    Leafy,
    /// Branches or palm leaves that go out from the top of a trunk.
    Crown,
    /// Something round that TA: Kingdoms drew from above, such as a fir.
    Cone,
    /// Solid things that stand up, such as a ring of stones.
    Stones,
    /// A radar dish on a stand.
    Dish(Dish),
}

impl Form {
    /// Whether large parts of its faces are clear. The faces of the others follow
    /// the picture's outline, and only slivers at their edges are.
    ///
    /// Beyond All Reason draws the cards as it draws its own trees, which sway and
    /// each have their own size and tint. A row of barriers or rails would come
    /// apart, and low plants would turn pink or yellow.
    pub fn is_cards(self) -> bool {
        match self {
            Self::Tree
            | Self::Balloon
            | Self::Strands
            | Self::Slim
            | Self::Rooted
            | Self::Leafy
            | Self::Crown => true,
            Self::Boulders
            | Self::Coral
            | Self::Tower
            | Self::Stalagmite
            | Self::Block
            | Self::Hug
            | Self::Vehicle
            | Self::Barrier
            | Self::Walls
            | Self::Tubes
            | Self::Rails
            | Self::Rocks
            | Self::Cone
            | Self::Stones
            | Self::Dish(_) => false,
        }
    }
}

/// Things TA paints on the ground and nothing can touch. TA: Kingdoms files the
/// twigs that a tree leaves with its trees.
fn is_paint(def: &FeatureDef) -> bool {
    let twigs = def.height == 0 && def.indestructible;
    !def.blocking
        && match def.category.to_ascii_lowercase().as_str() {
            "scars" | "smudges" | "holes" => true,
            "trees" => twigs,
            _ => false,
        }
}

/// Whether the ground's own texture can hold the picture where a map has it.
pub fn is_mark(def: &FeatureDef) -> bool {
    is_paint(def) || is_decal(def)
}

/// Whether the picture is half see-through, which no model can be.
pub fn is_decal(def: &FeatureDef) -> bool {
    def.animtrans && !def.blocking && def.height <= 1
}

/// The shape for `picture`, the first of the feature's.
pub fn form(def: &FeatureDef, picture: &Frame) -> Form {
    if let Some(dish) = Dish::of(def, picture) {
        return Form::Dish(dish);
    }
    let upright = upright(picture);
    let solid = if def.height <= 10 {
        Form::Walls
    } else {
        Form::Tower
    };
    match def.category.to_ascii_lowercase().as_str() {
        "trees" => Form::Tree,
        "shrubs" if upright => Form::Tree,
        "gasplants" => Form::Balloon,
        "kelp" => Form::Strands,
        "shrubs" | "plants" | "anemones" | "aquacorals" | "foliage" | "craters" | "scars"
        | "smudges" | "holes" => Form::Hug,
        "tracks" => Form::Rails,
        "pipes" => Form::Tubes,
        "barriers" => Form::Barrier,
        "ruin" => Form::Walls,
        // One with its anchor low in the picture stands up from there.
        "rocks" if def.height > 10 && picture.anchor.1 * 5 >= picture.height as i32 * 3 => {
            Form::Stalagmite
        }
        "rocks" => Form::Boulders,
        "corals" => Form::Coral,
        "cars" | "trucks" => Form::Vehicle,
        "buildings" | "building" if def.height > 10 => Form::Block,
        "buildings" | "building" | "spires" | "machines" | "monuments" | "nodes" => solid,
        _ if !def.blocking && def.height <= 1 => Form::Hug,
        _ if upright => Form::Tree,
        _ if def.height <= 10 => Form::Boulders,
        _ => Form::Tower,
    }
}

/// The shape for a TA: Kingdoms feature, whose heights are true. Its `trees` are
/// also the heaps of twigs that they leave.
pub fn kingdoms_form(def: &FeatureDef, picture: &Frame) -> Form {
    if !def.blocking && def.height <= 1 {
        return Form::Hug;
    }
    match def.category.to_ascii_lowercase().as_str() {
        "trees" => tree(picture),
        "rocks" => Form::Rocks,
        _ => Form::Stones,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::ta_place::define;

    #[test]
    fn a_coral_patch_lies_on_the_sea_floor_and_a_coral_stands_up() {
        let picture = Frame {
            width: 40,
            height: 50,
            anchor: (20, 40),
            pixels: vec![Some(1); 40 * 50],
        };
        let of = |category: &str, height: u32| {
            let tdf = format!("[one]{{category={category};height={height};blocking=1;}}");
            let mut defs = HashMap::new();
            define(&mut defs, "features/water/one.tdf", tdf.as_bytes());
            form(&defs["one"], &picture)
        };
        assert_eq!(of("aquacorals", 1), Form::Hug);
        assert_eq!(of("corals", 0), Form::Coral);
        assert_eq!(of("corals", 120), Form::Coral);
        // Beyond All Reason's tree shader would tint a low plant.
        assert!(!Form::Hug.is_cards() && Form::Tree.is_cards());
    }
}
