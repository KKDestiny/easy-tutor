/**
 * SPDX-License-Identifier: Apache-2.0
 * GeoGebra applet loader and command runner.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Sources: web/components/Geogebra.tsx, web/lib/geogebra-commands.ts
 */

const GGB_SCRIPT_SRC = 'https://www.geogebra.org/apps/deployggb.js';
let ggbLoader = null;

export function loadGeoGebraScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('window unavailable'));
  if (window.GGBApplet) return Promise.resolve();
  if (ggbLoader) return ggbLoader;
  ggbLoader = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GGB_SCRIPT_SRC}"]`);
    if (existing) {
      if (window.GGBApplet) { resolve(); return; }
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => { ggbLoader = null; reject(new Error('GeoGebra 脚本加载失败')); });
      return;
    }
    const script = document.createElement('script');
    script.src = GGB_SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { ggbLoader = null; reject(new Error('GeoGebra 脚本加载失败')); };
    document.head.appendChild(script);
  });
  return ggbLoader;
}

export function parseGeoGebraCommands(raw) {
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

const INTEGER_STYLES = {
  setlinestyle: { setter: 'setLineStyle', min: 0, max: 4 },
  setpointsize: { setter: 'setPointSize', min: 1, max: 9 },
  setlabelmode: { setter: 'setLabelStyle', min: 0, max: 9 },
};

/** Styling commands have no algebra result; apply their documented API form. */
export function runGeoGebraCommand(api, command) {
  const call = String(command || '').replace(/^([A-Za-z]+)\s*\[([^[\]]*)\]$/, '$1($2)');
  // Cosmetic opacity command that GeoGebra's evalCommand does not implement;
  // skipping it is better than letting the applet pop an error dialog.
  if (/^SetFilling\s*\(/i.test(call)) return true;
  const thickness = call.match(/^SetLineThickness\(\s*([^,()]+)\s*,\s*(-?\d+)\s*\)$/i);
  if (thickness) {
    const value = Number(thickness[2]);
    const object = thickness[1].trim();
    if (value === -1 || (value >= 1 && value <= 13)) {
      if (!api.setLineThickness) return true;
      if (api.exists && !api.exists(object)) return false;
      api.setLineThickness(object, value);
      return true;
    }
  }
  const color = call.match(/^SetColou?r\(\s*([^,()]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i);
  if (color) {
    const rgb = color.slice(2).map(Number);
    const object = color[1].trim();
    if (rgb.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
      if (!api.setColor) return true;
      if (api.exists && !api.exists(object)) return false;
      api.setColor(object, Math.round(rgb[0] * 255), Math.round(rgb[1] * 255), Math.round(rgb[2] * 255));
      return true;
    }
  }
  const integerStyle = call.match(/^(SetLineStyle|SetPointSize|SetLabelMode)\(\s*([^,()]+)\s*,\s*(-?\d+)\s*\)$/i);
  if (integerStyle) {
    const [, name, object, raw] = integerStyle;
    const style = INTEGER_STYLES[name.toLowerCase()];
    const setter = api[style.setter];
    const value = Number(raw);
    if (!setter) return true;
    if ((api.exists && !api.exists(object)) || value < style.min || value > style.max) return false;
    setter.call(api, object, value);
    return true;
  }
  const visibility = call.match(/^(SetLabelVisible|SetVisibleInView)\(\s*([^,()]+)\s*,\s*(?:(1)\s*,\s*)?(true|false)\s*\)$/i);
  if (visibility) {
    const [, name, object, view, flag] = visibility;
    const label = name.toLowerCase() === 'setlabelvisible';
    const setter = label ? api.setLabelVisible : api.setVisible;
    if (!setter) return true;
    if (label === Boolean(view) || (api.exists && !api.exists(object))) return false;
    setter.call(api, object, String(flag).toLowerCase() === 'true');
    return true;
  }
  return api.evalCommand(command);
}
