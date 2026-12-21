/*
MIT License

Copyright (c) 2017 Pavel Dobryakov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Wet Paint: WebGL programs, full-screen quad and ping-pong targets adapted
from WebGL Fluid Simulation. Fixed square grid, yield-stress paint solver.
*/

import { paintDomain, paletteDomain } from '../palette.js';
import { displayBands, displayFit } from '../data/pigment-ks.js';

function compileShader (gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(shader));
    return shader;
}

class Program {
    constructor (gl, vertexShader, source) {
        const program = gl.createProgram();
        const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, source);
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.bindAttribLocation(program, 0, 'aPosition');
        gl.linkProgram(program);
        gl.deleteShader(fragmentShader);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS))
            throw new Error(gl.getProgramInfoLog(program));

        this.gl = gl;
        this.program = program;
        this.uniforms = {};
        const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < count; i++) {
            const name = gl.getActiveUniform(program, i).name;
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }
    }

    bind () {
        this.gl.useProgram(this.program);
    }
}

function createQuad (gl) {
    const vertices = gl.createBuffer();
    const indices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);

    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
}

function blit (gl, target) {
    gl.viewport(0, 0, target.width, target.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}

const baseVertexShader = `#version 300 es
    precision highp float;

    in vec2 aPosition;
    out vec2 vUv;
    out vec2 vL;
    out vec2 vR;
    out vec2 vT;
    out vec2 vB;
    uniform vec2 texelSize;

    void main () {
        vUv = aPosition * 0.5 + 0.5;
        vL = vUv - vec2(texelSize.x, 0.0);
        vR = vUv + vec2(texelSize.x, 0.0);
        vT = vUv + vec2(0.0, texelSize.y);
        vB = vUv - vec2(0.0, texelSize.y);
        gl_Position = vec4(aPosition, 0.0, 1.0);
    }
`;

function createField (gl, size, fullPrecision, layered = false) {
    function makeTexture (fullPrecision) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texStorage2D(gl.TEXTURE_2D, 1, fullPrecision ? gl.RGBA32F : gl.RGBA16F, size, size);
        return texture;
    }
    function target () {
        const texture = makeTexture(fullPrecision);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        const textures = [texture];
        if (layered) {
            // Three bulk textures share a flux with the half-float surface film.
            textures.push(makeTexture(fullPrecision), makeTexture(fullPrecision), makeTexture(false));
            const attachments = textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i);
            for (let i = 1; i < textures.length; i++)
                gl.framebufferTexture2D(gl.FRAMEBUFFER, attachments[i], gl.TEXTURE_2D, textures[i], 0);
            gl.drawBuffers(attachments);
        }
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw new Error('Paint requires renderable floating-point textures.');
        return { width: size, height: size, fbo, textures };
    }
    return {
        read: target(), write: target(),
        swap () { [this.read, this.write] = [this.write, this.read]; }
    };
}

// Material is (h*C, h). Store pigment per unit area so one conservative
// flux transports thickness and all ten spectral channels.
// Motion is scratch space for a single blade event. Each event overwrites
// it with displacement, then trial velocity, then yielded velocity and shear.
const common = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    in vec2 vUv, vL, vR, vB, vT;
    layout(location=0) out vec4 color;
    uniform sampler2D material, motion;
    uniform vec2 texelSize;
    uniform float dt;
    ${paintDomain}
    // Velocities and derivatives use one X cell as the unit of length.
    vec2 cellsPerUnit () { return boardSize.x / boardSize; }
`;

// Each cell holds h*(K0,K1,K2,1), h*(K3,K4,S0,S1), h*(S2,S3,S4,0).
// Height cancels in K/S. The fit maps raw reflectance to linear RGB.
// Each column is one wavelength, then bias. See tools/display-fit.mjs.
export { displayBands, displayFit };
const spectra = `
    uniform sampler2D longBands, scatterBands, skin;
    vec3 reflectance (vec3 k, vec3 s) {
        vec3 q = max(k, 0.0) / max(s, 1e-10);
        return 1.0 / (1.0 + q + sqrt(q*q + 2.0*q));
    }
    vec3 albedo (vec4 m, vec4 bands, vec4 scatter) {
        vec3 a = reflectance(m.rgb, vec3(bands.zw, scatter.x));
        vec2 b = reflectance(vec3(bands.xy, 0.0), vec3(scatter.yz, 1.0)).xy;
        return clamp(mat3(${displayFit.slice(0,3).flat()}) * a
                   + mat3(${displayFit.slice(3).flat()}) * vec3(b, 1.0), 0.0, 1.0);
    }
