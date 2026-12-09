// Minimal JSON-schema validation for tool inputs (object/string/number/integer/boolean/array/enum).
// Model output is untrusted: every tool input is validated here before anything runs.
function validate(schema, value, at = 'input') {
  const errors = [];
  const check = (s, v, p) => {
    if (s.enum && !s.enum.includes(v)) { errors.push(`${p}: must be one of ${s.enum.join(', ')}`); return; }
    switch (s.type) {
      case 'object': {
        if (!v || typeof v !== 'object' || Array.isArray(v)) { errors.push(`${p}: must be an object`); return; }
        for (const r of s.required || []) if (v[r] === undefined || v[r] === null) errors.push(`${p}.${r}: required`);
        for (const [k, sub] of Object.entries(s.properties || {})) if (v[k] !== undefined && v[k] !== null) check(sub, v[k], `${p}.${k}`);
        if (s.additionalProperties === false) {
          for (const k of Object.keys(v)) if (!(s.properties || {})[k]) errors.push(`${p}.${k}: unknown field`);
        }
        return;
      }
      case 'string':
        if (typeof v !== 'string') errors.push(`${p}: must be a string`);
        else if (s.maxLength && v.length > s.maxLength) errors.push(`${p}: too long (max ${s.maxLength})`);
        return;
      case 'integer':
        if (!Number.isInteger(v)) errors.push(`${p}: must be an integer`);
        else if ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum)) errors.push(`${p}: out of range`);
        return;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`${p}: must be a number`);
        else if ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum)) errors.push(`${p}: out of range`);
        return;
      case 'boolean':
        if (typeof v !== 'boolean') errors.push(`${p}: must be a boolean`);
        return;
      case 'array':
        if (!Array.isArray(v)) { errors.push(`${p}: must be an array`); return; }
        if (s.items) v.forEach((x, i) => check(s.items, x, `${p}[${i}]`));
        return;
      default:
        return;
    }
  };
  check(schema, value, at);
  return errors;
}

module.exports = { validate };
