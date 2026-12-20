// A small JSON Schema (2020-12 subset) validator, enough for contract/*.schema.json — so the kit has no dependencies.
// Supported: $ref (local "#/…"), type, enum, const, pattern, required, properties, additionalProperties,
// propertyNames, items, minItems, maxItems, uniqueItems, minLength, maxLength, minimum, maximum, oneOf, anyOf,
// allOf, if/then/else, not. Unknown keywords are ignored. validate(schema, data[, '#/$defs/x']) → string[] (empty = valid).
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t || (t === 'object' && typeOf(v) === 'object'));
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function validate(rootSchema, data, at = null) {
  const errs = [];
  const resolve = (ref) => {
    if (!ref.startsWith('#')) throw new Error('only local $ref: ' + ref);
    return ref
      .slice(1)
      .split('/')
      .filter(Boolean)
      .reduce((o, k) => o[k.replace(/~1/g, '/').replace(/~0/g, '~')], rootSchema);
  };
  function check(s, v, path, out) {
    if (s === true || s === undefined) return;
    if (s === false) return out.push(`${path}: not allowed`);
    if (s.$ref) check(resolve(s.$ref), v, path, out);
    if (s.type) {
      const ts = Array.isArray(s.type) ? s.type : [s.type];
      if (!ts.some((t) => isType(v, t))) return out.push(`${path}: expected ${ts.join('|')}, got ${typeOf(v)}`);
    }
    if (s.const !== undefined && !deepEq(s.const, v)) out.push(`${path}: must be ${JSON.stringify(s.const)}`);
    if (s.enum && !s.enum.some((e) => deepEq(e, v))) out.push(`${path}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(v)})`);
    if (typeof v === 'string') {
      if (s.minLength != null && [...v].length < s.minLength) out.push(`${path}: shorter than ${s.minLength}`);
      if (s.maxLength != null && [...v].length > s.maxLength) out.push(`${path}: longer than ${s.maxLength}`);
      if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) out.push(`${path}: ${JSON.stringify(v)} does not match ${s.pattern}`);
    }
    if (typeof v === 'number') {
      if (s.minimum != null && v < s.minimum) out.push(`${path}: below ${s.minimum}`);
      if (s.maximum != null && v > s.maximum) out.push(`${path}: above ${s.maximum}`);
    }
    if (Array.isArray(v)) {
      if (s.minItems != null && v.length < s.minItems) out.push(`${path}: fewer than ${s.minItems} items`);
      if (s.maxItems != null && v.length > s.maxItems) out.push(`${path}: more than ${s.maxItems} items`);
      if (s.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) out.push(`${path}: items are not unique`);
      if (s.items) v.forEach((x, i) => check(s.items, x, `${path}[${i}]`, out));
    }
    if (typeOf(v) === 'object') {
      for (const k of s.required || []) if (!(k in v)) out.push(`${path}: missing "${k}"`);
      const props = s.properties || {};
      for (const [k, x] of Object.entries(v)) {
        if (s.propertyNames) check(s.propertyNames, k, `${path}{${k}}`, out);
        if (k in props) check(props[k], x, `${path}.${k}`, out);
        else if (s.additionalProperties === false) out.push(`${path}: unknown key "${k}"`);
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(s.additionalProperties, x, `${path}.${k}`, out);
      }
    }
    if (s.allOf) for (const sub of s.allOf) check(sub, v, path, out);
    if (s.anyOf && !s.anyOf.some((sub) => ok(sub, v))) out.push(`${path}: matches none of anyOf`);
    if (s.oneOf && s.oneOf.filter((sub) => ok(sub, v)).length !== 1) out.push(`${path}: must match exactly one of oneOf`);
    if (s.not && ok(s.not, v)) out.push(`${path}: matches a forbidden form`);
    if (s.if) {
      if (ok(s.if, v)) s.then && check(s.then, v, path, out);
      else s.else && check(s.else, v, path, out);
    }
  }
  const ok = (s, v) => {
    const o = [];
    check(s, v, '', o);
    return o.length === 0;
  };
  check(at ? { $ref: at } : rootSchema, data, '$', errs);
  return errs;
}