`;
const layered = common + spectra + `
    layout(location=1) out vec4 bands;
    layout(location=2) out vec4 scatter;
    layout(location=3) out vec4 film;
    bool loadCell () {
        if (fieldDistance(vUv) > 0.0) {
            color = bands = scatter = film = vec4(0.0);
            return false;
        }
        color = texture(material, vUv);
        bands = texture(longBands, vUv);
        scatter = texture(scatterBands, vUv);
        film = texture(skin, vUv);
        return true;
    }
`;

const mask = layered + `
    void main () { loadCell(); }
`;

const deposit = layered + `
    uniform vec2 point, axis, interval;
    uniform float curl;
    uniform vec3 shortK, longS;
    uniform vec4 longKShortS;

    void main () {
        if (!loadCell()) return;
        vec2 p = (vUv - point)*boardSize/toolSize();
        float x = dot(p, axis);
        float y = dot(p, vec2(-axis.y, axis.x));
        float t = clamp((x + 0.16) / 0.43, 0.0, 1.0);
        float travel = (x+0.30) / 0.62;
        // Partition the same extrusion by nozzle travel for animated and
        // immediate squeezes. Include both rounded caps exactly once.
        if (travel < interval.x || travel >= interval.y) return;
        float bend = curl * sin(6.283185*t);
        float ribs = sin(39.0*t + 6.0*t*t + 12.0*y + 0.55*sin(15.0*t));
        float taper = 1.0 - 0.68 * smoothstep(0.0, 1.08, t);
        float radius = 0.123*taper + 0.006*ribs + 0.004*sin(29.0*t - 21.0*y);
        vec2 d = vec2(x - clamp(x,-0.16,0.27), y - bend);
        float r = length(d) / radius;
        float shoulder = sqrt(max(0.0, 1.0 - r*r));
        float h = (0.23 + 0.98*shoulder) * (1.0 - smoothstep(0.86,1.03,r));
        h *= taper * (1.0 + 0.082*ribs) * (1.0 - smoothstep(0.26,0.31,x + 0.015*sin(120.0*y)));
        h += 0.26 * (1.0 - smoothstep(0.006,0.022,length(vec2(x-0.236,y-0.082))));
        h += 0.18 * (1.0 - smoothstep(0.003,0.016,length(vec2(x-0.285,y+0.076))));
        if (h <= 0.0) return;
        vec4 a = vec4(shortK, 1.0), c = vec4(longS, 0.0);
        color += h * a;
        bands += h * longKShortS;
        scatter += h * c;
        film = vec4(albedo(a, longKShortS, c), 1.0) * min(h, 0.5);
    }
`;

const blade = common + `
    uniform vec2 point, delta;

    void main () {
        if (fieldDistance(vUv) > 0.0) { color = vec4(0.0); return; }
        vec2 path = delta * boardSize;
        float travel = length(path) / toolSize();
        if (travel == 0.0) { color = vec4(0.0); return; }
        vec2 axis = normalize(path);
        vec2 side = vec2(-axis.y, axis.x);
        vec2 p = (vUv - point)*boardSize/toolSize();
        float along = dot(p, axis);
        float bevel = abs(along - clamp(along, -travel, 0.0));
        float across = dot(p, side);
        const float halfW = 0.105;
        float w = (1.0 - smoothstep(halfW-0.015, halfW+0.015, abs(across)))
                * (1.0 - smoothstep(0.012, 0.035, bevel));
        float displacement = min(4.0, 39.0 * length(path) / boardSize.x) * w;
        float lane = clamp(across/halfW, -1.0, 1.0);
        // A transverse flux, not a height source. Its divergence cuts
        // three broad bands and remains volume neutral even on dry edges.
        float ripple = 0.10 * sin(9.424778 * lane);
        float roll = 0.42 * lane * abs(lane);
        vec2 force = axis + side * (roll + ripple);
        color = vec4(displacement * force, 0.35 * displacement, 0.0);
    }
