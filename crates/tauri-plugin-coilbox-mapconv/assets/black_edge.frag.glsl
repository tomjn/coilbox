#version 130
// Black past the edge of a map made from a Total Annihilation one. See
// SMFBorderVertProg.glsl beside this.
//
// Where a sea reaches the edge, a low camera looks through its surface and out
// under the edge. The water would tint black there, so that part has the art of
// the sea floor.
//
// Written for coilbox (MIT). The names are those SMFGroundDrawer.cpp sets.

uniform sampler2D diffuseTex;
uniform sampler2D heightMapTex;
uniform ivec2 texSquare;
uniform vec4 mapSize;

in vec4 place;
in vec3 eye;

out vec4 fragColor;

// The light deep under this map's water, which the import painted the floor for.
const vec3 SEA_LIGHT = vec3(1.0);
// The average of that floor as it is lit, from 0 to 1.
const vec3 SEA_FLOOR = vec3(0.0);
// Elmos of depth over which the engine goes from the light on land to that.
const float LIGHT_DEPTH = 10.0;

void main()
{
	fragColor = vec4(0.0, 0.0, 0.0, 1.0);
	gl_FragDepth = gl_FragCoord.z;

	vec3 at = place.xyz / place.w;
	if (at.y >= 0.0 || eye.y <= 0.0)
		return;
	// Where the line of sight goes into the water.
	vec2 surface = mix(eye.xz, at.xz, eye.y / (eye.y - at.y));
	if (any(lessThan(surface, vec2(0.0))) || any(greaterThan(surface, mapSize.xy)))
		return;
	// Only the art of this piece can be read. Pieces overlap, so one with the wrong
	// art goes behind the rest, and has a plain colour in case it is the only one.
	vec2 art = surface / 1024.0 - vec2(texSquare);
	if (art != clamp(art, 0.0, 1.0)) {
		gl_FragDepth = 0.999999;
		fragColor.rgb = SEA_FLOOR;
		return;
	}
	float depth = -texelFetch(heightMapTex, ivec2(surface / 8.0 + 0.5), 0).x;
	vec3 light = mix(vec3(1.0), SEA_LIGHT, clamp(depth / LIGHT_DEPTH, 0.0, 1.0));
	fragColor.rgb = textureLod(diffuseTex, art, 0.0).rgb * light;
}
