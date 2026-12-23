#version 130
// Black past the edge of a map made from a Total Annihilation one.
//
// The engine looks in the map for its shaders before it looks in its own files,
// so this takes the place of shaders/GLSL/SMFBorderVertProg.glsl on this map. The
// engine's draws a wall down from each edge. This swings the foot of that wall
// outwards to the horizon, so it lies flat around the map.
//
// Written for coilbox (MIT). The names are those SMFGroundDrawer.cpp sets.

in vec3 vertexPos;

uniform sampler2D heightMapTex;
uniform ivec2 texSquare;
uniform vec4 mapSize;

out vec4 place;
out vec3 eye;

// The engine draws the wall in pieces this long.
const float PIECE = 1024.0;

// Which way a point on the edge goes out. The engine leaves out the pieces the
// camera cannot see, so each fans out to cover what its neighbours would have.
vec2 outwards(vec2 at)
{
	vec2 edge = step(mapSize.xy, at) - step(at, vec2(0.0));
	// The two walls at a corner go out along one line.
	if (edge.x != 0.0 && edge.y != 0.0)
		return normalize(edge);

	vec2 start = vec2(texSquare) * PIECE;
	vec2 first = mix(vec2(-80.0), vec2(-45.0), lessThanEqual(start, vec2(0.0)));
	vec2 last = mix(vec2(80.0), vec2(45.0), greaterThanEqual(start + PIECE, mapSize.xy));
	vec2 turn = radians(mix(first, last, (at - start) / PIECE));
	return (edge.x != 0.0)
		? vec2(edge.x * cos(turn.y), sin(turn.y))
		: vec2(sin(turn.x), edge.y * cos(turn.x));
}

// Whether the camera is out past the edge that a point is on.
bool past(vec2 at)
{
	vec2 edge = step(mapSize.xy, at) - step(at, vec2(0.0));
	vec2 middle = mapSize.xy * 0.5;
	return any(greaterThan(edge * (eye.xz - middle), middle));
}

void main()
{
	vec2 at = vertexPos.xz + vec2(texSquare) * PIECE;
	eye = gl_ModelViewMatrixInverse[3].xyz;
	if (vertexPos.y == 0.0) {
		float height = texelFetch(heightMapTex, ivec2(at / 8.0 + 0.5), 0).x;
		// From out there the bare floor under the end of a sea would show.
		if (past(at))
			height = max(height, 0.0);
		place = vec4(at.x, height, at.y, 1.0);
		gl_Position = gl_ModelViewProjectionMatrix * place;
	} else {
		// A direction, not a point, so it reaches the horizon. The engine stops
		// drawing at some distance, so this is put at just that depth.
		vec2 away = outwards(at);
		place = vec4(away.x, 0.0, away.y, 0.0);
		gl_Position = (gl_ModelViewProjectionMatrix * place).xyww;
	}
}