`;

// Scraping contacts the glass. Each lane shares a limited bead of paint
// over the cells in front. If the tip runs out of room (including at a
// rounded corner), leave the excess as a sheet along the original swath.
const scrape = layered + `
    uniform vec2 point, delta, forward;

    vec2 laneUV (vec2 front, vec2 across, float slope, float along) {
        float shift = floor(min(along, 0.0)*slope + 0.5);
        return (front + along*forward + shift*across + 0.5)*texelSize;
    }

    void main () {
        if (!loadCell()) return;
        vec2 across = vec2(-forward.y, forward.x);
        float travel = dot(delta, forward);
        float slope = dot(delta, across) / travel;
        vec2 p = floor(gl_FragCoord.xy) - point;
        float along = dot(p, forward);
        float lane = dot(p, across) - floor(min(along, 0.0)*slope + 0.5);
        // Convert lane and bead widths to tool units, including the
        // perpendicular projection of a diagonal rasterized swath.
        vec2 cell = texelSize * boardSize;
        vec2 direction = normalize(delta * cell);
        float pitch = abs(dot(cell*forward, direction));
        float width = abs(lane) * dot(cell, abs(across)) * abs(dot(forward,direction));
        float span = toolSize() / 64.0;
        float reach = 12.0 * span / pitch;
        if (width >= 16.0*span || along < -travel || along >= reach) return;

        vec2 front = point + lane*across;
        vec4 carried = vec4(0.0), pigment = vec4(0.0), scattering = vec4(0.0);
        // Only the contiguous run touching the tip can feed its bead.
        // A lane crossing the thumb hole stalls on the near bank.
        for (float i = -1.0; i >= -travel; i--) {
            vec2 uv = laneUV(front, across, slope, i);
            if (fieldDistance(uv) > 0.0) {
                if (along < i) return;
                break;
            }
            carried += texture(material, uv);
            pigment += texture(longBands, uv);
            scattering += texture(scatterBands, uv);
        }
        if (carried.a <= 0.0) return;
        float room = 0.0, share = 0.0;
        for (float i = 0.0; i < reach; i++) {
            vec2 uv = laneUV(front, across, slope, i);
            if (fieldDistance(uv) > 0.0) break;
            float capacity = max(0.0, 1.85 - texture(material, uv).a)
                           * (1.0 - smoothstep(0.0, reach, i));
            room += capacity;
            if (along == i) share = capacity;
        }
        if (room <= 0.0) return;
        float carry = min(1.0 - smoothstep(12.5, 16.0, width/span), room / carried.a);
        if (along < 0.0) {
            color *= 1.0 - carry;
            bands *= 1.0 - carry;
            scatter *= 1.0 - carry;
            film *= 1.0 - carry;
        } else if (share > 0.0) {
            float amount = carry * share / room;
            color += carried * amount;
            bands += pigment * amount;
            scatter += scattering * amount;
            film = vec4(albedo(carried, pigment, scattering), 1.0) * min(0.25, carried.a * amount);
        }
    }
`;

const predict = common + `
    void main () {
        if (fieldDistance(vUv) > 0.0) { color = vec4(0.0); return; }
        // Overdamped force balance on glass. Rebuild the trial velocity
        // entirely from this event's blade drag and the height gradient.
        vec3 drag = texture(motion, vUv).xyz / dt;
        vec2 inv = cellsPerUnit();
        vec2 weights = inv*inv / dot(inv,inv);
        vec2 mean = 0.5 * (weights.x * (texture(motion, vL).xy + texture(motion, vR).xy)
                         + weights.y * (texture(motion, vB).xy + texture(motion, vT).xy)) / dt;
        vec2 v = mix(drag.xy, mean, 0.35);

        float h = texture(material, vUv).a;
        vec2 slope = 0.5 * inv * vec2(texture(material, vR).a - texture(material, vL).a,
                                texture(material, vT).a - texture(material, vB).a);
        // Pressure spreads compressed paint under the blade. Limit
        // deep-pile mobility to keep the pressure flux stable on long frames.
        float contact = smoothstep(0.0, 6.0, length(v));
        float mobility = min(2.5 * contact, 0.21 / (dt * max(1.0, h)));
        color = vec4(v - mobility * slope, drag.z, 0.0);
    }
