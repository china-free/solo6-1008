const TYPE_MAP = {
  string: ["string"],
  integer: ["number"],
  number: ["number"],
  boolean: ["boolean"],
  array: ["array"],
  object: ["object"],
};

function validateResponse(statusCode, body, schema) {
  const errors = [];

  if (!schema) {
    return errors;
  }

  _validateNode(body, schema, "", errors);

  return errors;
}

function _validateNode(value, schema, path, errors) {
  if (!schema) return;

  if (schema.nullable && value === null) return;

  if (schema.type) {
    _validateType(value, schema, path, errors);
  }

  if (schema.enum && value !== undefined) {
    _validateEnum(value, schema, path, errors);
  }

  if (schema.required && typeof value === "object" && value !== null && !Array.isArray(value)) {
    _validateRequired(value, schema, path, errors);
  }

  if (schema.type === "object" && typeof value === "object" && value !== null && !Array.isArray(value)) {
    _validateObject(value, schema, path, errors);
  }

  if (schema.type === "array" && Array.isArray(value)) {
    _validateArray(value, schema, path, errors);
  }
}

function _validateType(value, schema, path, errors) {
  const expected = schema.type;
  const actual = _getType(value);

  if (expected === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      errors.push({
        path: path || "/",
        rule: "TYPE_MISMATCH",
        message: `Expected type '${expected}' (integer), got '${actual}' with value ${JSON.stringify(value)}`,
      });
    }
    return;
  }

  if (expected === "number" && typeof value === "number") return;

  const allowed = TYPE_MAP[expected];
  if (allowed && !allowed.includes(actual)) {
    errors.push({
      path: path || "/",
      rule: "TYPE_MISMATCH",
      message: `Expected type '${expected}', got '${actual}' with value ${JSON.stringify(value)}`,
    });
  }
}

function _getType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function _validateEnum(value, schema, path, errors) {
  const allowed = schema.enum;
  if (!allowed.includes(value)) {
    errors.push({
      path: path || "/",
      rule: "ENUM_VIOLATION",
      message: `Value ${JSON.stringify(value)} is not one of allowed enum values: ${JSON.stringify(allowed)}`,
    });
  }
}

function _validateRequired(value, schema, path, errors) {
  if (!schema.required || !Array.isArray(schema.required)) return;

  for (const field of schema.required) {
    if (value[field] === undefined) {
      errors.push({
        path: path ? `${path}.${field}` : `/${field}`,
        rule: "MISSING_REQUIRED",
        message: `Required field '${field}' is missing`,
      });
    }
  }
}

function _validateObject(value, schema, path, errors) {
  const properties = schema.properties || {};
  for (const [propName, propSchema] of Object.entries(properties)) {
    if (value[propName] !== undefined) {
      const childPath = path ? `${path}.${propName}` : `/${propName}`;
      _validateNode(value[propName], propSchema, childPath, errors);
    }
  }

  if (schema.additionalProperties === false) {
    const allowedKeys = new Set(Object.keys(properties));
    for (const key of Object.keys(value)) {
      if (!allowedKeys.has(key)) {
        const childPath = path ? `${path}.${key}` : `/${key}`;
        errors.push({
          path: childPath,
          rule: "ADDITIONAL_PROPERTY",
          message: `Additional property '${key}' is not allowed`,
        });
      }
    }
  }
}

function _validateArray(value, schema, path, errors) {
  if (!schema.items) return;
  for (let i = 0; i < value.length; i++) {
    const childPath = path ? `${path}[${i}]` : `/[${i}]`;
    _validateNode(value[i], schema.items, childPath, errors);
  }
}

module.exports = { validateResponse };
