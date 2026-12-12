// 生成 PWA 图标：node scripts/gen-icons.mjs
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";

const glyph = (scale = 1) => {
  // 64x64 坐标系下的碗 + 筷子，居中缩放
  const t = (32 * (1 - scale)).toFixed(2);
  return `<g transform="translate(${t} ${t}) scale(${scale})">
    <path d="M10 33h44a22 22 0 0 1-44 0Z" fill="#fff"/>
    <path d="M30 28 44 8M37 28 50 11" stroke="#fff" stroke-width="4.5" stroke-linecap="round" fill="none"/>
  </g>`;
};

const svg = ({ rounded, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512">
  <defs>
    <radialGradient id="g" cx="30%" cy="20%" r="90%">
      <stop offset="0" stop-color="#2a2a2a"/>
      <stop offset="1" stop-color="#0a0a0a"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" rx="${rounded ? 14 : 0}" fill="url(#g)"/>
  ${glyph(scale)}
</svg>`;

mkdirSync("public/icons", { recursive: true });

const any = Buffer.from(svg({ rounded: true, scale: 0.78 }));
const full = Buffer.from(svg({ rounded: false, scale: 0.62 })); // maskable 需留安全区
const apple = Buffer.from(svg({ rounded: false, scale: 0.72 })); // iOS 自动加圆角

await sharp(any).resize(192, 192).png().toFile("public/icons/icon-192.png");
await sharp(any).resize(512, 512).png().toFile("public/icons/icon-512.png");
await sharp(full).resize(512, 512).png().toFile("public/icons/maskable-512.png");
await sharp(apple).resize(180, 180).png().toFile("app/apple-icon.png");
writeFileSync("app/icon.svg", svg({ rounded: true, scale: 0.78 }));
console.log("icons generated");
