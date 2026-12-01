// Port of dm_control.utils.rewards (tolerance + sigmoids) and the two
// Meta-World reward helpers that use the same idea.

const DEFAULT_VALUE_AT_MARGIN = 0.1;

function sigmoid(x, valueAt1, kind) {
  switch (kind) {
    case 'gaussian': {
      const scale = Math.sqrt(-2 * Math.log(valueAt1));
      return Math.exp(-0.5 * (x * scale) ** 2);
    }
    case 'hyperbolic': {
      const scale = Math.acosh(1 / valueAt1);
      return 1 / Math.cosh(x * scale);
    }
    case 'long_tail': {
      const scale = Math.sqrt(1 / valueAt1 - 1);
      return 1 / ((x * scale) ** 2 + 1);
    }
    case 'reciprocal': {
      const scale = 1 / valueAt1 - 1;
      return 1 / (Math.abs(x) * scale + 1);
    }
    case 'cosine': {
      const scale = Math.acos(2 * valueAt1 - 1) / Math.PI;
      const sx = x * scale;
      return Math.abs(sx) < 1 ? (1 + Math.cos(Math.PI * sx)) / 2 : 0;
    }
    case 'linear': {
      const scale = 1 - valueAt1;
      const sx = x * scale;
      return Math.abs(sx) < 1 ? 1 - sx : 0;
    }
    case 'quadratic': {
      const scale = Math.sqrt(1 - valueAt1);
      const sx = x * scale;
      return Math.abs(sx) < 1 ? 1 - sx * sx : 0;
    }
    case 'tanh_squared': {
      const scale = Math.atanh(Math.sqrt(1 - valueAt1));
      return 1 - Math.tanh(x * scale) ** 2;
    }
    default:
      throw new Error(`Unknown sigmoid ${kind}`);
  }
}

/**
 * dm_control rewards.tolerance for a scalar x.
 * @param {number} x
 * @param {{bounds?:[number,number], margin?:number, sigmoid?:string, valueAtMargin?:number}} o
 */
export function tolerance(x, o = {}) {
  const [lower, upper] = o.bounds ?? [0, 0];
  const margin = o.margin ?? 0;
  const kind = o.sigmoid ?? 'gaussian';
  const vam = o.valueAtMargin ?? DEFAULT_VALUE_AT_MARGIN;
  const inBounds = lower <= x && x <= upper;
  if (margin === 0) return inBounds ? 1 : 0;
  if (inBounds) return 1;
  const d = (x < lower ? lower - x : x - upper) / margin;
  return sigmoid(d, vam, kind);
}

/** Meta-World's hamacher product (t-norm) of two values in [0,1]. */
export function hamacherProduct(a, b) {
  const denom = a + b - a * b;
  return denom > 0 ? (a * b) / denom : 0;
}
