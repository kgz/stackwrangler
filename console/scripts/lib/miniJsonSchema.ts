/**
 * Just enough JSON Schema (2020-12 subset) to hold a payload to the shipped
 * schema file without a dependency: type, const, enum, required, properties,
 * additionalProperties, items, minLength, local $ref.
 */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function typeOf(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function resolveRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`)
  let cur: unknown = root
  for (const part of ref.slice(2).split('/')) {
    if (!isRecord(cur) || !(part in cur)) throw new Error(`bad $ref ${ref}`)
    cur = cur[part]
  }
  return cur
}

export function validateAgainstSchema(root: unknown, value: unknown): string[] {
  const errors: string[] = []

  function walk(schema: unknown, v: unknown, at: string): void {
    if (!isRecord(schema)) return
    if (typeof schema.$ref === 'string') {
      walk(resolveRef(root, schema.$ref), v, at)
      return
    }
    if ('const' in schema && schema.const !== v) {
      errors.push(`${at}: expected const ${JSON.stringify(schema.const)}`)
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(v)) {
      errors.push(`${at}: ${JSON.stringify(v)} not in enum`)
    }
    if (schema.type !== undefined) {
      const allowed = Array.isArray(schema.type) ? schema.type : [schema.type]
      if (!allowed.includes(typeOf(v))) {
        errors.push(`${at}: expected ${allowed.join('|')}, got ${typeOf(v)}`)
        return
      }
    }
    if (typeof v === 'string' && typeof schema.minLength === 'number') {
      if (v.length < schema.minLength) errors.push(`${at}: shorter than minLength`)
    }
    if (Array.isArray(v) && schema.items !== undefined) {
      v.forEach((item, i) => walk(schema.items, item, `${at}[${i}]`))
    }
    if (isRecord(v)) {
      const props = isRecord(schema.properties) ? schema.properties : {}
      if (Array.isArray(schema.required)) {
        for (const key of schema.required) {
          if (typeof key === 'string' && !(key in v)) {
            errors.push(`${at}: missing required "${key}"`)
          }
        }
      }
      for (const [key, child] of Object.entries(v)) {
        if (key in props) walk(props[key], child, `${at}.${key}`)
        else if (schema.additionalProperties === false) {
          errors.push(`${at}: unexpected property "${key}"`)
        } else if (isRecord(schema.additionalProperties)) {
          walk(schema.additionalProperties, child, `${at}.${key}`)
        }
      }
    }
  }

  walk(root, value, '$')
  return errors
}