`;

const yieldStress = common + `
    void main () {
        vec4 u = texture(motion, vUv);
        vec2 dx = 0.5 * cellsPerUnit().x * (texture(motion, vR).xy - texture(motion, vL).xy);
        vec2 dy = 0.5 * cellsPerUnit().y * (texture(motion, vT).xy - texture(motion, vB).xy);
        // sqrt(2 D:D), D = sym(grad u). Include through-thickness shear
        // against stationary glass and the moving blade above the paint.
        float crossRate = dx.y + dy.x;
        float depth = 2.0 + 4.0 * texture(material, vUv).a;
        float strain = sqrt(2.0 * (dx.x*dx.x + dy.y*dy.y) + crossRate*crossRate
                          + dot(u.xy, u.xy)/(depth*depth) + u.z*u.z);
        const float y0 = 1.5;
        float plastic = max(0.0, strain - y0);
        vec2 v = u.xy * (plastic / max(strain, y0));

        // Slide along both rims. Suppress only the outward normal
        // component, then convert to cell flux and close exterior faces.
        vec3 edge = paintEdge(vUv);
        if (edge.z > 0.0) { color = vec4(0.0); return; }
        v -= edge.xy * max(0.0, dot(v, edge.xy)) * smoothstep(-5.0, 0.0, edge.z);
        v *= cellsPerUnit();
        if (fieldDistance(v.x > 0.0 ? vR : vL) > 0.0) v.x = 0.0;
        if (fieldDistance(v.y > 0.0 ? vT : vB) > 0.0) v.y = 0.0;
        // Limit total upwind outflow to 80% per substep, even diagonally.
        v *= 0.8 / max(0.8, dt * (abs(v.x) + abs(v.y)));
        color = vec4(v, 0.0, plastic);
    }
`;

// Compute one acceptance ratio per receiver before moving anything. The
// sender keeps any rejected volume, so a stalled front cannot grow a dune.
const limitLoad = common + `
    float incoming (vec2 uv, vec2 toward) {
        return texture(material, uv).a * max(0.0, dot(texture(motion, uv).xy, toward));
    }
    void main () {
        if (fieldDistance(vUv) > 0.0) { color = vec4(0.0); return; }
        color = texture(motion, vUv);
        float load = dt * (incoming(vL, vec2(1,0)) + incoming(vR, vec2(-1,0))
                         + incoming(vB, vec2(0,1)) + incoming(vT, vec2(0,-1)));
        float room = max(0.0, 1.65 - texture(material,vUv).a);
        color.z = min(1.0, room / max(load, 1e-8));
    }
`;

const transport = layered + `
    vec4 arriving = vec4(0.0), pigment = vec4(0.0), scattering = vec4(0.0), fold = vec4(0.0);
    float outflow = 0.0;
    void flux (vec3 u, vec2 uv, vec2 toward) {
        vec3 v = texture(motion, uv).xyz;
        vec4 n = texture(material, uv);
        float incoming = dt * max(0.0, dot(v.xy, toward)) * u.z;
        outflow += dt * max(0.0, -dot(u.xy, toward)) * v.z;
        arriving += n * incoming;
        pigment += texture(longBands, uv) * incoming;
        scattering += texture(scatterBands, uv) * incoming;
        vec4 top = texture(skin, uv);
        fold += top * (n.a * incoming / max(top.a, 1e-8));
    }
    void main () {
        if (!loadCell()) return;
        vec3 u = texture(motion, vUv).xyz;
        flux(u, vL, vec2(1,0));
        flux(u, vR, vec2(-1,0));
        flux(u, vB, vec2(0,1));
        flux(u, vT, vec2(0,-1));
        if (outflow == 0.0 && arriving.a == 0.0) return;
        float excess = arriving.a - color.a * outflow;
        color = color * (1.0-outflow) + arriving;
        bands = bands * (1.0-outflow) + pigment;
        scatter = scatter * (1.0-outflow) + scattering;
        // A net gain lays the incoming skin over the old one. In plug
        // flow it simply travels with the material below.
        film = film * (1.0-outflow) + fold * (1.0 + 4.0*smoothstep(0.0,0.12,excess));
        film *= min(1.0, min(0.25, color.a) / max(film.a, 1e-8));
    }
