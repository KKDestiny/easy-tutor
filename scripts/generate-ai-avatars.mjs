import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('web/public/ai-avatars/virtual');
fs.mkdirSync(OUT, { recursive: true });

const THEMES = {
  math: { main: '#4D8DFF', dark: '#2C5FC4', light: '#E7F1FF', bg: '#F3F8FF', accent: '#FFD166' },
  chinese: { main: '#F06A6A', dark: '#B43F4A', light: '#FFE8E4', bg: '#FFF6F3', accent: '#FFD166' },
  english: { main: '#9B6BFF', dark: '#6541C7', light: '#F0E8FF', bg: '#FAF6FF', accent: '#FFB7D5' },
  science: { main: '#2FAE8F', dark: '#18765F', light: '#DEF7EF', bg: '#F2FCF8', accent: '#FFD166' },
  moral: { main: '#F39A3D', dark: '#B96A1D', light: '#FFEBD3', bg: '#FFF8EF', accent: '#FF7A59' },
  health: { main: '#56B986', dark: '#2E7F57', light: '#E2F7EA', bg: '#F3FCF6', accent: '#FFD166' },
  language: { main: '#F06A6A', dark: '#B43F4A', light: '#FFE8E4', bg: '#FFF6F3', accent: '#FFD166' },
  social: { main: '#4D8DFF', dark: '#2C5FC4', light: '#E7F1FF', bg: '#F3F8FF', accent: '#FFB7D5' },
  explore: { main: '#2FAE8F', dark: '#18765F', light: '#DEF7EF', bg: '#F2FCF8', accent: '#FFD166' },
  art: { main: '#9B6BFF', dark: '#6541C7', light: '#F0E8FF', bg: '#FAF6FF', accent: '#FFB7D5' },
  planner: { main: '#3D8BFF', dark: '#245BC4', light: '#E7F1FF', bg: '#F3F8FF', accent: '#FFD166' },
  researcher: { main: '#2FAE8F', dark: '#18765F', light: '#DEF7EF', bg: '#F2FCF8', accent: '#FFD166' },
  communicator: { main: '#F06A6A', dark: '#B43F4A', light: '#FFE8E4', bg: '#FFF6F3', accent: '#FFB7D5' },
  mentor: { main: '#F39A3D', dark: '#B96A1D', light: '#FFEBD3', bg: '#FFF8EF', accent: '#FFD166' },
  politics: { main: '#C84B4B', dark: '#872E34', light: '#FFE7E4', bg: '#FFF6F4', accent: '#FFD166' },
  physics: { main: '#3B6FE0', dark: '#24449A', light: '#E7EEFF', bg: '#F4F7FF', accent: '#FFD166' },
  chemistry: { main: '#2A9D8F', dark: '#17685F', light: '#DFF6F1', bg: '#F2FCF9', accent: '#FFD166' },
  biology: { main: '#4CAF50', dark: '#2E7D32', light: '#E4F6E4', bg: '#F4FCF4', accent: '#FFD166' },
  history: { main: '#B07A3A', dark: '#765022', light: '#F5E6D2', bg: '#FBF7F0', accent: '#FFD166' },
  geography: { main: '#2E9AC9', dark: '#1B648A', light: '#DDF2FA', bg: '#F3FAFD', accent: '#FFD166' },
};


function mixHex(a, b, t) {
  const parse = (hex) => {
    const value = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
  };
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const to = (x) => Math.round(x).toString(16).padStart(2, '0');
  return `#${to(ar + (br - ar) * t)}${to(ag + (bg - ag) * t)}${to(ab + (bb - ab) * t)}`;
}

function themeFor(themeKey, stageKey) {
  const base = THEMES[themeKey];
  const tone = stageKey === 'primary_low' || stageKey === 'pre_k' ? 0
    : stageKey === 'primary_high' ? 0.08
      : stageKey === 'junior' ? 0.16
        : stageKey === 'senior' ? 0.24 : 0.18;
  return {
    ...base,
    main: mixHex(base.main, '#101A2A', tone),
    dark: mixHex(base.dark, '#0B1220', tone * 0.7),
  };
}

const SKIN = [
  { base: '#FCE7D8', shade: '#EBC0A7', light: '#FFF4EB' },
  { base: '#F8D9C3', shade: '#E2B094', light: '#FFEDE1' },
  { base: '#F2CBB2', shade: '#D6A080', light: '#FFE5D3' },
];

const HAIR = [
  { base: '#251F20', shade: '#0F0D0E', light: '#4F4142' },
  { base: '#302522', shade: '#181210', light: '#5E4841' },
  { base: '#3D2B24', shade: '#221712', light: '#6D5143' },
];

const STAGES = {
  pre_k: { headRx: 80, headRy: 84, eyeW: 42, iris: 11.5, brow: 2.8, eyeY: 149, mouth: 'open', bodyRx: 88, bodyRy: 62, bodyY: 318, neckY: 206 },
  primary_low: { headRx: 76, headRy: 83, eyeW: 39, iris: 10.5, brow: 3.1, eyeY: 148, mouth: 'smile', bodyRx: 95, bodyRy: 67, bodyY: 315, neckY: 208 },
  primary_high: { headRx: 73, headRy: 84, eyeW: 36, iris: 9.5, brow: 3.3, eyeY: 148, mouth: 'smile', bodyRx: 98, bodyRy: 69, bodyY: 315, neckY: 208 },
  junior: { headRx: 71, headRy: 86, eyeW: 34, iris: 9, brow: 3.5, eyeY: 148, mouth: 'calm', bodyRx: 100, bodyRy: 71, bodyY: 315, neckY: 210 },
  senior: { headRx: 69, headRy: 87, eyeW: 32, iris: 8.5, brow: 3.7, eyeY: 148, mouth: 'calm', bodyRx: 102, bodyRy: 72, bodyY: 315, neckY: 210 },
  expert: { headRx: 69, headRy: 87, eyeW: 32, iris: 8.5, brow: 3.7, eyeY: 148, mouth: 'calm', bodyRx: 102, bodyRy: 72, bodyY: 315, neckY: 210 },
};


