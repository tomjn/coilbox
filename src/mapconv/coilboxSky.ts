// The `skyBox` names coilbox writes itself: the sky it makes now, and the flat
// picture it made before #6510. Keep in step with `write_skybox` in
// `mapinfo_write.rs`, which replaces these and refuses any other.
const COILBOX_SKIES = ["generated_sky.dds", "skybox.jpg"];

/** Whether `skyBox` names a sky picture of the map's own. */
export function hasOwnSky(skyBox: string | null | undefined): boolean {
  if (!skyBox?.trim()) return false;
  return !COILBOX_SKIES.includes(skyBox.toLowerCase());
}
