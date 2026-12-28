/**
 * An imported unit's texture, flat, with the model's triangles drawn over it
 * and each channel on its own (#7282). It only looks: nothing here edits.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Maximize, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { scales } from "@/content/replayMapView/zoom";
import { useMapZoom } from "@/content/useMapZoom";
import { legoTextureUrl } from "@/lib/assetUrl";
import {
  springTexture,
  springTextureFailed,
  vZeroAtTop,
} from "@/lib/springTexture";
import { textureHasAlpha } from "@/lib/textureAlpha";
import { onTextureArrived } from "@/lib/textureArrival";
import { useCanvas3D } from "@/lib/useCanvas3D";

import type { LegoImported, LegoProject } from "../../model";
import type { RawGeometry } from "../../rawGeometry";
import { importedVZeroAtTop } from "../../rawImport";
import { isShortcut } from "../../shortcuts";
import { isTyping } from "../../useEditShortcuts";
import {
  closestZoom,
  type Outline,
  outlineOf,
  outlinePieces,
  pictureView,
  type Size,
  shownArea,
} from "../../uvOutline";

/** In the order the shader counts them. */
const CHANNELS = ["colour", "team", "glow", "reflectivity"] as const;
type Channel = (typeof CHANNELS)[number];

/** A grey picture never has this colour. */
const PLAIN_LINE = 0xfbbf24;
/** What a selected piece has in the 3D view. */
const SELECTED_LINE = 0x8b5cf6;
const PLAIN_STRENGTH = 0.5;
const BESIDE_SELECTION_STRENGTH = 0.25;