const FACE_TRAITS = {
  sunny: { head: 'round', headScale: 1.02, eye: 'round', eyeW: 40, eyeH: 22, gap: 29, iris: 11, brow: 'soft', browW: 3.2, nose: 'dot', mouth: 'grin', blush: 0.32 },
  gentle: { head: 'heart', headScale: 0.98, eye: 'almond', eyeW: 35, eyeH: 15, gap: 31, iris: 9.5, brow: 'thin', browW: 2.4, nose: 'small', mouth: 'soft', blush: 0.24, lid: true },
  lively: { head: 'oval', headScale: 1.01, eye: 'wide', eyeW: 39, eyeH: 19, gap: 34, iris: 10.5, brow: 'arched', browW: 3.0, nose: 'button', mouth: 'open', blush: 0.3, lid: true },
  curious: { head: 'round', headScale: 1.04, eye: 'round', eyeW: 44, eyeH: 25, gap: 27, iris: 12, brow: 'raised', browW: 2.7, nose: 'dot', mouth: 'smallOpen', blush: 0.22 },
  warm: { head: 'oval', headScale: 0.99, eye: 'gentle', eyeW: 36, eyeH: 15, gap: 30, iris: 9.5, brow: 'soft', browW: 2.8, nose: 'button', mouth: 'warm', blush: 0.28 },
  smart: { head: 'long', headScale: 0.96, eye: 'narrow', eyeW: 31, eyeH: 12, gap: 36, iris: 8.5, brow: 'straight', browW: 3.6, nose: 'bridge', mouth: 'calm', blush: 0.1, lid: true },
  literary: { head: 'oval', headScale: 0.98, eye: 'almond', eyeW: 33, eyeH: 14, gap: 30, iris: 9, brow: 'thin', browW: 2.5, nose: 'small', mouth: 'soft', blush: 0.17, lid: true },
  friendly: { head: 'square', headScale: 1.03, eye: 'round', eyeW: 37, eyeH: 18, gap: 33, iris: 10, brow: 'thick', browW: 3.9, nose: 'button', mouth: 'grin', blush: 0.22 },
  researcher: { head: 'long', headScale: 0.97, eye: 'narrow', eyeW: 34, eyeH: 13, gap: 31, iris: 8.8, brow: 'straight', browW: 3.0, nose: 'bridge', mouth: 'calm', blush: 0.09, lid: true },
  steady: { head: 'square', headScale: 1.02, eye: 'almond', eyeW: 32, eyeH: 13, gap: 35, iris: 8.5, brow: 'straight', browW: 3.7, nose: 'bridge', mouth: 'calm', blush: 0.1 },
  rational: { head: 'long', headScale: 0.95, eye: 'narrow', eyeW: 30, eyeH: 11, gap: 36, iris: 8, brow: 'angled', browW: 3.4, nose: 'bridge', mouth: 'smirk', blush: 0.08 },
  artsy: { head: 'heart', headScale: 1.0, eye: 'wide', eyeW: 38, eyeH: 18, gap: 29, iris: 10, brow: 'arched', browW: 2.8, nose: 'small', mouth: 'soft', blush: 0.28, lid: true },
  cool: { head: 'oval', headScale: 0.97, eye: 'narrow', eyeW: 36, eyeH: 12, gap: 34, iris: 8.8, brow: 'angled', browW: 3.2, nose: 'bridge', mouth: 'smirk', blush: 0.09, lid: true },
  focused: { head: 'oval', headScale: 0.99, eye: 'almond', eyeW: 34, eyeH: 14, gap: 32, iris: 9, brow: 'straight', browW: 3.0, nose: 'bridge', mouth: 'calm', blush: 0.12, lid: true },
  principled: { head: 'square', headScale: 1.03, eye: 'gentle', eyeW: 33, eyeH: 14, gap: 32, iris: 9, brow: 'thick', browW: 3.7, nose: 'button', mouth: 'warm', blush: 0.16 },
  calm: { head: 'long', headScale: 0.96, eye: 'narrow', eyeW: 31, eyeH: 12, gap: 35, iris: 8.5, brow: 'straight', browW: 3.4, nose: 'bridge', mouth: 'calm', blush: 0.08 },
  elegant: { head: 'heart', headScale: 0.98, eye: 'almond', eyeW: 33, eyeH: 14, gap: 30, iris: 9, brow: 'thin', browW: 2.4, nose: 'small', mouth: 'soft', blush: 0.2, lid: true },
  confident: { head: 'oval', headScale: 1.0, eye: 'almond', eyeW: 35, eyeH: 15, gap: 34, iris: 9.2, brow: 'arched', browW: 3.0, nose: 'bridge', mouth: 'smile', blush: 0.17, lid: true },
  scholar: { head: 'long', headScale: 0.95, eye: 'narrow', eyeW: 30, eyeH: 12, gap: 36, iris: 8.3, brow: 'thick', browW: 3.8, nose: 'bridge', mouth: 'calm', blush: 0.07 },
  mentor: { head: 'square', headScale: 1.04, eye: 'gentle', eyeW: 34, eyeH: 15, gap: 31, iris: 9, brow: 'thick', browW: 3.6, nose: 'button', mouth: 'warm', blush: 0.17 },
  health_baby: { head: 'round', headScale: 1.05, eye: 'round', eyeW: 46, eyeH: 27, gap: 26, iris: 12.5, brow: 'soft', browW: 2.5, nose: 'dot', mouth: 'open', blush: 0.34 },
  language_baby: { head: 'heart', headScale: 1.02, eye: 'round', eyeW: 42, eyeH: 23, gap: 29, iris: 11.5, brow: 'thin', browW: 2.4, nose: 'small', mouth: 'soft', blush: 0.3 },
  social_baby: { head: 'round', headScale: 1.03, eye: 'wide', eyeW: 43, eyeH: 22, gap: 32, iris: 11.5, brow: 'arched', browW: 2.8, nose: 'dot', mouth: 'grin', blush: 0.3 },
  explore_baby: { head: 'oval', headScale: 1.04, eye: 'round', eyeW: 45, eyeH: 25, gap: 27, iris: 12, brow: 'raised', browW: 2.6, nose: 'button', mouth: 'smallOpen', blush: 0.26 },
  art_baby: { head: 'heart', headScale: 1.01, eye: 'almond', eyeW: 41, eyeH: 20, gap: 30, iris: 11, brow: 'arched', browW: 2.7, nose: 'small', mouth: 'soft', blush: 0.3 },
  planner: { head: 'square', headScale: 1.02, eye: 'almond', eyeW: 33, eyeH: 13, gap: 34, iris: 8.8, brow: 'straight', browW: 3.5, nose: 'bridge', mouth: 'calm', blush: 0.1 },
  research_expert: { head: 'long', headScale: 0.96, eye: 'narrow', eyeW: 32, eyeH: 12, gap: 33, iris: 8.5, brow: 'straight', browW: 3.2, nose: 'bridge', mouth: 'calm', blush: 0.08 },
  communicator: { head: 'heart', headScale: 1.0, eye: 'almond', eyeW: 35, eyeH: 15, gap: 31, iris: 9.2, brow: 'arched', browW: 2.9, nose: 'button', mouth: 'warm', blush: 0.22, lid: true },
  mentor_expert: { head: 'square', headScale: 1.03, eye: 'gentle', eyeW: 34, eyeH: 14, gap: 32, iris: 9, brow: 'thick', browW: 3.6, nose: 'button', mouth: 'warm', blush: 0.18 },
};
const FACE_BY_FILE = {
  '01': 'sunny', '02': 'gentle', '03': 'lively', '04': 'curious', '05': 'warm',
  '06': 'smart', '07': 'literary', '08': 'friendly', '09': 'researcher', '10': 'steady',
  '11': 'rational', '12': 'elegant', '13': 'cool', '14': 'focused', '15': 'principled',
  '16': 'calm', '17': 'elegant', '18': 'confident', '19': 'physics_face', '20': 'politics',
  '21': 'health_baby', '22': 'language_baby', '23': 'social_baby', '24': 'explore_baby', '25': 'art_baby',
  '26': 'planner', '27': 'research_expert', '28': 'communicator', '29': 'mentor_expert',
  '30': 'chemistry', '31': 'biology', '32': 'history', '33': 'geography',
  '34': 'chemistry', '35': 'biology', '36': 'history', '37': 'geography',
};

