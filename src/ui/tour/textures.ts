import { PlaneGeometry, CanvasTexture, SRGBColorSpace, RepeatWrapping } from 'three';
import { places } from './plan';

function painted(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const colors = ['#682038', '#385954', '#93442b', '#223646', '#a8673f', '#8a3c44', '#33625f', '#3d2828'];
export const labels = [...new Set(['ICON MALL', '', ...places.flat()])];
export function tint(i: number) {
  if (labels[i] === 'KFC') return '#c32534';
  if (labels[i] === 'KOTON') return '#22222a';
  return colors[i % colors.length];
}
// Reserve the two rightmost cells in the last atlas row for the rooftop sign.
export const bannerX = 408 * 8;
export function banner(w: number, h: number) {
  const g = new PlaneGeometry(w, h),
    uv = g.attributes.uv;
  for (let j = 0; j < 4; j++)
    uv.setXY(j, (bannerX + 2 + uv.getX(j) * 508) / 4096, 1 - (1920 + (1 - uv.getY(j)) * 110) / 2048);
  return g;
}
// Pack signs, merchandise and glass into a single atlas, shared across floors.
export function storefronts(signs=labels) {
  return painted(4096, 2048, (c) => {
    c.fillStyle = '#fff8ee';
    c.fillRect(0, 0, 408, 184);
    c.font = '1000 138px Arial';
    c.fillStyle = '#112e55';
    c.fillText('IC', 13, 122, 139);
    c.fillText('N', 288, 122);
    c.font = 'bold 35px Arial';
    c.fillText('M   A   L   L', 103, 168);
    c.save();
    c.translate(220, 74);
    for (const color of ['#e5572f', '#13b4ad', '#8ec341', '#ffc12d']) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(3, -55);
      c.quadraticCurveTo(52, -53, 55, -3);
      c.quadraticCurveTo(10, -5, 3, -55);
      c.fill();
      c.rotate(Math.PI / 2);
    }
    c.restore();
    signs.forEach((name, i) => {
      if (!i) return;
      c.save();
      c.translate((i % 10) * 408, Math.floor(i / 10) * 184);
      c.scale(1, 184 / 204);
      const rect = (x: number, y: number, w: number, h: number, color: string | CanvasGradient) => {
        c.fillStyle = color;
        c.fillRect(x, y, w, h);
      };
      const band = c.createLinearGradient(0, 33, 0, 202);
      ['#372b31', '#e1a36b', '#ffeabc', '#a17157', '#563f3a'].forEach((s, n) => band.addColorStop(n / 4, s));
      rect(0, 0, 408, 204, band);
      const food = places[5].includes(name);
      for (let j = 0; j < 8; j++) {
        const x = 6 + j * 50;
        rect(x, 58, 45, 116, j === 3 || j === 4 ? '#473737' : '#8c523c55');
        if (j !== 3 && j !== 4) {
          for (let k = 0; k < 3; k++) {
            const y = 76 + k * 28;
            rect(x, y + 17, 46, 4, '#68432c');
            rect(x, y + 21, 46, 2, '#ffef9e');
            for (let r = 0; r < 4; r++)
              rect(x + 3 + 10 * r, y + 4 + (r % 3) * 2, 8, 13 - (r % 3) * 2, colors[(r + i + j + k) % 8]);
          }
        }
        if (!food && i % 3 !== 1 && (j === 1 || j === 6)) {
          rect(x - 14, 69, 74, 103, i % 2 ? '#c4a289' : '#8a7773');
          rect(x + 12, 126, 7, 43, '#372c31');
          rect(x + 25, 126, 7, 43, '#372c31');
          c.beginPath();
          c.fillStyle = '#ffe8cf';
          c.arc(x + 22, 86, 8, 0, Math.PI * 2);
          c.fill();
          rect(x + 10, 95, 25, 36, i % 2 ? '#fbe7c4' : '#522737');
          rect(x + 4, 96, 36, 11, i % 2 ? '#fbe7c4' : '#522737');
          rect(x - 6, 167, 55, 6, '#ead0ac');
        }
        if (food) {
          rect(x + 2, 61, 43, 33, '#271923');
          rect(x + 4, 64, 19, 18, '#ffb744');
          for (let k = 0; k < 4; k++) rect(x + 25, 65 + k * 6, 16, 2, '#ffeed2');
          rect(x, 126, 50, 47, '#a8472c');
          rect(x, 124, 50, 6, '#ffe5bd');
        }
        const glow = c.createRadialGradient(x + 22, 51, 1, x + 22, 51, 60);
        glow.addColorStop(0, '#fffef2');
        glow.addColorStop(0.16, '#ffdd91ac');
        glow.addColorStop(1, '#ffd06f00');
        rect(x - 17, 47, 90, 76, glow);
      }
      for (let j = 0; j < 4; j++) {
        const x = 4 + 100 * j;
        const reflection = c.createLinearGradient(x, 48, x + 95, 183);
        reflection.addColorStop(0, '#a4e1ed72');
        reflection.addColorStop(0.48, '#4f789d33');
        reflection.addColorStop(0.51, '#fcf4d745');
        reflection.addColorStop(0.94, '#24466357');
        rect(x, 48, 99, 150, reflection);
        rect(x + 4, 49, 2, 147, '#fff4bd88');
        c.fillStyle = '#e2faff3d';
        c.beginPath();
        c.moveTo(x, 48);
        c.lineTo(x + 52, 48);
        c.lineTo(x + 98, 152);
        c.lineTo(x + 98, 196);
        c.fill();
        rect(x, 48, 4, 156, '#362731');
      }
      rect(203, 48, 4, 150, '#ffeabb');
      rect(193, 132, 3, 28, '#ffd779');
      rect(215, 132, 3, 28, '#ffd779');
      rect(0, 0, 408, 48, tint(i));
      rect(0, 46, 408, 3, '#ffe9c3');
      rect(0, 198, 408, 6, '#3d3033');
      c.font = 'bold 33px Arial';
      c.textAlign = 'center';
      c.fillStyle = '#fff8df';
      c.fillText(name.toUpperCase(), 204, 35, 372);
      c.restore();
    });
    // Unused bottom strip of the store atlas.
    c.fillStyle = '#540f23';
    c.fillRect(bannerX, 1912, 516, 127);
    c.fillStyle = '#fff8e9';
    c.font = 'bold 78px Arial';
    c.textAlign = 'center';
    c.fillText('ICON MALL', bannerX + 256, 2003, 460);
  });
}

export function marble() {
  const t = painted(512, 512, (c) => {
    c.fillStyle = '#fbefe1';
    c.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 4; x++)
      for (let y = 0; y < 4; y++) {
        c.fillStyle = (x + y) % 2 ? '#f9efe5' : '#fff8ee';
        c.fillRect(x * 128, y * 128, 128, 128);
        c.strokeStyle = '#dfcfc3';
        c.lineWidth = 1.7;
        c.strokeRect(x * 128, y * 128, 128, 128);
      }
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(0.124, 0.124);
  return t;
}
export function lightMap() {
  return painted(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.33, '#ffffff96');
    g.addColorStop(1, '#ffffff00');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}