`;

const diffuse = layered + `
    // Symmetric face exchange conserves absorption and scattering at all five bands.
    // The thinner side bounds pigment diffusion. Only pressure can wet glass.
    vec4 dm = vec4(0.0), db = vec4(0.0), ds = vec4(0.0);
    float worked = 0.0;
    void exchange (float shear, vec2 uv, float weight) {
        vec4 n = texture(material, uv);
        if (fieldDistance(uv) > 0.0) return;
        float rate = 0.5 * (shear + texture(motion, uv).w);
        float fraction = min(0.26, 14.4 * rate * dt);
        float k = weight * fraction / max(max(color.a, n.a), 1e-8);
        dm += k * (color.a * n - n.a * color);
        vec4 other = texture(longBands, uv);
        db += k * (color.a * other - n.a * bands);
        vec4 otherS = texture(scatterBands, uv);
        ds += k * (color.a * otherS - n.a * scatter);
        // Under load, let the thicker side sheet into its neighbours.
        // Use donor concentrations and the same signed depth on both
        // sides of the face. No pressure relaxation outside the stroke.
        float dh = 0.22 * k * (n.a - color.a);
        dm += dh * (dh > 0.0 ? n : color);
        db += dh * (dh > 0.0 ? other : bands);
        ds += dh * (dh > 0.0 ? otherS : scatter);
        worked += k * n.a;
    }
    void main () {
        if (!loadCell()) return;
        float shear = texture(motion, vUv).w;
        vec2 inv = cellsPerUnit();
        vec2 weights = 2.0 * inv*inv / dot(inv,inv);
        exchange(shear, vL, weights.x);
        exchange(shear, vR, weights.x);
        exchange(shear, vB, weights.y);
        exchange(shear, vT, weights.y);
        color += dm;
        bands += db;
        scatter += ds;
        if (worked > 0.0) {
            vec3 bulk = albedo(color, bands, scatter);
            film.rgb = mix(film.rgb, film.a * bulk, min(1.0, 0.65*worked));
            // Coat newly wetted glass too, so the next fold has a skin.
            float fresh = max(0.0, min(color.a, 0.25) - film.a);
            film += fresh * vec4(bulk, 1.0);
        }
    }
`;

// Pack the 64² mesh samples into eleven rows above the square surface.
// Log height keeps overlapping deposits in view. RG holds the
// integer and fractional parts with opaque alpha for the canvas transfer.
export const gridSize = 64, depthScale = 0.046;
// Round the last few cells down to the glass. Otherwise the tilted mesh
// exposes stair steps where a tall bank crosses the curved boundary.
const profile = `
    float edgeProfile (vec2 uv) {
        return smoothstep(0.0, 3.0 * texelSize.x * boardSize.x, -fieldDistance(uv));
    }
`;
const relief = common + profile + `
    uniform float width;
    void main () {
        vec2 p = floor(gl_FragCoord.xy);
        float i = (p.y - width) * width + p.x;
        float size = 1.0 / texelSize.x;
        vec2 cell = vec2(mod(i, size), floor(i / size));
        vec2 uv = (cell + 0.5) * texelSize;
        if (fieldDistance(uv) > 0.0) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }
        float h = texelFetch(material, ivec2(min(cell, size - 1.0)), 0).a;

        // Bake a soft contact shadow into B. Taller banks block the light
        // farther away. Interpolate this on the glass at mesh resolution.
        vec2 towardLight = normalize(vec2(-0.54, 0.79)) * cellsPerUnit() * texelSize;
        float shadow = 0.0;
        for (int j = 1; j <= 6; j++) {
            float distance = float(j);
            float blocker = texture(material, uv + towardLight * distance).a;
            float threshold = exp2(distance / ${gridSize * depthScale}) - 1.0;
            shadow = max(shadow, smoothstep(0.45, 1.45, blocker / threshold)
                               * (1.0 - distance * 0.12));
        }
        float z = log2(1.0 + h) * edgeProfile(uv);
        color = vec4(floor(z) / 255.0, fract(z), shadow, 1.0);
    }