function hairBack(style, hair) {
  const cap = `
    <path d="M76 154 C72 65 112 34 160 34 C208 34 248 65 244 154 L226 154 C230 94 202 64 160 64 C118 64 90 94 94 154 Z" fill="url(#hair)"/>`;
  if (style === 'bun') {
    return `${cap}
      <circle cx="160" cy="36" r="27" fill="url(#hair)"/>
      <path d="M145 38 Q160 17 176 38" fill="none" stroke="${hair.light}" stroke-width="4" opacity=".45" stroke-linecap="round"/>`;
  }
  if (style === 'bob') {
    return `${cap}
      <path d="M82 118 C68 188 76 230 98 244 L119 226 C99 199 94 158 104 118 Z" fill="url(#hair)"/>
      <path d="M238 118 C252 188 244 230 222 244 L201 226 C221 199 226 158 216 118 Z" fill="url(#hair)"/>`;
  }
  if (style === 'long') {
    return `${cap}
      <path d="M80 116 C60 204 70 276 94 306 L122 276 C102 232 96 168 108 118 Z" fill="url(#hair)"/>
      <path d="M240 116 C260 204 250 276 226 306 L198 276 C218 232 224 168 212 118 Z" fill="url(#hair)"/>`;
  }
  if (style === 'ponytail') {
    return `${cap}
      <g transform="rotate(18 242 122)">
        <ellipse cx="242" cy="122" rx="27" ry="62" fill="url(#hair)"/>
        <ellipse cx="247" cy="114" rx="8" ry="34" fill="${hair.light}" opacity=".25"/>
      </g>`;
  }
  if (style === 'curly') {
    const curls = [
      [88, 96, 28], [70, 138, 25], [80, 180, 24], [232, 96, 28], [250, 138, 25], [240, 180, 24],
      [108, 55, 25], [140, 42, 25], [180, 42, 25], [212, 55, 25],
    ].map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#hair)"/>`).join('');
    return `${cap}${curls}`;
  }
  if (style === 'pixie') {
    return `${cap}
      <path d="M90 154 C85 204 96 228 108 238 L120 210 C105 186 100 166 102 148 Z" fill="url(#hair)"/>
      <path d="M230 154 C235 204 224 228 212 238 L200 210 C215 186 220 166 218 148 Z" fill="url(#hair)"/>`;
  }
  if (style === 'wavy') {
    return `${cap}
      <path d="M80 116 C66 178 76 226 100 250 L108 232 C92 206 90 162 104 116 Z" fill="url(#hair)"/>
      <path d="M240 116 C254 178 244 226 220 250 L212 232 C228 206 230 162 216 116 Z" fill="url(#hair)"/>`;
  }
  return cap;
}

function hairFront(style, hair) {
  if (style === 'bun') {
    return `<path d="M91 126 C96 72 124 48 160 48 C198 48 225 73 230 126 C214 108 197 96 180 91 C166 108 146 114 124 102 C111 108 100 116 91 126 Z" fill="url(#hair)"/>
      <path d="M96 118 C92 144 94 168 103 189" fill="none" stroke="url(#hair)" stroke-width="17" stroke-linecap="round"/>`;
  }
  if (style === 'curly') {
    return `<path d="M89 129 C92 70 124 47 160 47 C197 47 228 70 231 129 C220 113 207 100 192 94 C184 108 176 116 166 120 C157 108 148 101 137 98 C130 108 122 116 112 120 C102 120 95 124 89 129 Z" fill="url(#hair)"/>`;
  }
  if (style === 'pixie') {
    return `<path d="M91 126 C96 71 124 47 160 47 C197 47 225 72 230 126 C216 108 201 96 186 91 C169 106 150 108 132 98 C118 103 104 113 91 126 Z" fill="url(#hair)"/>
      <path d="M122 89 Q142 76 164 83 Q145 91 132 100 Z" fill="${hair.light}" opacity=".2"/>`;
  }
  if (style === 'long' || style === 'wavy') {
    return `<path d="M89 129 C93 69 124 45 160 45 C198 45 229 69 231 129 C218 112 204 99 189 94 C174 112 155 119 136 111 C125 103 113 106 103 117 C97 120 93 124 89 129 Z" fill="url(#hair)"/>
      <path d="M96 120 C89 151 91 183 101 208" fill="none" stroke="url(#hair)" stroke-width="18" stroke-linecap="round"/>
      <path d="M224 120 C231 151 229 183 219 208" fill="none" stroke="url(#hair)" stroke-width="18" stroke-linecap="round"/>`;
  }
  if (style === 'ponytail') {
    return `<path d="M90 127 C95 70 124 47 160 47 C198 47 226 72 230 127 C213 108 195 95 176 91 C160 108 140 112 120 101 C108 107 99 116 90 127 Z" fill="url(#hair)"/>
      <path d="M99 113 Q116 101 132 102" fill="none" stroke="${hair.light}" stroke-width="4" opacity=".35" stroke-linecap="round"/>`;
  }
  if (style === 'bob') {
    return `<path d="M89 128 C92 67 124 45 160 45 C197 45 228 70 231 128 C221 111 210 99 197 92 L190 111 L179 93 L170 114 L160 91 L149 113 L140 93 L130 108 C112 101 99 112 89 128 Z" fill="url(#hair)"/>`;
  }
  if (style === 'sidepart') {
    return `<path d="M90 127 C95 69 124 46 160 46 C198 46 227 71 230 127 C218 108 204 94 190 90 C176 94 160 102 146 112 C132 104 118 106 106 115 C99 119 94 123 90 127 Z" fill="url(#hair)"/>
      <path d="M104 111 Q128 96 150 98" fill="none" stroke="${hair.light}" stroke-width="4" opacity=".34" stroke-linecap="round"/>`;
  }
  return `<path d="M91 126 C96 71 125 47 160 47 C198 47 225 72 230 126 C213 107 196 93 176 90 C158 108 136 112 114 101 C105 107 97 116 91 126 Z" fill="url(#hair)"/>
    <path d="M103 108 Q127 94 150 96" fill="none" stroke="${hair.light}" stroke-width="4" opacity=".32" stroke-linecap="round"/>`;
}

