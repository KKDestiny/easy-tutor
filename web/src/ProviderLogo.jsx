import {
  alibaba,
  anthropic,
  deepseek,
  minimax,
  moonshotai,
  openai,
  opencode,
  openrouter,
  siliconflow,
  volcengine,
  xai,
  xiaomi,
  zai,
  zhipuai,
} from './assets/brands/providers/index.js';
import zaiPng from './assets/brands/providers/zai.png';
import { IconSparkles } from './icons.jsx';

const WHITE = '#FFFFFF';

const fitSvg = (svg) => String(svg)
  .replace(/<svg([^>]*)\swidth="[^"]*"\s*height="[^"]*"/, '<svg$1')
  .replace(/<svg/, '<svg width="100%" height="100%" preserveAspectRatio="xMidYMid meet"');

const LOGOS = {
  deepseek: { svg: deepseek, color: '#4D6BFE' },
  'bigmodel-coding-plan': { svg: zhipuai, color: '#3859FF' },
  'bigmodel-api': { svg: zhipuai, color: '#3859FF' },
  bigmodel: { svg: zhipuai, color: '#3859FF' },
  zhipu: { svg: zhipuai, color: '#3859FF' },
  'zai-coding-plan': { img: zaiPng },
  'zai-api': { img: zaiPng },
  zai: { img: zaiPng },
  kimi: { svg: moonshotai, color: '#111111' },
  minimax: { svg: minimax, color: '#111111' },
  'aliyun-cn': { svg: alibaba, color: '#FF6A00' },
  'aliyun-intl': { svg: alibaba, color: '#FF6A00' },
  aliyun: { svg: alibaba, color: '#FF6A00' },
  qwen: { svg: alibaba, color: '#FF6A00' },
  'xiaomi-mimo': { svg: xiaomi, color: '#FF6900' },
  xiaomi: { svg: xiaomi, color: '#FF6900' },
  openai: { svg: openai, color: '#0D0D0D' },
  anthropic: { svg: anthropic, color: '#D97757' },
  xai: { svg: xai, color: '#111111' },
  openrouter: { svg: openrouter, color: '#61106E' },
  'opencode-go-chat': { svg: opencode, color: '#111111' },
  'opencode-go-anthropic': { svg: opencode, color: '#111111' },
  'opencode-go-responses': { svg: opencode, color: '#111111' },
  'opencode-zen-chat': { svg: opencode, color: '#111111' },
  'opencode-zen-anthropic': { svg: opencode, color: '#111111' },
  'opencode-zen-responses': { svg: opencode, color: '#111111' },
  opencode: { svg: opencode, color: '#111111' },
  volcengine: { svg: volcengine, color: '#1664FF' },
  siliconflow: { svg: siliconflow, color: '#0F6BFF' },
};

const RULES = [
  ['opencode', 'opencode'],
  ['bigmodel', 'bigmodel-api'],
  ['z.ai', 'zai-api'],
  ['zai', 'zai-api'],
  ['zhipu', 'zhipu'],
  ['glm', 'bigmodel-api'],
  ['deepseek', 'deepseek'],
  ['moonshot', 'kimi'],
  ['kimi', 'kimi'],
  ['minimax', 'minimax'],
  ['dashscope', 'aliyun-cn'],
  ['aliyun', 'aliyun-cn'],
  ['bailian', 'aliyun-cn'],
  ['qwen', 'aliyun-cn'],
  ['xiaomimimo', 'xiaomi-mimo'],
  ['mimo', 'xiaomi-mimo'],
  ['openrouter', 'openrouter'],
  ['anthropic', 'anthropic'],
  ['claude', 'anthropic'],
  ['openai', 'openai'],
  ['gpt', 'openai'],
  ['x.ai', 'xai'],
  ['grok', 'xai'],
  ['volces', 'volcengine'],
  ['doubao', 'volcengine'],
  ['siliconflow', 'siliconflow'],
];

function resolveKey(provider) {
  const direct = provider?.presetKey || provider?.key;
  if (direct && LOGOS[direct]) return direct;
  const hay = `${direct || ''} ${provider?.name || ''} ${provider?.baseUrl || ''}`.toLowerCase();
  for (const [needle, key] of RULES) if (hay.includes(needle)) return key;
  return '';
}

/** 统一尺寸的供应商品牌图标;不认识时显示星形占位。 */
export default function ProviderLogo({ provider, size = 30 }) {
  const logo = LOGOS[resolveKey(provider)];
  return (
    <span
      className="brand-logo"
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(5, Math.round(size * 0.26)),
        padding: logo?.img ? Math.round(size * 0.1) : Math.round(size * 0.17),
        background: logo ? WHITE : 'var(--pen-tint)',
      }}
      aria-hidden="true"
    >
      {logo?.img ? (
        <img src={logo.img} alt="" />
      ) : logo?.svg ? (
        <span className="brand-logo-svg" style={{ color: logo.color }} dangerouslySetInnerHTML={{ __html: fitSvg(logo.svg) }} />
      ) : (
        <span className="brand-logo-fallback"><IconSparkles size={Math.round(size * 0.52)} /></span>
      )}
    </span>
  );
}
