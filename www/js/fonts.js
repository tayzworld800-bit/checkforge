// Bundled check fonts. Family names have no spaces so SVG, canvas and PDF all agree.
export const FONTS = [
  { family: 'LibreFranklin', label: 'Franklin (sans)', files: { normal: 'libre-franklin-regular.ttf', bold: 'libre-franklin-700.ttf' } },
  { family: 'SourceSans', label: 'Source Sans (sans)', files: { normal: 'source-sans-3-regular.ttf', bold: 'source-sans-3-700.ttf' } },
  { family: 'LibreBaskerville', label: 'Baskerville (serif)', files: { normal: 'libre-baskerville-regular.ttf', bold: 'libre-baskerville-700.ttf' } },
  { family: 'EBGaramond', label: 'Garamond (serif)', files: { normal: 'eb-garamond-regular.ttf', bold: 'eb-garamond-700.ttf' } },
  { family: 'PlayfairDisplay', label: 'Playfair (display)', files: { normal: 'playfair-display-regular.ttf', bold: 'playfair-display-700.ttf' } },
  { family: 'Cinzel', label: 'Cinzel (engraved caps)', files: { normal: 'cinzel-regular.ttf', bold: 'cinzel-700.ttf' } },
  { family: 'CourierPrime', label: 'Courier Prime (typewriter)', files: { normal: 'courier-prime-regular.ttf', bold: 'courier-prime-700.ttf' } },
  { family: 'GreatVibes', label: 'Great Vibes (script)', files: { normal: 'great-vibes-regular.ttf' }, script: true },
  { family: 'DancingScript', label: 'Dancing Script (script)', files: { normal: 'dancing-script-regular.ttf' }, script: true },
  { family: 'Allura', label: 'Allura (signature)', files: { normal: 'allura-regular.ttf' }, script: true },
  { family: 'HomemadeApple', label: 'Homemade Apple (handwritten)', files: { normal: 'homemade-apple-regular.ttf' }, script: true },
  { family: 'GnuMICR', label: 'MICR E-13B (bank font)', files: { normal: 'GnuMICR.ttf' }, micr: true },
];
export const fontByFamily = (f) => FONTS.find((x) => x.family === f) || FONTS[0];

export function injectFontFaces() {
  const css = FONTS.flatMap((f) => Object.entries(f.files).map(([w, file]) =>
    `@font-face{font-family:'${f.family}';src:url('fonts/${file}') format('truetype');font-weight:${w === 'bold' ? 700 : 400};font-display:block;}`)).join('\n');
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  return Promise.all(FONTS.flatMap((f) => Object.keys(f.files).map((w) => document.fonts.load(`${w === 'bold' ? 700 : 400} 16px '${f.family}'`).catch(() => null))));
}

// Text measuring in check units (0.01in) for a given pt size
const ctx = document.createElement('canvas').getContext('2d');
export function measure(text, family, pt, bold = false, italic = false, letterSpacingPt = 0) {
  ctx.font = `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${pt}pt '${family}'`;
  const w = ctx.measureText(text).width; // in CSS px at pt*96/72 px
  const px = w + letterSpacingPt * (96 / 72) * Math.max(0, text.length - 1);
  return px / 96 * 100; // px -> inches -> units
}

// Base64 cache for PDF embedding
const b64 = {};
export async function fontBase64(file) {
  if (b64[file]) return b64[file];
  const buf = await (await fetch('fonts/' + file)).arrayBuffer();
  let bin = ''; const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  b64[file] = btoa(bin);
  return b64[file];
}