function facePath(shape, rx, ry) {
  const cx = 160;
  const cy = 146;
  const left = cx - rx;
  const right = cx + rx;
  const chin = shape === 'square' ? rx * 0.98
    : shape === 'heart' ? rx * 0.22
      : shape === 'long' ? rx * 0.36
        : shape === 'round' ? rx * 0.8 : rx * 0.6;
  const bottom = shape === 'heart' ? cy + ry * 1.07 : shape === 'square' ? cy + ry * 0.95 : cy + ry;
  const shoulder = cy + ry * (shape === 'square' ? 0.72 : 0.56);
  return `<path d="M${left} ${cy - ry * 0.15}
    C${left} ${cy - ry * 0.9} ${cx - rx * 0.45} ${cy - ry} ${cx} ${cy - ry}
    C${cx + rx * 0.45} ${cy - ry} ${right} ${cy - ry * 0.9} ${right} ${cy - ry * 0.15}
    C${right} ${shoulder} ${cx + chin} ${bottom} ${cx} ${bottom}
    C${cx - chin} ${bottom} ${left} ${shoulder} ${left} ${cy - ry * 0.15} Z" fill="url(#skin)"/>`;
}

function eyeMarkup(cx, y, w, h, shape, iris, lid) {
  if (shape === 'round') {
    return `<ellipse cx="${cx}" cy="${y}" rx="${w / 2}" ry="${h / 2}" fill="#FFFDF8"/>
      <circle cx="${cx}" cy="${y + 1}" r="${iris}" fill="#3B2C27"/>
      <circle cx="${cx - 4}" cy="${y - 3}" r="${Math.max(2.8, iris * 0.36)}" fill="#fff"/>
      <circle cx="${cx + 3}" cy="${y + 5}" r="1.7" fill="#fff" opacity=".8"/>`;
  }
  const flat = shape === 'narrow' ? 0.72 : shape === 'gentle' ? 0.85 : 1;
  const eyeH = h * flat;
  return `<path d="M${cx - w / 2} ${y} Q${cx} ${y - eyeH * 0.9} ${cx + w / 2} ${y} Q${cx} ${y + eyeH * 0.7} ${cx - w / 2} ${y} Z" fill="#FFFDF8"/>
    <circle cx="${cx}" cy="${y + 1}" r="${iris}" fill="#3B2C27"/>
    <circle cx="${cx - 4}" cy="${y - 3}" r="${Math.max(2.7, iris * 0.36)}" fill="#fff"/>
    <circle cx="${cx + 3}" cy="${y + 5}" r="1.6" fill="#fff" opacity=".8"/>
    ${lid ? `<path d="M${cx - w / 2} ${y - 1} Q${cx} ${y - eyeH * 0.85} ${cx + w / 2} ${y - 1}" fill="none" stroke="#D2A58D" stroke-width="1.5" opacity=".55"/>` : ''}`;
}

function browMarkup(cx, y, kind, width, color) {
  if (kind === 'thin') {
    return `<path d="M${cx - 16} ${y} Q${cx} ${y - 7} ${cx + 16} ${y - 1}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity=".8"/>`;
  }
  if (kind === 'straight' || kind === 'thick') {
    return `<path d="M${cx - 17} ${y} Q${cx} ${y - 3} ${cx + 17} ${y}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
  }
  if (kind === 'angled') {
    return `<path d="M${cx - 16} ${y + 1} Q${cx} ${y - 5} ${cx + 16} ${y - 4}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
  }
  if (kind === 'raised') {
    return `<path d="M${cx - 16} ${y - 3} Q${cx} ${y - 9} ${cx + 15} ${y - 4}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity=".85"/>`;
  }
  return `<path d="M${cx - 16} ${y} Q${cx} ${y - 7} ${cx + 16} ${y}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity=".85"/>`;
}

function mouthMarkup(kind, y) {
  if (kind === 'grin') {
    return `<path d="M143 ${y} Q160 ${y + 15} 177 ${y}" fill="none" stroke="#B65C61" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M148 ${y + 1} Q160 ${y + 9} 172 ${y + 1}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/>`;
  }
  if (kind === 'open') {
    return `<path d="M146 ${y - 2} Q160 ${y + 16} 174 ${y - 2} Q160 ${y + 7} 146 ${y - 2} Z" fill="#B85C61"/>
      <path d="M152 ${y} Q160 ${y + 5} 168 ${y}" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" opacity=".7"/>`;
  }
  if (kind === 'smallOpen') {
    return `<ellipse cx="160" cy="${y + 3}" rx="9" ry="7" fill="#B85C61"/>
      <ellipse cx="160" cy="${y + 1}" rx="6" ry="3" fill="#fff" opacity=".65"/>`;
  }
  if (kind === 'soft') {
    return `<path d="M148 ${y - 1} Q160 ${y + 7} 172 ${y - 1}" fill="none" stroke="#B65C61" stroke-width="2.8" stroke-linecap="round"/>`;
  }
  if (kind === 'calm') {
    return `<path d="M150 ${y} Q160 ${y + 5} 170 ${y}" fill="none" stroke="#B65C61" stroke-width="2.6" stroke-linecap="round"/>`;
  }
  if (kind === 'smirk') {
    return `<path d="M148 ${y} Q160 ${y + 7} 174 ${y - 3}" fill="none" stroke="#B65C61" stroke-width="2.8" stroke-linecap="round"/>`;
  }
  if (kind === 'warm') {
    return `<path d="M146 ${y - 1} Q160 ${y + 10} 174 ${y - 1}" fill="none" stroke="#B65C61" stroke-width="3" stroke-linecap="round"/>`;
  }
  return `<path d="M145 ${y} Q160 ${y + 11} 175 ${y}" fill="none" stroke="#B65C61" stroke-width="3.1" stroke-linecap="round"/>`;
}