`;

const surface = common + profile + spectra + `
    uniform vec3 finalColor;
    uniform float settle;

    vec2 hash22 (vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
    }

    void main () {
        vec4 m = texture(material, vUv);
        float edge = -fieldDistance(vUv);
        float tooth = hash22(gl_FragCoord.xy).x * 0.008;
        float coverage = smoothstep(0.02 + tooth, 0.135, m.a) * smoothstep(0.0, fwidth(edge), edge);
        if (coverage == 0.0) { color = vec4(0.0); return; }

        vec4 mL = texture(material, vL), mR = texture(material, vR);
        vec4 mB = texture(material, vB), mT = texture(material, vT);
        float h = m.a;
        vec2 grad = 0.5 * vec2(mR.a - mL.a, mT.a - mB.a);
        vec2 inv = cellsPerUnit();
        float lap = 0.25 * dot(inv*inv, vec2(mL.a + mR.a, mB.a + mT.a) - 2.0*h);
        float crest  = clamp(-lap * 6.0, 0.0, 1.0);
        float cavity = clamp( lap * 2.5, 0.0, 1.0);

        vec3 bulk = albedo(m, texture(longBands, vUv), texture(scatterBands, vUv));
        vec4 top = texture(skin, vUv);
        // Fresh extrusion covers the previous lobe. A worked film has
        // at most 0.25 depth and exchanges rapidly with the bulk.
        float weight = 0.38*smoothstep(0.0,0.18,top.a) + 0.57*smoothstep(0.25,0.45,top.a);
        vec3 base = mix(bulk, top.rgb / max(top.a, 1e-6), weight);
        base = mix(base, finalColor, settle);
        // The broad drag bands are in h. Only a little tooth breaks glints.
        float wet = smoothstep(0.06, 0.30, h);
        vec2 detail = 0.009 * wet * hash22(gl_FragCoord.xy);

        // z = depthScale * log2(1+h) in plane widths. Differentiate with
        // respect to physical distance on each axis.
        const float scale = ${gridSize * depthScale / Math.LN2};
        vec2 slope = grad / (1.0 + h);
        if (edge < 4.0 * texelSize.x * boardSize.x) {
            vec2 rim = 0.5 * vec2(edgeProfile(vR) - edgeProfile(vL), edgeProfile(vT) - edgeProfile(vB));
            slope = slope * edgeProfile(vUv) + log(1.0 + h) * rim;
        }
        slope *= scale * inv;
        vec3 n = normalize(vec3(-slope - detail / (0.48 + 0.26*h), 1.0));
        vec3 light = normalize(vec3(-0.54, 0.79, 0.88));
        // Fixed orthographic eye direction in the tilted board's local frame.
        vec3 viewDir = normalize(vec3(0.22, 0.22, 1.0));
        vec3 halfVector = normalize(light + viewDir);
        float ndl = max(dot(n, light), 0.0);
        float ndh = max(dot(n, halfVector), 0.0);

        float ao = 1.0 - 0.45 * cavity;
        vec2 ldir = normalize(light.xy) * cellsPerUnit();
        float hs1 = texture(material, vUv + ldir * texelSize * 2.0).a;
        float hs2 = texture(material, vUv + ldir * texelSize * 4.0).a;
        float ridgeShadow = clamp((max(hs1, hs2 * 0.92) - h) * 1.6, 0.0, 1.0);

        float tight = pow(ndh, 90.0) * 0.45 * crest * wet;
        float broad = pow(ndh, 14.0) * 0.05 * wet * (0.4 + 0.6*crest);
        float fres = 0.04 + 0.6*pow(1.0 - max(dot(n,viewDir),0.0), 5.0);
        // The diffuse fill reaches both sides of each fold. Occlude the key
        // light, not the fill, so a worked surface keeps its scoring colour.
        // At a flat normal, fill + diffuse = 1 regardless of light angle.
        vec3 fill = base * 0.60;
        vec3 diffuse = base * (0.40 * ndl / light.z);
        // Normalize the key light at normal incidence so narrow wet
        // ridges can catch white light even on a dark pigment.
        float sheen = (tight + broad) * min(1.5, fres / 0.04);
        vec3 rgb = fill + (diffuse + sheen) * ao * (1.0 - 0.50 * ridgeShadow);
        color = vec4(rgb * coverage, coverage);
    }
