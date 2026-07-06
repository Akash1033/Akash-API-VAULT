// Path: src/utils/zodIntrospect.ts
// Purpose: Convert Zod schemas into serializable field descriptors for the API Explorer
//          (request-form generation) and OpenAPI export. Read-only reflection over
//          Zod's internal `_def` — no schema modification, works with any existing
//          validator in src/validators/* without changes.
// Dependencies: zod

// We deliberately use `any` here — Zod v3's internal `_def` shape isn't part of its
// public type surface, and this file's only job is best-effort introspection for UI.
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FieldDescriptor {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'enum' | 'date' | 'unknown';
  required: boolean;
  nullable: boolean;
  defaultValue?: unknown;
  enumValues?: string[];
  itemType?: FieldDescriptor['type'];
  children?: FieldDescriptor[]; // for nested objects
  constraints?: {
    min?: number;
    max?: number;
    format?: string; // 'email' | 'url' | 'datetime' | ...
  };
}

interface UnwrapResult {
  inner: any;
  optional: boolean;
  nullable: boolean;
  defaultValue?: unknown;
}

/** Strips ZodOptional / ZodDefault / ZodNullable / ZodEffects wrappers to find the base type. */
function unwrap(schema: any): UnwrapResult {
  let current = schema;
  let optional = false;
  let nullable = false;
  let defaultValue: unknown;

  // Guard against unexpected shapes
  for (let i = 0; i < 10 && current?._def; i++) {
    const typeName = current._def.typeName;

    if (typeName === 'ZodOptional') {
      optional = true;
      current = current._def.innerType;
    } else if (typeName === 'ZodDefault') {
      optional = true;
      defaultValue = typeof current._def.defaultValue === 'function' ? current._def.defaultValue() : current._def.defaultValue;
      current = current._def.innerType;
    } else if (typeName === 'ZodNullable') {
      nullable = true;
      current = current._def.innerType;
    } else if (typeName === 'ZodEffects') {
      // .refine() / .transform() / .preprocess() wrappers
      current = current._def.schema ?? current._def.innerType ?? current;
      if (current === schema) break;
    } else {
      break;
    }
  }

  return { inner: current, optional, nullable, defaultValue };
}

function describeConstraints(def: any): FieldDescriptor['constraints'] {
  const checks: any[] = def?.checks ?? [];
  const constraints: FieldDescriptor['constraints'] = {};

  for (const check of checks) {
    if (check.kind === 'min') constraints.min = check.value;
    if (check.kind === 'max') constraints.max = check.value;
    if (check.kind === 'email') constraints.format = 'email';
    if (check.kind === 'url') constraints.format = 'url';
    if (check.kind === 'datetime') constraints.format = 'datetime';
    if (check.kind === 'uuid') constraints.format = 'uuid';
  }

  return Object.keys(constraints).length ? constraints : undefined;
}

/** Converts a single (possibly wrapped) Zod type into a FieldDescriptor, minus the `name`. */
function describeType(schema: any): Omit<FieldDescriptor, 'name' | 'required'> {
  const { inner, nullable, defaultValue } = unwrap(schema);
  const typeName = inner?._def?.typeName;

  switch (typeName) {
    case 'ZodString':
      return { type: 'string', nullable, defaultValue, constraints: describeConstraints(inner._def) };
    case 'ZodNumber':
      return { type: 'number', nullable, defaultValue, constraints: describeConstraints(inner._def) };
    case 'ZodBoolean':
      return { type: 'boolean', nullable, defaultValue };
    case 'ZodDate':
      return { type: 'date', nullable, defaultValue };
    case 'ZodEnum':
      return { type: 'enum', nullable, defaultValue, enumValues: inner._def.values };
    case 'ZodNativeEnum':
      return { type: 'enum', nullable, defaultValue, enumValues: Object.values(inner._def.values ?? {}) as string[] };
    case 'ZodArray': {
      const itemDesc = describeType(inner._def.type);
      return { type: 'array', nullable, defaultValue, itemType: itemDesc.type };
    }
    case 'ZodObject':
      return { type: 'object', nullable, defaultValue, children: describeZodObject(inner) };
    case 'ZodUnion': {
      // Common pattern in this codebase: z.string().url().optional().or(z.literal(''))
      // Treat as the first non-literal option's type, since literals are just "allow empty".
      const options: any[] = inner._def.options ?? [];
      const nonLiteral = options.find((o) => o?._def?.typeName !== 'ZodLiteral');
      if (nonLiteral) return describeType(nonLiteral);
      return { type: 'string', nullable, defaultValue };
    }
    case 'ZodLiteral':
      return { type: typeof inner._def.value === 'number' ? 'number' : 'string', nullable, defaultValue };
    case 'ZodRecord':
      return { type: 'object', nullable, defaultValue };
    default:
      return { type: 'unknown', nullable, defaultValue };
  }
}

/** Top-level entry: describes every field of a ZodObject as a flat FieldDescriptor[]. */
export function describeZodObject(schema: any): FieldDescriptor[] {
  const shape: Record<string, any> | undefined = schema?._def?.shape?.();
  if (!shape) return [];

  return Object.entries(shape).map(([name, fieldSchema]) => {
    const { optional } = unwrap(fieldSchema);
    const desc = describeType(fieldSchema);
    return { name, required: !optional, ...desc };
  });
}

/** Safe wrapper: returns [] instead of throwing if the schema shape is unexpected. */
export function safeDescribeZodObject(schema: unknown): FieldDescriptor[] {
  try {
    return describeZodObject(schema);
  } catch {
    return [];
  }
}