function face(profile, traits, skin, hair, theme) {
  const leftX = 160 - traits.gap;
  const rightX = 160 + traits.gap;
  const eyeY = profile.eyeY + (traits.eyeYOffset || 0);
  const eyeH = traits.eyeH;
  const iris = traits.iris;
  const noseY = eyeY + 20;
  const mouthY = noseY + 20;
  const nose = traits.nose === 'bridge'
    ? `<path d="M160 ${noseY - 5} V${noseY + 2} Q157 ${noseY + 5} 160 ${noseY + 6}" fill="none" stroke="${skin.shade}" stroke-width="2.2" stroke-linecap="round"/>
       <ellipse cx="160" cy="${noseY + 6}" rx="3.2" ry="2.2" fill="${skin.shade}" opacity=".7"/>`
    : traits.nose === 'button'
      ? `<ellipse cx="160" cy="${noseY + 2}" rx="5" ry="3.2" fill="${skin.shade}" opacity=".55"/>
         <ellipse cx="158" cy="${noseY + 1}" rx="1.5" ry="1" fill="#fff" opacity=".45"/>`
      : `<path d="M158 ${noseY + 2} Q160 ${noseY + 4} 162 ${noseY + 2}" fill="none" stroke="${skin.shade}" stroke-width="2.2" stroke-linecap="round" opacity=".75"/>`;
  return `
    <ellipse cx="${160 - profile.headRx * (traits.headScale || 1) - 2}" cy="156" rx="11" ry="17" fill="${skin.shade}"/>
    <ellipse cx="${160 + profile.headRx * (traits.headScale || 1) + 2}" cy="156" rx="11" ry="17" fill="${skin.shade}"/>
    ${facePath(traits.head, profile.headRx * (traits.headScale || 1), profile.headRy)}
    <ellipse cx="136" cy="104" rx="30" ry="17" fill="#fff" opacity=".22"/>
    ${eyeMarkup(leftX, eyeY, traits.eyeW, eyeH, traits.eye, iris, traits.lid)}
    ${eyeMarkup(rightX, eyeY, traits.eyeW, eyeH, traits.eye, iris, traits.lid)}
    ${browMarkup(leftX, eyeY - 19, traits.brow, traits.browW, hair.shade)}
    ${browMarkup(rightX, eyeY - 19, traits.brow, traits.browW, hair.shade)}
    ${nose}
    ${mouthMarkup(traits.mouth, mouthY)}
    <circle cx="104" cy="${mouthY - 10}" r="14" fill="${theme.accent}" opacity="${traits.blush}"/>
    <circle cx="216" cy="${mouthY - 10}" r="14" fill="${theme.accent}" opacity="${traits.blush}"/>
    ${traits.detail === 'dimple' ? `<path d="M137 ${mouthY + 1} q-4 -3 -7 0" fill="none" stroke="${skin.shade}" stroke-width="2" stroke-linecap="round" opacity=".6"/><path d="M183 ${mouthY + 1} q4 -3 7 0" fill="none" stroke="${skin.shade}" stroke-width="2" stroke-linecap="round" opacity=".6"/>` : ''}
    ${traits.detail === 'beautyMark' ? `<circle cx="218" cy="${eyeY + 9}" r="2.1" fill="#6B4A3A" opacity=".75"/>` : ''}
    ${traits.detail === 'freckles' ? `<g fill="${skin.shade}" opacity=".6"><circle cx="144" cy="${noseY + 8}" r="1.5"/><circle cx="151" cy="${noseY + 11}" r="1.3"/><circle cx="169" cy="${noseY + 11}" r="1.3"/><circle cx="176" cy="${noseY + 8}" r="1.5"/></g>` : ''}`;
}

