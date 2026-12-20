// 704: strict JSON Schema lint for every tools/list inputSchema (ChatGPT rejects invalid schemas).
const KNOWN = new Set(['type','properties','required','additionalProperties','items','enum','const','description','title','default','minimum','maximum','exclusiveMinimum','exclusiveMaximum','minLength','maxLength','pattern','format','minItems','maxItems','uniqueItems','oneOf','anyOf','allOf','not','$schema','examples','minProperties','maxProperties','propertyNames','patternProperties','if','then','else','prefixItems','contains','dependentRequired','multipleOf','$ref','$defs','definitions','nullable']);
const TYPES = new Set(['object','array','string','number','integer','boolean','null']);
export function lintSchema(schema, at = '$', out = []) {
  if (typeof schema === 'boolean') return out;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) { out.push(at + ': schema is not an object'); return out; }
  for (const key of Object.keys(schema)) if (!KNOWN.has(key)) out.push(at + ': unsupported keyword ' + key);
  if (schema.type !== undefined) for (const t of [].concat(schema.type)) if (!TYPES.has(t)) out.push(at + ': bad type ' + t);
  if (schema.pattern !== undefined) { if (typeof schema.pattern !== 'string') out.push(at + ': pattern not string'); else try { new RegExp(schema.pattern, 'u'); } catch (e) { out.push(at + ': pattern fails with u flag: ' + schema.pattern); } if (typeof schema.pattern === 'string' && ['d{', 'd+', 'w{'].some(token => schema.pattern.includes(token)) && !schema.pattern.includes(String.fromCharCode(92))) out.push(at + ': pattern looks like lost backslash: ' + schema.pattern); }
  if (schema.required !== undefined && schema.properties !== undefined) { if (!Array.isArray(schema.required)) out.push(at + ': required not array'); else for (const r of schema.required) if (!schema.properties || !Object.hasOwn(schema.properties, r)) out.push(at + ': required ' + r + ' missing in properties'); }
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length)) out.push(at + ': enum must be nonempty array');
  for (const k of ['minimum','maximum','minItems','maxItems','minLength','maxLength']) if (schema[k] !== undefined && typeof schema[k] !== 'number') out.push(at + ': ' + k + ' not number');
  if (schema.properties) { if (typeof schema.properties !== 'object' || Array.isArray(schema.properties)) out.push(at + ': properties not object'); else for (const [k, v] of Object.entries(schema.properties)) lintSchema(v, at + '.properties.' + k, out); }
  if (schema.items !== undefined) { if (Array.isArray(schema.items)) out.push(at + ': tuple items unsupported'); else lintSchema(schema.items, at + '.items', out); }
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') lintSchema(schema.additionalProperties, at + '.additionalProperties', out);
  for (const k of ['oneOf','anyOf','allOf']) if (schema[k] !== undefined) { if (!Array.isArray(schema[k])) out.push(at + ': ' + k + ' not array'); else schema[k].forEach((s, i) => lintSchema(s, at + '.' + k + '[' + i + ']', out)); }
  if (schema.not) lintSchema(schema.not, at + '.not', out);
  return out;
}
export function lintToolList(tools) {
  const out = [];
  for (const tool of tools) { if (!tool.inputSchema || tool.inputSchema.type !== 'object') out.push(tool.name + ': inputSchema.type must be object'); lintSchema(tool.inputSchema, tool.name, out); }
  return out;
}
