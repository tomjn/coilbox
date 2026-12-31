// The styles of the indoor maps. styles.json has the materials of the texture sheet, which src/lego/indoor/ draws.
// What is here is for the pictures only: the ground, and the light.
import sheet from "../../src/lego/indoor/styles.json" with { type: "json" };

const h = (s) => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
export const STYLES = {
  flagship: {
    label: "Flagship",
    ground: {
      floorL: ["#c7ab70", 1.0, 0.36],
      floorD: ["#54432f", 1.0, 0.4],
      hull: ["#4b453e", 0.85, 0.44],
      trim: ["#cfa650", 1, 0.3],
      alt: ["#8f7446", 1, 0.45],
      inlay: ["#1d4c9f", 0.6, 0.15],
      deep: "#000000",
    },
    scene: {
      void: "space",
      sun: ["#fff0dc", 3.2],
      sunDir: [-0.55, 1, 0.35],
      hemi: ["#b9c6e6", "#3a2a1c", 0.55],
      env: "warm",
      exposure: 1.0,
      fog: null,
      pool: "#ffe6b0",
      lamps: {
        ordinary: "#ffe6b0",
        edge: "#ffe6b0",
        energy: "#58f2e2",
        alarm: "#ff3a24",
      },
      lampK: 1,
      lampFade: 1.35,
    },
  },
  military: {
    label: "Military base",
    ground: {
      floorL: ["#a3a299", 0.15, 0.46],
      floorD: ["#596067", 0.65, 0.42],
      hull: ["#454b51", 0.7, 0.5],
      trim: ["#7b8186", 0.9, 0.4],
      alt: ["#585d62", 0.8, 0.5],
      inlay: ["#8e3b2a", 0.1, 0.5],
      deep: "#56646c",
      rock: "#8a7a64",
    },
    scene: {
      void: "decks",
      haze: "#2c373d",
      sun: ["#ffe2bd", 3.4],
      sunDir: [-0.7, 0.85, 0.45],
      hemi: ["#aebfd2", "#2b2520", 0.5],
      env: "dusk",
      exposure: 1.0,
      poolK: 1.5,
      fog: ["#2a221a", 0.0011],
      pool: "#ffb45e",
      lamps: {
        ordinary: "#ffb45e",
        edge: "#ffb45e",
        energy: "#86d6ff",
        alarm: "#ff3a24",
      },
      lampK: 2.2,
      lampFade: 1.35,
    },
  },
  research: {
    label: "Research outpost",
    ground: {
      floorL: ["#b4bec6", 0.3, 0.3],
      floorD: ["#2c394b", 0.7, 0.26],
      hull: ["#3f4a56", 0.7, 0.45],
      trim: ["#e6ebef", 0.4, 0.3],
      alt: ["#7f8f9f", 0.5, 0.35],
      inlay: ["#19bcd2", 0.5, 0.2],
      deep: "#2b6272",
    },
    scene: {
      void: "haze",
      haze: "#2d525d",
      sun: ["#eaf6ff", 2.0],
      sunDir: [-0.6, 0.9, 0.45],
      hemi: ["#cfe6f5", "#1c2a36", 0.5],
      env: "cool",
      exposure: 0.8,
      poolK: 0.3,
      fog: ["#0f3340", 0.0012],
      pool: "#dff8ff",
      lamps: {
        ordinary: "#dff8ff",
        edge: "#dff8ff",
        energy: "#47f3ff",
        alarm: "#ff3a24",
      },
      lampK: 0.8,
      lampFade: 1.35,
    },
  },
  dim: {
    label: "Dim (lockdown)",
    ground: {
      floorL: ["#34393d", 0.5, 0.22],
      floorD: ["#15191d", 0.6, 0.12],
      hull: ["#202428", 0.7, 0.5],
      trim: ["#45494c", 0.9, 0.4],
      alt: ["#272b2f", 0.8, 0.4],
      inlay: ["#5c201b", 0.1, 0.4],
      deep: "#2a2024",
      rock: "#3a3430",
      wet: true,
    },
    scene: {
      void: "haze",
      haze: "#23222b",
      sun: ["#a9c0e6", 2.0],
      sunDir: [0.6, 0.8, 0.5],
      hemi: ["#6f80a0", "#1a1210", 0.7],
      env: "night",
      exposure: 1.9,
      poolK: 0.36,
      fog: ["#120606", 0.0013],
      pool: "#ff3a24",
      lamps: {
        ordinary: "#6b4a3c",
        edge: "#9db6e0",
        energy: "#35c8b4",
        alarm: "#ff3a24",
      },
      lampK: 4,
      lampFade: 1,
    },
  },
};
// What the ground has in common with the sheet: how worn paint is, and the colours of painted markings.
for (const [name, style] of Object.entries(STYLES)) {
  const { wear, materials } = sheet[name];
  style.wear = wear;
  style.paint = {
    yellow: h(materials.hazard.colour),
    white: h(materials.white.colour),
  };
}