function outfit(theme, skin, style, profile) {
  const { bodyRx, bodyRy, bodyY, neckY } = profile;
  const body = `<ellipse cx="160" cy="${bodyY}" rx="${bodyRx}" ry="${bodyRy}" fill="url(#outfit)" filter="url(#shadow)"/>`;
  const neck = `<rect x="143" y="${neckY}" width="34" height="54" rx="16" fill="${skin.shade}"/>`;
  if (style === 'overalls') {
    return `${neck}${body}
      <path d="M116 266 Q160 286 204 266 L196 248 Q160 262 124 248 Z" fill="#FFFDF8" opacity=".96"/>
      <path d="M126 256 L140 292 M194 256 L180 292" stroke="${theme.dark}" stroke-width="9" stroke-linecap="round" opacity=".9"/>
      <circle cx="140" cy="294" r="4" fill="${theme.accent}"/><circle cx="180" cy="294" r="4" fill="${theme.accent}"/>`;
  }
  if (style === 'pinafore') {
    return `${neck}${body}
      <path d="M112 268 Q160 292 208 268 L198 246 Q160 264 122 246 Z" fill="#FFFDF8" opacity=".96"/>
      <path d="M124 250 Q160 270 196 250" fill="none" stroke="${theme.accent}" stroke-width="4" opacity=".8"/>
      <circle cx="160" cy="282" r="5" fill="${theme.accent}"/>`;
  }
  if (style === 'tee') {
    return `${neck}${body}
      <path d="M118 262 Q160 282 202 262 L208 276 Q160 300 112 276 Z" fill="#FFFDF8" opacity=".94"/>
      <path d="M126 270 Q160 286 194 270" fill="none" stroke="${theme.accent}" stroke-width="4" opacity=".85"/>`;
  }
  if (style === 'cardigan') {
    return `${neck}${body}
      <path d="M120 250 L160 286 L200 250 L212 266 L160 308 L108 266 Z" fill="#FFFDF8" opacity=".96"/>
      <path d="M124 254 L160 286 L196 254" fill="none" stroke="${theme.accent}" stroke-width="5" opacity=".85"/>
      <circle cx="160" cy="298" r="4" fill="${theme.accent}"/>
      <circle cx="142" cy="280" r="2.4" fill="${theme.dark}" opacity=".5"/><circle cx="178" cy="280" r="2.4" fill="${theme.dark}" opacity=".5"/>`;
  }
  if (style === 'shirt') {
    return `${neck}${body}
      <path d="M118 252 L160 288 L202 252 L212 268 L160 308 L108 268 Z" fill="#FFFDF8" opacity=".97"/>
      <path d="M160 286 L150 302 L160 312 L170 302 Z" fill="${theme.accent}"/>
      <path d="M120 254 L160 288 L200 254" fill="none" stroke="${theme.dark}" stroke-width="3" opacity=".35"/>`;
  }
  if (style === 'blazer') {
    return `${neck}${body}
      <path d="M112 252 L160 292 L208 252 L222 272 L160 320 L98 272 Z" fill="${theme.dark}" opacity=".96"/>
      <path d="M120 250 L160 286 L200 250 L210 266 L160 306 L110 266 Z" fill="#FFFDF8" opacity=".97"/>
      <path d="M160 286 L152 300 L160 308 L168 300 Z" fill="${theme.accent}"/>
      <path d="M116 254 L158 292 M204 254 L162 292" stroke="#FFFFFF" stroke-width="3" opacity=".28"/>`;
  }
  if (style === 'labcoat') {
    return `${neck}
      <ellipse cx="160" cy="${bodyY}" rx="${bodyRx}" ry="${bodyRy}" fill="#FFFDF9" filter="url(#shadow)"/>
      <path d="M120 252 L160 292 L200 252 L210 270 L160 312 L110 270 Z" fill="url(#outfit)" opacity=".95"/>
      <path d="M118 254 L158 292 M202 254 L162 292" stroke="#D8E1E8" stroke-width="3"/>
      <rect x="188" y="276" width="26" height="18" rx="4" fill="none" stroke="${theme.main}" stroke-width="2" opacity=".65"/>`;
  }
  return `${neck}${body}
      <path d="M126 250 Q160 272 194 250 L202 268 Q160 290 118 268 Z" fill="#FFFDF8" opacity=".9"/>`;
}

function accessory(kind, theme) {
  if (kind === 'glassesRound') {
    return `
      <g fill="none" stroke="${theme.dark}" stroke-width="3" opacity=".92">
        <circle cx="128" cy="148" r="18"/>
        <circle cx="192" cy="148" r="18"/>
        <path d="M146 148 H174"/>
        <path d="M110 145 L88 139 M210 145 L232 139"/>
      </g>`;
  }
  if (kind === 'glasses') {
    return `
      <g fill="none" stroke="${theme.dark}" stroke-width="3.2" opacity=".92">
        <rect x="102" y="132" width="52" height="36" rx="16"/>
        <rect x="166" y="132" width="52" height="36" rx="16"/>
        <path d="M154 148 H166"/>
        <path d="M102 145 L88 139 M218 145 L232 139"/>
      </g>`;
  }
  if (kind === 'headphones') {
    return `
      <path d="M80 152 Q80 56 160 56 Q240 56 240 152" fill="none" stroke="${theme.dark}" stroke-width="10" stroke-linecap="round"/>
      <rect x="66" y="136" width="27" height="48" rx="13" fill="${theme.main}"/>
      <rect x="227" y="136" width="27" height="48" rx="13" fill="${theme.main}"/>`;
  }
  if (kind === 'headset') {
    return `
      <path d="M80 152 Q80 56 160 56 Q240 56 240 152" fill="none" stroke="${theme.dark}" stroke-width="10" stroke-linecap="round"/>
      <rect x="66" y="136" width="27" height="48" rx="13" fill="${theme.main}"/>
      <rect x="227" y="136" width="27" height="48" rx="13" fill="${theme.main}"/>
      <path d="M240 178 Q240 218 215 224" fill="none" stroke="${theme.dark}" stroke-width="4" stroke-linecap="round"/>
      <circle cx="212" cy="225" r="6" fill="${theme.accent}"/>`;
  }
  if (kind === 'scarf') {
    return `
      <path d="M112 238 Q160 264 208 238 L218 260 Q160 290 102 260 Z" fill="${theme.accent}"/>
      <path d="M112 238 Q160 258 208 238" fill="none" stroke="#FFFDF8" stroke-width="4" opacity=".8"/>
      <path d="M194 254 L222 306 L198 310 L176 264 Z" fill="${theme.dark}"/>`;
  }
  if (kind === 'bow') {
    return `
      <g transform="translate(222 78) rotate(12)">
        <path d="M0 0 Q-30 -18 -34 4 Q-30 24 0 10 Z" fill="${theme.accent}"/>
        <path d="M0 0 Q30 -18 34 4 Q30 24 0 10 Z" fill="${theme.accent}"/>
        <circle cx="0" cy="5" r="7" fill="#FFF7E7"/>
      </g>`;
  }
  if (kind === 'hairclip') {
    return `
      <g transform="translate(219 75) rotate(14)">
        <path d="M0 -14 L5 -4 L16 -3 L7 4 L10 15 L0 9 L-10 15 L-7 4 L-16 -3 L-5 -4 Z" fill="${theme.accent}"/>
      </g>`;
  }
  if (kind === 'headband') {
    return `
      <path d="M91 123 Q160 76 229 123" fill="none" stroke="${theme.accent}" stroke-width="8" stroke-linecap="round"/>
      <circle cx="224" cy="112" r="9" fill="${theme.accent}"/>`;
  }
  if (kind === 'beret') {
    return `
      <g transform="rotate(-8 160 80)">
        <ellipse cx="160" cy="80" rx="58" ry="25" fill="${theme.main}"/>
        <path d="M150 60 Q160 46 171 60" stroke="${theme.dark}" stroke-width="4" fill="none" stroke-linecap="round"/>
      </g>`;
  }
  if (kind === 'magnifier') {
    return `
      <g transform="translate(242 220) rotate(18)">
        <circle cx="0" cy="0" r="24" fill="#DDF6F4" fill-opacity=".55" stroke="${theme.dark}" stroke-width="7"/>
        <circle cx="0" cy="0" r="17" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>
        <rect x="16" y="16" width="12" height="34" rx="6" fill="${theme.dark}" transform="rotate(-45)"/>
      </g>`;
  }
  if (kind === 'book') {
    return `
      <g transform="translate(66 244) rotate(-8)">
        <rect x="0" y="0" width="56" height="42" rx="7" fill="${theme.accent}"/>
        <path d="M8 9 H48 M8 18 H44 M8 27 H38" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".85"/>
      </g>`;
  }
  if (kind === 'heart') {
    return `
      <path d="M71 242 C71 221 100 214 108 234 C116 214 145 221 145 242 C145 262 108 280 108 280 C108 280 71 262 71 242 Z"
        fill="${theme.accent}" opacity=".95"/>`;
  }
  if (kind === 'leaf') {
    return `
      <path d="M73 260 Q90 220 133 227 Q125 268 73 260 Z" fill="${theme.accent}"/>
      <path d="M84 256 Q103 241 126 233" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".8"/>`;
  }
  if (kind === 'speech') {
    return `
      <g transform="translate(232 104)">
        <rect x="0" y="0" width="52" height="38" rx="16" fill="#fff" stroke="${theme.main}" stroke-width="3"/>
        <path d="M14 37 L8 50 L28 39" fill="#fff" stroke="${theme.main}" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="16" cy="19" r="3" fill="${theme.main}"/>
        <circle cx="26" cy="19" r="3" fill="${theme.main}"/>
        <circle cx="36" cy="19" r="3" fill="${theme.main}"/>
      </g>`;
  }
  if (kind === 'star') {
    return `
      <g transform="translate(244 94)">
        <path d="M0 -26 L8 -8 L27 -5 L13 8 L17 27 L0 17 L-17 27 L-13 8 L-27 -5 L-8 -8 Z"
          fill="${theme.accent}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
      </g>`;
  }
  return '';
}

