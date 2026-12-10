import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('../../app/styles/next-tokens.css');
const dashboard = read('../../app/(student)/dashboard/Dashboard.module.css');
const actionLink = read('../ui/ActionLink.module.css');

function property(css, selector, name) {
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = css.match(new RegExp('(?:^|\\n)' + escape(selector) + '\\s*\\{([^}]+)\\}'))?.[1];
  const value = rule?.match(new RegExp('(?:^|;)\\s*' + escape(name) + '\\s*:\\s*([^;]+)'))?.[1]?.trim();
  assert.ok(value, `${selector} must define ${name}`);
  return value;
}

function rgb(value) {
  const token = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  const hex = (token ? tokens.match(new RegExp(token + '\\s*:\\s*(#[0-9a-f]{6})\\s*;', 'i'))?.[1] : value);
  assert.match(hex ?? '', /^#[0-9a-f]{6}$/i, `Expected a color token for ${value}`);
  return hex.slice(1).match(/../g).map((pair) => parseInt(pair, 16) / 255);
}

function background(css, selector, underneath) {
  const style = property(css, selector, 'background');
  const tint = style.match(/^color-mix\(in srgb, (var\(--[\w-]+\)) (\d+)%, transparent\)$/);
  if (style === 'transparent') return underneath;
  if (!tint) return rgb(style);
  const alpha = Number(tint[2]) / 100;
  return rgb(tint[1]).map((channel, i) => channel * alpha + underneath[i] * (1 - alpha));
}

function luminance(color) {
  const linear = color.map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function check(foreground, surface, threshold, label) {
  const a = luminance(foreground);
  const b = luminance(surface);
  const actual = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(actual >= threshold, `${label}: ${actual.toFixed(2)}:1 should reach ${threshold}:1`);
}

const surface = background(dashboard, '.nextUp');
const panel = background(dashboard, '.nextUpSide', surface);
const labelColor = (css, className) => rgb(property(css, className, 'color'));

test('Next Up keeps normal-text contrast on the card and its translucent surfaces', () => {
  for (const [selector, bg] of [
    ['.nextUpMeta', surface],
    ['.nextUpOverdue', background(dashboard, '.nextUpOverdue', surface)],
    ['.weekMeta', panel],
    ['.nextUpGhost:hover', background(dashboard, '.nextUpGhost:hover', surface)],
    ['.nextUpError', surface],
  ]) {
    check(labelColor(dashboard, selector), bg, 4.5, selector);
  }
});

test('Full plan stays readable at rest, on hover, and with keyboard focus', () => {
  for (const selector of ['.pill.pill', '.pill.pill:hover']) {
    check(labelColor(actionLink, selector), background(actionLink, selector, panel), 4.5, selector);
  }
  const ring = rgb(property(dashboard, '.weekRow a:focus-visible', 'outline-color'));
  check(ring, panel, 3, 'Full plan focus ring');
});