`;

// Keep sampler unit 0 free. On Linux WPE WebKit a dock canvas update can
// make a shader on unit 0 see a different texture size than the bound grid,
// even though reading the framebuffer still returns the correct cells.
const materialUnit = 5;

export class FluidCore {
    #gl;
    #material;
    #motion;
    #programs = {};

    constructor (canvas) {
        canvas.height = canvas.width + Math.ceil(gridSize * gridSize / canvas.width);
        const gl = this.#gl = canvas.getContext('webgl2', { depth: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) throw new Error('Paint requires WebGL 2.');
        gl.disable(gl.DITHER); // Each byte of the vertex strip is data.
        const full = gl.getExtension('EXT_color_buffer_float') && gl.getExtension('OES_texture_float_linear');
        if (!full) gl.getExtension('EXT_color_buffer_half_float');
        const size = gridSize;
        this.#material = createField(gl, size, full, true);
        this.#motion = createField(gl, size, false);
        createQuad(gl);
        const vertex = compileShader(gl, gl.VERTEX_SHADER, baseVertexShader);
        const shaders = { mask, deposit, blade, scrape, predict, yieldStress, limitLoad, transport, diffuse, relief, surface };
        for (const [name, source] of Object.entries(shaders)) {
            const program = this.#programs[name] = new Program(gl, vertex, source);
            program.bind();
            const u = program.uniforms;
            if (u.texelSize) gl.uniform2f(u.texelSize, 1/size, 1/size);
            if (u.material) gl.uniform1i(u.material, materialUnit);
            if (u.motion) gl.uniform1i(u.motion, 1);
            if (u.longBands) gl.uniform1i(u.longBands, 2);
            if (u.scatterBands) gl.uniform1i(u.scatterBands, 3);
            if (u.skin) gl.uniform1i(u.skin, 4);
            if (u.width) gl.uniform1f(u.width, canvas.width);
        }
        gl.deleteShader(vertex);
        this.resize(100,100);
        this.clearAll();
    }

    resize (w,h) {
        this.domain = paletteDomain(w,h);
        for (const program of Object.values(this.#programs)) {
            program.bind();
            this.#gl.uniform2f(program.uniforms.boardSize,w,h);
        }
        this.#mask();
    }

    // A change of aspect moves the hole in UV space. Clear invalid cells
    // in all four attachments, including when undo restores an old layout.
    #mask () {
        this.#bind(this.#programs.mask);
        this.#advance(this.#material);
    }

    clearAll () {
        const gl = this.#gl;
        for (const target of [this.#material.read.fbo, null]) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
    }

    snapshot (index = 0) {
        const gl = this.#gl;
        const { width, height, fbo } = this.#material.read;
        const cells = new Float32Array(width * height * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + index);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, cells);
        return cells;
    }

    save () {
        return { material: this.snapshot(), bands: this.snapshot(1), scatter: this.snapshot(2), skin: this.snapshot(3) };
    }

    restore (state, resized) {
        const gl = this.#gl;
        const { width, height, textures } = this.#material.read;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        [state.material, state.bands, state.scatter, state.skin].forEach((cells, i) => {
            gl.bindTexture(gl.TEXTURE_2D, textures[i]);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, cells);
        });
        if (resized) this.#mask();
    }

    halve () {
        // Find the grid line closest to half the volume, even after an
        // off-center sweep or a previous cut. Never split a retained cell.
        const gl = this.#gl;
        const { width: size, fbo } = this.#material.read;
        const cells = this.snapshot();
        const bins = [new Float64Array(size), new Float64Array(size)];
        let total = 0;
        for (let i = 0; i < size * size; i++) {
            const h = cells[4*i+3];
            bins[0][i % size] += h;
            bins[1][Math.floor(i / size)] += h;
            total += h;
        }
        let best = Infinity, axis, line;
        for (let a = 0; a < 2; a++) {
            let kept = 0;
            for (let i = 1; i < size; i++) {
                kept += bins[a][i-1];
                const error = Math.abs(kept - total/2);
                if (kept > 0 && error < best) {
                    best = error;
                    axis = a;
                    line = i / size;
                }
            }
        }
        if (line === undefined) return null;
        // Cut both the field and its cached shading. Recomputing normals
        // here would relight retained pixels beside the new edge.
        function cut (target, width) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target);
            gl.scissor(axis === 0 ? line*width : 0, axis === 1 ? line*width : 0, width, width);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        gl.enable(gl.SCISSOR_TEST);
        cut(fbo, size);
        cut(null, gl.drawingBufferWidth);
        gl.disable(gl.SCISSOR_TEST);
        this.#renderRelief();
        return { axis, line };
    }

    #bind (program) {
        const gl = this.#gl;
        program.bind();
        gl.activeTexture(gl.TEXTURE0 + materialUnit);
        gl.bindTexture(gl.TEXTURE_2D, this.#material.read.textures[0]);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.#motion.read.textures[0]);
        if (program.uniforms.longBands) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, this.#material.read.textures[1]);
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, this.#material.read.textures[2]);
            gl.activeTexture(gl.TEXTURE4);
            gl.bindTexture(gl.TEXTURE_2D, this.#material.read.textures[3]);
        }
        return program.uniforms;
    }

    #advance (field) {
        blit(this.#gl, field.write);
        field.swap();
    }

    deposit ({x, y, angle = Math.PI/2, curl = 0.024}, { k, s }, from, to) {
        const gl = this.#gl;
        const u = this.#bind(this.#programs.deposit);
        const point = this.domain.clampPoint(x, y);
        gl.uniform2f(u.point, point.x, point.y);
        gl.uniform2f(u.axis, Math.cos(angle), Math.sin(angle));
        gl.uniform2f(u.interval, from, to);
        gl.uniform1f(u.curl, curl);
        const [a, b, c, d, e] = displayBands;
        gl.uniform3f(u.shortK, k[a], k[b], k[c]);
        gl.uniform4f(u.longKShortS, k[d], k[e], s[a], s[b]);
        gl.uniform3f(u.longS, s[c], s[d], s[e]);
        this.#advance(this.#material);
    }

    #pass (program, field, dt) {
        this.#gl.uniform1f(this.#bind(program).dt, dt);
        this.#advance(field);
    }

    scrape (x, y, dx, dy) {
        const size = this.#material.read.width;
        const cell = ({x, y}) => [Math.floor(x*size), Math.floor(y*size)];
        const start = cell(this.domain.clampBlade(x-dx, y-dy));
        const end = cell(this.domain.clampBlade(x, y));
        const delta = [end[0]-start[0], end[1]-start[1]];
        const a = Math.abs(delta[0]) >= Math.abs(delta[1]) ? 0 : 1;
        if (delta[a] === 0) return;
        const u = this.#bind(this.#programs.scrape);
        this.#gl.uniform2f(u.forward, a === 0 ? Math.sign(delta[0]) : 0, a === 1 ? Math.sign(delta[1]) : 0);
        this.#gl.uniform2f(u.point, end[0], end[1]);
        this.#gl.uniform2f(u.delta, delta[0], delta[1]);
        this.#advance(this.#material);
    }

    stir (x, y, dx, dy, seconds = 1/60) {
        const start = this.domain.clampBlade(x-dx, y-dy);
        const end = this.domain.clampBlade(x, y);
        if ((start.x === end.x && start.y === end.y) || seconds <= 0) return;
        const u = this.#bind(this.#programs.blade);
        this.#gl.uniform2f(u.point, end.x, end.y);
        this.#gl.uniform2f(u.delta, end.x-start.x, end.y-start.y);
        this.#advance(this.#motion);

        const steps = Math.ceil(seconds * 100);
        const dt = seconds / steps;
        const { predict, yieldStress, limitLoad, transport, diffuse } = this.#programs;
        this.#pass(predict, this.#motion, seconds);
        this.#pass(yieldStress, this.#motion, dt);
        // Subcycle this one force balance for stable transport and exchange.
        for (let i = 0; i < steps; i++) {
            this.#pass(limitLoad, this.#motion, dt);
            this.#pass(transport, this.#material, dt);
            for (let j = 0; j < 3; j++) this.#pass(diffuse, this.#material, dt / 3);
        }
    }

    #renderRelief () {
        const gl = this.#gl;
        const width = gl.drawingBufferWidth;
        this.#bind(this.#programs.relief);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, width, width, gl.drawingBufferHeight - width);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }

    render (color, settle) {
        const gl = this.#gl;
        const u = this.#bind(this.#programs.surface);
        gl.uniform3f(u.finalColor, color.r, color.g, color.b);
        gl.uniform1f(u.settle, settle);
        blit(gl, { fbo: null, width: gl.drawingBufferWidth, height: gl.drawingBufferWidth });
        this.#renderRelief();
    }
}