function emblem(kind, theme) {
  if (kind === 'plus') {
    return `<rect x="151" y="276" width="18" height="6" rx="3" fill="#fff" opacity=".9"/><rect x="157" y="270" width="6" height="18" rx="3" fill="#fff" opacity=".9"/>`;
  }
  if (kind === 'book') {
    return `<path d="M145 272 H175 V288 H145 Z" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M160 272 V288" stroke="#fff" stroke-width="2.5"/>`;
  }
  if (kind === 'globe') {
    return `<circle cx="160" cy="280" r="9" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M151 280 H169 M160 271 Q153 280 160 289 M160 271 Q167 280 160 289" stroke="#fff" stroke-width="2" fill="none"/>`;
  }
  if (kind === 'flask') {
    return `<path d="M154 272 H166 M157 272 V278 L150 288 H170 L163 278 V272" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>`;
  }
  if (kind === 'heart') {
    return `<path d="M160 289 C160 289 148 280 148 274 C148 270 151 268 154 268 C157 268 159 270 160 272 C161 270 163 268 166 268 C169 268 172 270 172 274 C172 280 160 289 160 289 Z" fill="#fff" opacity=".9"/>`;
  }
  if (kind === 'atom') {
    return `<g fill="none" stroke="#fff" stroke-width="2.2"><circle cx="160" cy="280" r="5"/><ellipse cx="160" cy="280" rx="16" ry="7" transform="rotate(-28 160 280)"/><ellipse cx="160" cy="280" rx="16" ry="7" transform="rotate(28 160 280)"/></g>`;
  }
  if (kind === 'leaf') {
    return `<path d="M160 292 C145 282 146 266 160 260 C174 266 175 282 160 292 Z" fill="#fff" opacity=".9"/><path d="M160 264 V287" stroke="${theme.dark}" stroke-width="1.5" opacity=".45"/>`;
  }
  if (kind === 'scroll') {
    return `<path d="M147 267 H173 V289 H147 Z" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M144 267 H176 M144 289 H176" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M153 275 H167 M153 281 H164" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`;
  }
  if (kind === 'scale') {
    return `<path d="M160 264 V290 M145 290 H175" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M147 269 H173 M147 269 L140 282 H154 Z M173 269 L166 282 H180 Z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>`;
  }
  if (kind === 'clipboard') {
    return `<rect x="149" y="270" width="22" height="24" rx="4" fill="none" stroke="#fff" stroke-width="2.4"/><rect x="155" y="267" width="10" height="5" rx="2" fill="#fff"/><path d="M154 278 H166 M154 284 H162" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;
  }
  return '';
}

function avatar({ theme, skin, hair, profile, traits, hairStyle, outfitStyle, accessoryKind, emblemKind, label }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" role="img" aria-label="${label}">
  <defs>
    <radialGradient id="skin" cx="38%" cy="28%" r="82%">
      <stop offset="0" stop-color="${skin.light}"/>
      <stop offset=".56" stop-color="${skin.base}"/>
      <stop offset="1" stop-color="${skin.shade}"/>
    </radialGradient>
    <linearGradient id="hair" x1="0" y1="0" x2=".7" y2="1">
      <stop offset="0" stop-color="${hair.light}"/>
      <stop offset=".35" stop-color="${hair.base}"/>
      <stop offset="1" stop-color="${hair.shade}"/>
    </linearGradient>
    <radialGradient id="bg" cx="34%" cy="20%" r="90%">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset=".58" stop-color="${theme.bg}"/>
      <stop offset="1" stop-color="${theme.light}"/>
    </radialGradient>
    <linearGradient id="outfit" x1="0" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="${theme.main}"/>
      <stop offset="1" stop-color="${theme.dark}"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="8" stdDeviation="9" flood-color="${theme.dark}" flood-opacity=".2"/>
    </filter>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="9"/>
    </filter>
  </defs>
  <rect width="320" height="320" fill="url(#bg)"/>
  <circle cx="56" cy="55" r="44" fill="${theme.main}" opacity=".08"/>
  <circle cx="274" cy="86" r="60" fill="${theme.accent}" opacity=".12"/>
  <circle cx="270" cy="270" r="42" fill="${theme.main}" opacity=".08"/>
  <ellipse cx="160" cy="308" rx="92" ry="17" fill="${theme.dark}" opacity=".12" filter="url(#soft)"/>
  ${hairBack(hairStyle, hair)}
  ${outfit(theme, skin, outfitStyle, profile)}
  ${face(profile, traits, skin, hair, theme)}
  ${hairFront(hairStyle, hair)}
  ${accessory(accessoryKind, theme)}
  ${emblem(emblemKind, theme)}
</svg>
`.replace(/[ \t]+$/gm, '');
}

const FACE_DETAIL = {
  sunny: 'dimple', gentle: 'beautyMark', curious: 'freckles', warm: 'dimple',
  friendly: 'dimple', artsy: 'freckles', elegant: 'beautyMark', confident: 'beautyMark',
  health_baby: 'dimple', art_baby: 'freckles', communicator: 'beautyMark', mentor_expert: 'dimple',
};

const SPECS = [
  ['01', '数学低年级', 'math', 'primary_low', 'short', 0, 0, 'pinafore', 'hairclip', 'plus'],
  ['02', '语文低年级', 'chinese', 'primary_low', 'bob', 1, 0, 'pinafore', 'bow', 'book'],
  ['03', '英语低年级', 'english', 'primary_low', 'ponytail', 1, 1, 'tee', 'headband', 'globe'],
  ['04', '科学低年级', 'science', 'primary_low', 'curly', 0, 0, 'tee', '', 'flask'],
  ['05', '道法低年级', 'moral', 'primary_low', 'short', 2, 1, 'pinafore', '', 'heart'],
  ['06', '数学中高年级', 'math', 'primary_high', 'sidepart', 0, 0, 'cardigan', 'glasses', 'plus'],
  ['07', '语文中高年级', 'chinese', 'primary_high', 'bob', 1, 1, 'cardigan', '', 'book'],
  ['08', '英语中高年级', 'english', 'primary_high', 'short', 0, 2, 'cardigan', '', 'globe'],
  ['09', '科学中高年级', 'science', 'primary_high', 'ponytail', 1, 0, 'labcoat', 'glassesRound', 'flask'],
  ['10', '道法中高年级', 'moral', 'primary_high', 'sidepart', 1, 1, 'cardigan', '', 'heart'],
  ['11', '数学初中', 'math', 'junior', 'sidepart', 0, 0, 'shirt', 'glasses', 'plus'],
  ['12', '语文初中', 'chinese', 'junior', 'long', 1, 0, 'cardigan', '', 'book'],
  ['13', '英语初中', 'english', 'junior', 'short', 0, 2, 'shirt', 'headphones', 'globe'],
  ['14', '物理初中', 'physics', 'junior', 'ponytail', 1, 1, 'labcoat', 'glassesRound', 'atom'],
  ['15', '道法初中', 'moral', 'junior', 'short', 0, 0, 'shirt', '', 'heart'],
  ['16', '数学高中', 'math', 'senior', 'sidepart', 0, 0, 'blazer', '', 'plus'],
  ['17', '语文高中', 'chinese', 'senior', 'bun', 1, 1, 'blazer', 'scarf', 'book'],
  ['18', '英语高中', 'english', 'senior', 'long', 0, 0, 'blazer', '', 'globe'],
  ['19', '物理高中', 'physics', 'senior', 'short', 1, 2, 'blazer', 'glassesRound', 'atom'],
  ['20', '思想政治高中', 'politics', 'senior', 'short', 2, 0, 'blazer', '', 'scale'],
  ['21', '健康', 'health', 'pre_k', 'bun', 0, 0, 'overalls', 'leaf', 'heart'],
  ['22', '语言', 'language', 'pre_k', 'bob', 1, 1, 'pinafore', 'book', 'book'],
  ['23', '社会', 'social', 'pre_k', 'short', 0, 0, 'overalls', 'heart', 'heart'],
  ['24', '科学探究', 'explore', 'pre_k', 'curly', 1, 0, 'pinafore', 'magnifier', 'flask'],
  ['25', '艺术', 'art', 'pre_k', 'bob', 2, 1, 'pinafore', 'beret', 'heart'],
  ['26', '学习规划师', 'planner', 'expert', 'sidepart', 0, 0, 'blazer', 'glasses', 'clipboard'],
  ['27', '研究助手', 'researcher', 'expert', 'bun', 1, 0, 'blazer', 'magnifier', 'flask'],
  ['28', '沟通教练', 'communicator', 'expert', 'long', 0, 1, 'blazer', 'headset', 'heart'],
  ['29', '成长伙伴', 'mentor', 'expert', 'short', 2, 0, 'cardigan', 'star', 'heart'],
  ['30', '化学初中', 'chemistry', 'junior', 'ponytail', 2, 2, 'labcoat', 'glassesRound', 'flask'],
  ['31', '生物初中', 'biology', 'junior', 'short', 1, 1, 'cardigan', '', 'leaf'],
  ['32', '历史初中', 'history', 'junior', 'bob', 0, 1, 'cardigan', '', 'scroll'],
  ['33', '地理初中', 'geography', 'junior', 'short', 1, 2, 'shirt', '', 'globe'],
  ['34', '化学高中', 'chemistry', 'senior', 'short', 0, 0, 'blazer', 'glassesRound', 'flask'],
  ['35', '生物高中', 'biology', 'senior', 'bun', 1, 1, 'blazer', '', 'leaf'],
  ['36', '历史高中', 'history', 'senior', 'long', 0, 2, 'blazer', '', 'scroll'],
  ['37', '地理高中', 'geography', 'senior', 'sidepart', 2, 0, 'blazer', '', 'globe'],
];

for (const [file, label, themeKey, stageKey, hairStyle, skinIndex, hairIndex, outfitStyle, accessoryKind, emblemKind] of SPECS) {
  fs.writeFileSync(
    path.join(OUT, `${file}.svg`),
    avatar({
      theme: themeFor(themeKey, stageKey), skin: SKIN[skinIndex], hair: HAIR[hairIndex],
      profile: STAGES[stageKey], traits: { ...FACE_TRAITS[FACE_BY_FILE[file]], detail: FACE_DETAIL[FACE_BY_FILE[file]] }, hairStyle, outfitStyle, accessoryKind, emblemKind,
      label: `${label} AI 老师`,
    }),
  );
}
fs.writeFileSync(path.join(OUT, 'README.txt'), `These are original Chinese virtual-human avatars generated by
scripts/generate-ai-avatars.mjs.

No real person, photo, or synthetic face dataset is used. The avatars are
stylized SVG illustrations for the built-in AI teachers and education experts.
They are grouped by stage and subject temperament:
01-05 primary low, 06-10 primary high, 11-15 junior core, 16-20 senior core,
21-25 preschool, 26-29 education experts, 30-33 additional junior subjects,
34-37 additional senior subjects.
`);
console.log(`generated ${SPECS.length} avatars in ${OUT}`);