const VERTEX = `
varying vec2 vPlace;
void main() {
  vPlace = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The picture repeats, dimmed, outside itself, as the engine samples it. The
// slopes are of the place before `fract`, or a thin line shows at each repeat.
// The GPU decoded red, green and blue from sRGB, so they are encoded again to
// be the numbers in the file.
const FRAGMENT = `
uniform sampler2D map;
uniform int channel;
varying vec2 vPlace;
void main() {
  vec4 texel = textureGrad(map, fract(vPlace), dFdx(vPlace), dFdy(vPlace));
  vec3 file = sRGBTransferOETF(texel).rgb;
  vec3 shown = channel == 0 ? file
    : channel == 1 ? vec3(texel.a)
    : channel == 2 ? file.rrr
    : file.ggg;
  if (any(lessThan(vPlace, vec2(0.0))) || any(greaterThan(vPlace, vec2(1.0)))) {
    shown *= 0.35;
  }
  gl_FragColor = vec4(shown, 1.0);
}
`;

interface PieceLines {
  thin: THREE.BufferGeometry;
  wide: LineSegmentsGeometry;
}

interface Parts {
  camera: THREE.OrthographicCamera;
  picture: THREE.Group;
  plane: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  lines: THREE.Group;
  /** Built once for each mesh and way up, and shared by the pieces on it. */
  built: Map<Outline, PieceLines>;
  plain: THREE.LineBasicMaterial;
  /** Dark, so the plain lines show on a tan or yellow picture. */
  underPlain: LineMaterial;
  under: LineMaterial;
  over: LineMaterial;
  border: THREE.LineLoop;
  render: () => void;
}

function lineGeometries(outline: Outline): PieceLines {
  const positions = new Float32Array((outline.lines.length / 2) * 3);
  for (let from = 0, to = 0; from < outline.lines.length; from += 2, to += 3) {
    positions[to] = outline.lines[from];
    positions[to + 1] = outline.lines[from + 1];
  }
  const thin = new THREE.BufferGeometry();
  thin.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const wide = new LineSegmentsGeometry();
  wide.setPositions(positions);
  return { thin, wide };
}

function freeLines({ thin, wide }: PieceLines): void {
  thin.dispose();
  wide.dispose();
}

/** A copy of the shared texture for this view's own context. Not `clone`, which
 *  marks the shared picture as changed and has the 3D view upload it again. */
function ownCopy(shared: THREE.Texture): THREE.Texture {
  const own =
    shared instanceof THREE.CompressedTexture
      ? new THREE.CompressedTexture([], 1, 1)
      : new THREE.Texture();
  own.source = shared.source;
  own.mipmaps = shared.mipmaps;
  own.format = shared.format;
  own.type = shared.type;
  own.colorSpace = shared.colorSpace;
  own.flipY = shared.flipY;
  own.generateMipmaps = shared.generateMipmaps;
  own.minFilter = shared.minFilter;
  // Texels show as squares when close.
  own.magFilter = THREE.NearestFilter;
  own.anisotropy = shared.anisotropy;
  own.wrapS = THREE.RepeatWrapping;
  own.wrapT = THREE.RepeatWrapping;
  own.version = shared.version;
  return own;
}

interface Props {
  imported: LegoImported;
  project: LegoProject;
  raw: RawGeometry | null;
  selectedIds: readonly string[];
  onClose: () => void;
}

export function TextureView({
  imported,
  project,
  raw,
  selectedIds,
  onClose,
}: Props) {
  const { t } = useLingui();
  const [channel, setChannel] = useState<Channel>("colour");
  const second = channel === "glow" || channel === "reflectivity";
  const stored = second ? imported.texture2 : imported.texture;
  const missing = second ? imported.missingTexture2 : imported.missingTexture;
  const url = stored ? legoTextureUrl(stored.key) : null;
  const shared = url ? springTexture(url) : null;

  const [, setArrivals] = useState(0);
  useEffect(() => onTextureArrived(() => setArrivals((n) => n + 1)), []);
  const image = shared?.image as Partial<Size> | undefined;
  const failed = shared !== null && springTextureFailed(shared);
  const loaded = !failed && (image?.width ?? 0) > 0;
  // A PNG can be given its pixels again after it first loads.
  const version = loaded ? (shared?.version ?? 0) : null;
  const width = loaded ? image?.width : undefined;
  const height = loaded ? image?.height : undefined;

  const [noAlpha, setNoAlpha] = useState<string | null>(null);
  useEffect(() => {
    if (channel !== "team" || !url) return;
    let live = true;
    void textureHasAlpha(url).then((has) => {
      if (live && has === false) setNoAlpha(url);
    });
    return () => {
      live = false;
    };
  }, [channel, url]);

  const name = stored?.name ?? missing ?? "";
  let message: string | null = null;
  if (!stored && missing) message = t`${name} was not found.`;
  else if (!stored)
    message = second
      ? t`This unit has no second texture.`
      : t`This unit has no texture.`;
  else if (channel === "team" && noAlpha === url)
    message = t`${name} has no alpha channel, so it marks no team colour.`;
  else if (failed) message = t`Coilbox cannot draw a preview of this texture.`;
  else if (!loaded) message = t`Opening the texture.`;

  // The size of the last picture on show, so that a channel with nothing to
  // show does not move the view.
  const [size, setSize] = useState<Size | null>(null);
  if (width && height && (size?.width !== width || size.height !== height)) {
    setSize({ width, height });
  }

  const zeroAtTop = stored
    ? vZeroAtTop(stored.key)
    : importedVZeroAtTop(project);
  const outlines = useRef(new Map<THREE.BufferGeometry, [boolean, Outline]>());
  const pieces = useMemo(() => {
    const before = outlines.current;
    outlines.current = new Map();
    return (raw ? outlinePieces(project, raw) : []).map((piece) => {
      let made = outlines.current.get(piece.geometry);
      if (!made) {
        const was = before.get(piece.geometry);
        made =
          was?.[0] === zeroAtTop
            ? was
            : [zeroAtTop, outlineOf(piece.geometry, zeroAtTop)];
        outlines.current.set(piece.geometry, made);
      }
      return { id: piece.id, hidden: piece.hidden, outline: made[1] };
    });
  }, [project, raw, zeroAtTop]);
  const { width: areaWidth, height: areaHeight } = shownArea(
    pieces.map((piece) => piece.outline.reach),
  );

  const boxRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const area = { width: areaWidth, height: areaHeight };
  const ratio = size
    ? (areaWidth * size.width) / (areaHeight * size.height)
    : areaWidth / areaHeight;
  const zoom = useMapZoom(boxRef, ratio, {
    maxZoom: size ? closestZoom(area, size) : 1,
    wheelAtOnce: true,
  });
  const { zoomTo } = zoom;
  // Opens on the picture itself, so that one stray triangle far outside does
  // not make it tiny.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !size) return;
    placed.current = true;
    zoomTo((aspect) =>
      pictureView({ width: areaWidth, height: areaHeight }, aspect),
    );
  }, [size, zoomTo, areaWidth, areaHeight]);

  const [parts, setParts] = useState<Parts | null>(null);
  useCanvas3D(
    hostRef,
    ({ renderer, render }) => {
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(0, 1, 0, -1, 0, 2);
      camera.position.z = 1;
      // Picture places count y downwards.
      const picture = new THREE.Group();
      picture.scale.y = -1;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          uniforms: { map: { value: null }, channel: { value: 0 } },
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
        }),
      );
      plane.frustumCulled = false;
      const flat = { transparent: true, depthTest: false, depthWrite: false };
      // A wide line is a strip of triangles that faces the screen, and turning
      // the picture over turns the strip away.
      const wide = { ...flat, side: THREE.DoubleSide };
      const border = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
        ),
        new THREE.LineBasicMaterial({ color: 0xffffff, ...flat }),
      );
      const lines = new THREE.Group();
      picture.add(plane, border, lines);
      scene.add(picture);
      const made: Parts = {
        camera,
        picture,
        plane,
        lines,
        built: new Map(),
        plain: new THREE.LineBasicMaterial({ color: PLAIN_LINE, ...flat }),
        underPlain: new LineMaterial({
          color: 0x000000,
          linewidth: 1.5,
          ...wide,
        }),
        under: new LineMaterial({ color: 0x000000, linewidth: 4, ...wide }),
        over: new LineMaterial({
          color: SELECTED_LINE,
          linewidth: 2,
          ...wide,
        }),
        border,
        render,
      };
      setParts(made);
      return {
        render: () => renderer.render(scene, camera),
        resize: (w, h) => {
          made.underPlain.resolution.set(w, h);
          made.under.resolution.set(w, h);
          made.over.resolution.set(w, h);
        },
        dispose: () => {
          for (const one of made.built.values()) freeLines(one);
          made.built.clear();
          for (const thing of [plane, border]) {
            thing.geometry.dispose();
            (thing.material as THREE.Material).dispose();
          }
          made.plain.dispose();
          made.underPlain.dispose();
          made.under.dispose();
          made.over.dispose();
        },
      };
    },
    [],
  );

  // The plane covers the area, by the picture places of its corners.
  useLayoutEffect(() => {
    if (!parts) return;
    const geometry = parts.plane.geometry;
    const position = geometry.getAttribute("position");
    const left = 0.5 - areaWidth / 2;
    const top = 0.5 - areaHeight / 2;
    for (const [at, [x, y]] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].entries()) {
      position.setXYZ(at, left + x * areaWidth, top + y * areaHeight, 0);
    }
    position.needsUpdate = true;
    parts.render();
  }, [parts, areaWidth, areaHeight]);

  useLayoutEffect(() => {
    if (!parts) return;
    const { camera } = parts;
    const { across, down } = scales(zoom.view);
    const left = 0.5 - areaWidth / 2 + zoom.view.x * areaWidth;
    const top = 0.5 - areaHeight / 2 + zoom.view.y * areaHeight;
    camera.left = left;
    camera.right = left + areaWidth / across;
    camera.top = -top;
    camera.bottom = -(top + areaHeight / down);
    camera.updateProjectionMatrix();
    parts.render();
  }, [parts, zoom.view, areaWidth, areaHeight]);

  // Only the texture on show is uploaded.
  const shows = message === null;
  useLayoutEffect(() => {
    if (!parts || !shared || version === null) return;
    const own = ownCopy(shared);
    parts.plane.material.uniforms.map.value = own;
    parts.render();
    return () => {
      parts.plane.material.uniforms.map.value = null;
      own.dispose();
    };
  }, [parts, shared, version]);

  useLayoutEffect(() => {
    if (!parts) return;
    parts.picture.visible = shows;
    parts.plane.material.uniforms.channel.value = CHANNELS.indexOf(channel);
    parts.render();
  }, [parts, shows, channel]);

  useLayoutEffect(() => {
    if (!parts) return;
    const used = new Set(pieces.map((piece) => piece.outline));
    for (const [outline, one] of parts.built) {
      if (used.has(outline)) continue;
      freeLines(one);
      parts.built.delete(outline);
    }
    parts.lines.clear();
    const selected = new Set(selectedIds);
    let marked = false;
    for (const { id, hidden, outline } of pieces) {
      if (hidden || outline.lines.length === 0) continue;
      let one = parts.built.get(outline);
      if (!one) {
        one = lineGeometries(outline);
        parts.built.set(outline, one);
      }
      const drawn = selected.has(id)
        ? [
            new LineSegments2(one.wide, parts.under),
            new LineSegments2(one.wide, parts.over),
          ]
        : [
            new LineSegments2(one.wide, parts.underPlain),
            new THREE.LineSegments(one.thin, parts.plain),
          ];
      marked ||= selected.has(id);
      for (const [layer, line] of drawn.entries()) {
        line.frustumCulled = false;
        // The plain lines over their dark ones, then the selected the same way.
        line.renderOrder = (selected.has(id) ? 3 : 1) + layer;
        parts.lines.add(line);
      }
    }
    const strength = marked ? BESIDE_SELECTION_STRENGTH : PLAIN_STRENGTH;
    parts.plain.opacity = strength;
    parts.underPlain.opacity = strength;
    parts.render();
  }, [parts, pieces, selectedIds]);

  const close = useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target)) return;
      if (isShortcut("texture-stop", event)) onClose();
    },
    [onClose],
  );
  useEffect(() => {
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [close]);

  const labels: Record<Channel, string> = {
    colour: t`Colour`,
    team: t`Team colour`,
    glow: t`Glow`,
    reflectivity: t`Reflectivity`,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 p-2">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={channel}
          onValueChange={(next) => {
            if (next) setChannel(next as Channel);
          }}
          aria-label={t`Channel`}
        >
          {CHANNELS.map((one) => (
            <ToggleGroupItem key={one} value={one}>
              {labels[one]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={zoom.zoomIn}
            aria-label={t`Zoom in`}
          >
            <ZoomIn size={14} />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={zoom.zoomOut}
            aria-label={t`Zoom out`}
          >
            <ZoomOut size={14} />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={zoom.showWhole}
            aria-label={t`Show everything`}
          >
            <Maximize size={14} />
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            <X size={14} /> <Trans>Close</Trans>
          </Button>
        </div>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and this is a picture that takes keys */}
      <div
        ref={boxRef}
        role="group"
        aria-label={t`Texture`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it takes the zoom keys
        tabIndex={0}
        onKeyDown={(event) => {
          if (zoom.onKey(event)) event.preventDefault();
        }}
        className={`relative min-h-0 flex-1 overflow-hidden bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${zoom.groundClass}`}
      >
        <div ref={hostRef} className="absolute inset-0" />
        {message ? (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {message}
          </p>
        ) : null}
      </div>
    </div>
  );
}
