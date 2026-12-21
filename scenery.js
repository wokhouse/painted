import * as THREE from './vendor/three/three.module.js';

function gradient(g, colors) {
  colors.forEach(([t, color]) => g.addColorStop(t, color));
  return g;
}

function canvasContext(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d');
}

export function texture(ctx) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// Bright windows against the sky give the beveled glass something to reflect.
export function environment() {
  const ctx = canvasContext(512, 256);
  ctx.fillStyle = gradient(ctx.createLinearGradient(0, 0, 0, 256), [
    [0, '#6997ae'], [.36, '#dcecef'], [.465, '#ffffff'], [.48, '#284551'], [.54, '#102d35'],
    [.6, '#72999d'], [.85, '#f3f2eb'], [1, '#718d99']
  ]);
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = 'white';
  for (const x of [8, 146, 300, 404]) {
    ctx.fillRect(x, 23, 14, 116);
    ctx.fillRect(x+21, 23, 4, 116);
  }
  const map = texture(ctx);
  map.mapping = THREE.EquirectangularReflectionMapping;
  return map;
}

// Plain off-white paper behind the glass.
export function airbrush(width,height) {
  const ctx=canvasContext(4,4);
  ctx.fillStyle='#f5f2e9';
  ctx.fillRect(0,0,4,4);
  return texture(ctx);
}

export function aeroSky() {
  return new THREE.ShaderMaterial({
    uniforms:{wash:{value:null},throughGlass:{value:false},screenSize:{value:new THREE.Vector2(1,1)},
      cardWindow:{value:new THREE.Vector4(-1,-1,-1,-1)},
      cardBox:{value:new THREE.Vector4(-10,-10,0,0)},cardRadius:{value:0},cardColor:{value:new THREE.Color()}},
    vertexShader:`
      varying vec2 paper;
      void main() {
        paper = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader:`
      varying vec2 paper;
      uniform sampler2D wash;
      uniform vec4 cardWindow,cardBox;
      uniform vec2 screenSize;
      uniform vec3 cardColor;
      uniform float cardRadius;
      uniform bool throughGlass;
      void main() {
        vec2 inside = step(cardWindow.xy,paper) * step(paper,cardWindow.zw);
        vec2 edge = abs(paper*screenSize-cardBox.xy)-cardBox.zw+cardRadius;
        float d = length(max(edge,0.0))+min(max(edge.x,edge.y),0.0)-cardRadius;
        vec3 page = texture2D(wash,paper).rgb;
        if (throughGlass) {
          // The paper edge casts a contact shadow. Without it, a pale
          // chip and the paper underneath read as one continuous surface.
          float gap = max(d,0.0);
          float shadow = (.38*exp(-gap/4.0)+.14*exp(-gap/10.0))*smoothstep(-0.5,1.5,d);
          page *= 1.0-shadow;
        }
        vec3 color = mix(cardColor,page,smoothstep(-0.5,0.5,d));
        gl_FragColor = vec4(color,throughGlass ? 1.0 : 1.0-inside.x*inside.y);
        #include <colorspace_fragment>
      }`
  });
}

export function sceneBackdrop(map) {
  const material=new THREE.ShaderMaterial({
    depthWrite:false, depthTest:false, toneMapped:false,
    uniforms:{map:{value:map},onScreen:{value:false}},
    vertexShader:`
      varying vec2 screenUV;
      void main() {
        screenUV = uv;
        gl_Position = vec4(position.xy,0.0,1.0);
      }`,
    fragmentShader:`
      varying vec2 screenUV;
      uniform sampler2D map;
      uniform bool onScreen;
      void main() {
        gl_FragColor = texture2D(map,screenUV);
        #include <colorspace_fragment>
        // Offscreen the glass still samples paper RGB. On the DOM-facing
        // canvas an alpha-zero pixel must carry no color at all.
        if(onScreen) gl_FragColor.rgb *= gl_FragColor.a;
      }`
  });
  const backdrop=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  backdrop.frustumCulled=false;
  backdrop.renderOrder=-Infinity;
  backdrop.onBeforeRender=renderer=>{
    material.uniforms.onScreen.value=renderer.getRenderTarget()===null;
    material.uniformsNeedUpdate=true;
  };
  return backdrop;
}
