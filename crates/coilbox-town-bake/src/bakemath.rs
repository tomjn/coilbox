//! The helpers `bake-math.ts` and three.js's `Vector3` give the TypeScript
//! bake, with the same operations in the same order so every double comes out
//! as it does there. JavaScript's `Math.min`, `Math.max` and `Math.round`
//! differ from Rust's on NaN, signed zero and halves, so they are spelled out.

use crate::v8math;

/// `Math.round`: the nearest integer, halves towards +infinity, as V8 does it.
pub fn round(x: f64) -> f64 {
    let up = x.ceil();
    if up - 0.5 <= x {
        up
    } else {
        up - 1.0
    }
}

/// `Math.min` of two numbers.
pub fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() {
            a
        } else {
            b
        }
    } else if a < b {
        a
    } else {
        b
    }
}

/// `Math.max` of two numbers.
pub fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() {
            b
        } else {
            a
        }
    } else if a > b {
        a
    } else {
        b
    }
}

pub fn fract(x: f64) -> f64 {
    x - x.floor()
}

pub fn hash2(x: f64, y: f64) -> f64 {
    fract(v8math::sin(x * 127.1 + y * 311.7) * 43758.5453)
}

pub fn hash3(x: f64, y: f64, z: f64) -> f64 {
    fract(v8math::sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453)
}

pub fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

pub fn clamp01(x: f64) -> f64 {
    jmin(1.0, jmax(0.0, x))
}

pub fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = clamp01((x - a) / (b - a));
    t * t * (3.0 - 2.0 * t)
}

pub fn noise3(x: f64, y: f64, z: f64) -> f64 {
    let (ix, iy, iz) = (x.floor(), y.floor(), z.floor());
    let s = |f: f64| f * f * (3.0 - 2.0 * f);
    let (fx, fy, fz) = (s(x - ix), s(y - iy), s(z - iz));
    let h = |a: f64, b: f64, c: f64| hash3(ix + a, iy + b, iz + c);
    mix(
        mix(
            mix(h(0.0, 0.0, 0.0), h(1.0, 0.0, 0.0), fx),
            mix(h(0.0, 1.0, 0.0), h(1.0, 1.0, 0.0), fx),
            fy,
        ),
        mix(
            mix(h(0.0, 0.0, 1.0), h(1.0, 0.0, 1.0), fx),
            mix(h(0.0, 1.0, 1.0), h(1.0, 1.0, 1.0), fx),
            fy,
        ),
        fz,
    )
}

/// `Math.sign`, which is NaN for NaN and keeps the sign of zero.
pub fn sign(x: f64) -> f64 {
    if x.is_nan() || x == 0.0 {
        x
    } else if x > 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// three.js's `Vector3`, as the operations the bake uses.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl V3 {
    pub const fn new(x: f64, y: f64, z: f64) -> V3 {
        V3 { x, y, z }
    }

    /// `fromBufferAttribute(attr, i)` on a three float attribute.
    pub fn at(a: &[f32], i: usize) -> V3 {
        V3::new(a[i * 3] as f64, a[i * 3 + 1] as f64, a[i * 3 + 2] as f64)
    }

    pub fn sub(self, o: V3) -> V3 {
        V3::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }

    pub fn add_scaled(self, v: V3, s: f64) -> V3 {
        V3::new(self.x + v.x * s, self.y + v.y * s, self.z + v.z * s)
    }

    pub fn scale(self, s: f64) -> V3 {
        V3::new(self.x * s, self.y * s, self.z * s)
    }

    pub fn dot(self, v: V3) -> f64 {
        self.x * v.x + self.y * v.y + self.z * v.z
    }

    /// `a.crossVectors(a, b)`.
    pub fn cross(self, b: V3) -> V3 {
        V3::new(
            self.y * b.z - self.z * b.y,
            self.z * b.x - self.x * b.z,
            self.x * b.y - self.y * b.x,
        )
    }

    pub fn length(self) -> f64 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }

    pub fn neg(self) -> V3 {
        V3::new(-self.x, -self.y, -self.z)
    }

    /// `normalize()`: divides by the length, or by 1 for a zero or NaN
    /// length, as a multiplication by the reciprocal.
    pub fn normalize(self) -> V3 {
        let l = self.length();
        let d = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        self.scale(1.0 / d)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_takes_halves_up_and_keeps_the_value_just_below_one() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(0.499_999_999_999_999_94), 0.0);
        assert!(round(-0.2).is_sign_negative());
    }

    #[test]
    fn min_and_max_follow_javascript() {
        assert!(jmin(f64::NAN, 1.0).is_nan());
        assert!(jmax(1.0, f64::NAN).is_nan());
        assert!(jmin(0.0, -0.0).is_sign_negative());
        assert!(jmax(-0.0, 0.0).is_sign_positive());
        assert_eq!(clamp01(1.5), 1.0);
        assert!(clamp01(-0.0).is_sign_positive());
    }

    #[test]
    fn normalize_multiplies_by_the_reciprocal() {
        let v = V3::new(3.0, 0.0, 4.0).normalize();
        assert_eq!(v, V3::new(3.0 * (1.0 / 5.0), 0.0, 4.0 * (1.0 / 5.0)));
        assert_eq!(V3::default().normalize(), V3::default());
    }
}
