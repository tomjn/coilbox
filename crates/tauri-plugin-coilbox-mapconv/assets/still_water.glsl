#version 130
// Still water for a map made from a Total Annihilation one.
//
// The engine looks in the map for its shaders before it looks in its own files,
// so this takes the place of shaders/GLSL/BumpWaterVS.glsl on this map. The
// engine's moves the surface up and down by 3 elmos, which makes shallow water
// change colour all the time. TA's water does not move, so this is level.
//
// Written for coilbox (MIT). The names are those BumpWater.cpp sets and
// BumpWaterFS.glsl reads. The coordinates for waves and foam are all 0, because
// the map turns both off.

in vec3 pos;

uniform vec3 eyePos;

out float eyeVertexZ;
out vec3 eyeVec;
out vec3 ligVec;
out vec3 worldPos;
out vec4 texCoords[6];

void main()
{
	vec4 surface = vec4(pos.x, 0.0, pos.z, 1.0);
	vec4 fromEye = gl_ModelViewMatrix * surface;

	for (int i = 0; i < 6; ++i)
		texCoords[i] = vec4(0.0);
	texCoords[0] = TexGenPlane * surface.xzxz;
	texCoords[5].st = ShadingPlane.xy * surface.xz;

	worldPos = surface.xyz;
	eyeVec = eyePos - surface.xyz;
	ligVec = normalize(SunDir * 20000.0 + MapMid - surface.xyz);
	eyeVertexZ = fromEye.z;
	gl_FogFragCoord = fromEye.z;
	gl_Position = gl_ModelViewProjectionMatrix * surface;
}
