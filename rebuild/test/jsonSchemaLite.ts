/**
 * A tiny JSON Schema checker for the store landing page docs checks.
 * Supports only what docs/store-landing-page/openapi.json uses:
 * $ref (#/components/schemas/*), type (string or list), required, properties, items,
 * enum, const, oneOf, pattern, maxLength, and format date, date-time, uri.
 * Unknown properties are allowed on purpose (additive changes stay valid).
 * Returns a list of problems; empty means valid.
 */
type Schema = Record<string, unknown>;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value: unknown, wanted: string): boolean {
  const actual = typeOf(value);
  if (wanted === 'number') return actual === 'number' || actual === 'integer';
  return actual === wanted;
}

export function validateAgainst(
  schema: Schema,
  value: unknown,
  components: Record<string, Schema>,
  path = '$',
): string[] {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.replace('#/components/schemas/', '');
    const target = components[name];
    if (!target) return [`${path}: unknown $ref ${schema.$ref}`];
    return validateAgainst(target, value, components, path);
  }
  const problems: string[] = [];
  if (Array.isArray(schema.oneOf)) {
    const results = (schema.oneOf as Schema[]).map((option) => validateAgainst(option, value, components, path));
    const matching = results.filter((issues) => issues.length === 0).length;
    if (matching !== 1) {
      problems.push(`${path}: matches ${matching} of ${results.length} oneOf options (needs exactly 1): ${results.map((r) => r[0]).join(' | ')}`);
    }
    return problems;
  }
  if ('const' in schema && value !== schema.const) problems.push(`${path}: expected ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) problems.push(`${path}: not one of ${JSON.stringify(schema.enum)}`);
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type as string[] : [schema.type as string];
    if (!types.some((wanted) => matchesType(value, wanted))) {
      problems.push(`${path}: expected ${types.join(' or ')}, got ${typeOf(value)}`);
      return problems;
    }
  }
  if (typeof value === 'string') {
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(value)) problems.push(`${path}: does not match ${schema.pattern}`);
    if (schema.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) problems.push(`${path}: not a date`);
    if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) problems.push(`${path}: not a date-time`);
    if (schema.format === 'uri') {
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:') problems.push(`${path}: not https`);
      } catch {
        problems.push(`${path}: not a URL`);
      }
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => problems.push(...validateAgainst(schema.items as Schema, item, components, `${path}[${index}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in record)) problems.push(`${path}: missing required key ${key}`);
    }
    const properties = (schema.properties as Record<string, Schema> | undefined) ?? {};
    for (const [key, child] of Object.entries(properties)) {
      if (key in record) problems.push(...validateAgainst(child, record[key], components, `${path}.${key}`));
    }
  }
  return problems;
}
