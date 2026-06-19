const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

const STATUS_CLASS = {
  SUCCESS: "success",
  CREATED: "created",
  NO_CONTENT: "no_content",
  BAD_REQUEST: "bad_request",
  UNAUTHORIZED: "unauthorized",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  UNPROCESSABLE: "unprocessable",
  RATE_LIMITED: "rate_limited",
  SERVER_ERROR: "server_error",
  OTHER: "other",
};

const BODY_STRATEGY = {
  NORMAL: "normal",
  MISSING_REQUIRED: "missing_required",
  INVALID_FIELD: "invalid_field",
  CONFLICT: "conflict",
};

function classifyStatus(statusCode) {
  if (statusCode === 200) return STATUS_CLASS.SUCCESS;
  if (statusCode === 201) return STATUS_CLASS.CREATED;
  if (statusCode === 204) return STATUS_CLASS.NO_CONTENT;
  if (statusCode === 400) return STATUS_CLASS.BAD_REQUEST;
  if (statusCode === 401) return STATUS_CLASS.UNAUTHORIZED;
  if (statusCode === 403) return STATUS_CLASS.FORBIDDEN;
  if (statusCode === 404) return STATUS_CLASS.NOT_FOUND;
  if (statusCode === 409) return STATUS_CLASS.CONFLICT;
  if (statusCode === 422) return STATUS_CLASS.UNPROCESSABLE;
  if (statusCode === 429) return STATUS_CLASS.RATE_LIMITED;
  if (statusCode >= 500) return STATUS_CLASS.SERVER_ERROR;
  if (statusCode >= 200 && statusCode < 300) return STATUS_CLASS.SUCCESS;
  if (statusCode >= 400 && statusCode < 500) return STATUS_CLASS.BAD_REQUEST;
  return STATUS_CLASS.OTHER;
}

function generateTestCases(spec, options) {
  const cases = [];
  const paths = spec.paths || {};

  for (const [routePath, pathItem] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      if (options.path && !routePath.includes(options.path)) continue;
      if (options.method && method.toLowerCase() !== options.method.toLowerCase()) continue;

      const securityRequirements = operation.security || spec.security || [];
      const securitySchemes = spec.components && spec.components.securitySchemes;

      const baseParams = buildParameters(pathItem.parameters, operation.parameters);
      Object.assign(baseParams.header, extractAuthHeaders(securityRequirements, securitySchemes));

      const requestBody = operation.requestBody || null;

      const statuses = Object.entries(operation.responses || {});

      for (const [statusCode, response] of statuses) {
        if (statusCode.startsWith("1") || statusCode === "default") continue;
        const parsedStatus = parseInt(statusCode, 10);
        const statusClass = classifyStatus(parsedStatus);

        const strategy = buildStrategy(statusClass, baseParams, requestBody);

        const testCase = {
          name: `${method.toUpperCase()} ${routePath} -> ${statusCode} [${statusClass}]`,
          method: method.toUpperCase(),
          path: routePath,
          operationId: operation.operationId || null,
          parameters: baseParams,
          requestBody,
          expectedStatus: parsedStatus,
          responseSchema: resolveSchema(response),
          statusClass,
          strategy,
          operation,
        };

        cases.push(testCase);
      }
    }
  }

  return cases;
}

function buildStrategy(statusClass, baseParams, requestBody) {
  const strategy = {
    path: {},
    query: {},
    header: {},
    body: { kind: BODY_STRATEGY.NORMAL, detail: null },
  };

  for (const [name, param] of Object.entries(baseParams.path)) {
    strategy.path[name] = { use: "default" };
  }
  for (const [name, param] of Object.entries(baseParams.query)) {
    strategy.query[name] = { use: "default" };
  }
  for (const [name, param] of Object.entries(baseParams.header)) {
    strategy.header[name] = { use: "default" };
  }

  switch (statusClass) {
    case STATUS_CLASS.SUCCESS:
    case STATUS_CLASS.CREATED:
    case STATUS_CLASS.NO_CONTENT:
      break;

    case STATUS_CLASS.NOT_FOUND:
      for (const [name, param] of Object.entries(baseParams.path)) {
        const schema = param.schema || {};
        if (schema.type === "integer" || schema.type === "number") {
          strategy.path[name] = { use: "override", value: 99999 };
        } else if (schema.type === "string") {
          strategy.path[name] = { use: "override", value: "non-existent-" + (param.example || name) };
        } else {
          strategy.path[name] = { use: "override", value: "__not_found__" };
        }
      }
      break;

    case STATUS_CLASS.BAD_REQUEST: {
      let mutated = false;

      for (const [name, param] of Object.entries(baseParams.path)) {
        const schema = param.schema || {};
        if (schema.type === "integer" || schema.type === "number") {
          strategy.path[name] = { use: "override", value: "NaN-invalid" };
          mutated = true;
          break;
        } else if (schema.enum && schema.enum.length > 0) {
          strategy.path[name] = { use: "override", value: "__not_in_enum__" };
          mutated = true;
          break;
        } else if (schema.format === "uuid") {
          strategy.path[name] = { use: "override", value: "not-a-uuid" };
          mutated = true;
          break;
        }
      }

      if (!mutated) {
        for (const [name, param] of Object.entries(baseParams.query)) {
          const schema = param.schema || {};
          if (schema.type === "integer" || schema.type === "number") {
            strategy.query[name] = { use: "override", value: "not-a-number" };
            mutated = true;
            break;
          } else if (schema.enum && schema.enum.length > 0) {
            strategy.query[name] = { use: "override", value: "__invalid_enum__" };
            mutated = true;
            break;
          }
        }
      }

      if (!mutated) {
        for (const [name, param] of Object.entries(baseParams.header)) {
          if (param.required) {
            strategy.header[name] = { use: "drop" };
            mutated = true;
            break;
          }
        }
      }

      if (requestBody) {
        const bodySchema = getBodySchema(requestBody);
        if (bodySchema) {
          const required = bodySchema.required || [];
          if (required.length > 0 && !mutated) {
            strategy.body = {
              kind: BODY_STRATEGY.MISSING_REQUIRED,
              detail: { field: required[0] },
            };
          } else if (bodySchema.properties) {
            const keys = Object.keys(bodySchema.properties);
            if (keys.length > 0) {
              strategy.body = {
                kind: BODY_STRATEGY.INVALID_FIELD,
                detail: { field: keys[keys.length - 1] },
              };
            }
          }
        }
      }
      break;
    }

    case STATUS_CLASS.UNPROCESSABLE: {
      if (requestBody) {
        const bodySchema = getBodySchema(requestBody);
        if (bodySchema && bodySchema.properties) {
          const keys = Object.keys(bodySchema.properties);
          const formats = ["email", "uuid", "date", "date-time"];
          let target = null;
          for (const key of keys) {
            const ps = bodySchema.properties[key];
            if (ps && ps.format && formats.includes(ps.format)) { target = key; break; }
          }
          if (!target) {
            for (const key of keys) {
              const ps = bodySchema.properties[key];
              if (ps && (ps.maxLength || ps.minLength || ps.pattern || ps.enum)) { target = key; break; }
            }
          }
          if (target) {
            strategy.body = {
              kind: BODY_STRATEGY.INVALID_FIELD,
              detail: { field: target },
            };
          }
        }
      }
      break;
    }

    case STATUS_CLASS.UNAUTHORIZED:
      for (const name of Object.keys(baseParams.header)) {
        if (/auth/i.test(name) || /token/i.test(name) || /bearer/i.test(name)) {
          strategy.header[name] = { use: "drop" };
        }
      }
      break;

    case STATUS_CLASS.FORBIDDEN:
      for (const name of Object.keys(baseParams.header)) {
        if (/auth/i.test(name) || /token/i.test(name) || /bearer/i.test(name)) {
          strategy.header[name] = { use: "override", value: "Bearer invalid-forbidden-token-xyz" };
        }
      }
      break;

    case STATUS_CLASS.CONFLICT:
      if (requestBody) {
        const bodySchema = getBodySchema(requestBody);
        if (bodySchema && bodySchema.properties) {
          const keys = Object.keys(bodySchema.properties);
          let target = null;
          for (const key of keys) {
            const ps = bodySchema.properties[key];
            if (ps && ps.type === "string" && key !== "id") { target = key; break; }
          }
          if (!target && keys.length > 0) target = keys[0];
          if (target) {
            strategy.body = {
              kind: BODY_STRATEGY.CONFLICT,
              detail: { field: target },
            };
          }
        }
      }
      break;

    case STATUS_CLASS.SERVER_ERROR:
    case STATUS_CLASS.RATE_LIMITED:
    case STATUS_CLASS.OTHER:
    default:
      break;
  }

  return strategy;
}

function getBodySchema(requestBody) {
  if (!requestBody || !requestBody.content) return null;
  const jsonContent = requestBody.content["application/json"];
  return (jsonContent && jsonContent.schema) || null;
}

function extractAuthHeaders(securityRequirements, securitySchemes) {
  const headers = {};
  if (!securityRequirements || !securitySchemes) return headers;

  for (const requirement of securityRequirements) {
    for (const schemeName of Object.keys(requirement)) {
      const scheme = securitySchemes[schemeName];
      if (!scheme) continue;
      if (scheme.type === "http" && scheme.scheme === "bearer") {
        headers["Authorization"] = {
          required: true,
          schema: { type: "string" },
          example: "Bearer valid-token-abc123",
        };
      } else if (scheme.type === "apiKey" && scheme.in === "header") {
        headers[scheme.name] = {
          required: true,
          schema: { type: "string" },
          example: "api-key-xyz",
        };
      }
    }
  }
  return headers;
}

function buildParameters(...paramSources) {
  const params = { path: {}, query: {}, header: {} };
  for (const source of paramSources) {
    if (!source) continue;
    for (const p of source) {
      const target = params[p.in] || params.query;
      target[p.name] = {
        required: p.required || false,
        schema: p.schema || {},
        example: p.example !== undefined ? p.example : (p.schema && p.schema.example),
      };
    }
  }
  return params;
}

function resolveSchema(response) {
  if (!response || !response.content) return null;
  const jsonContent = response.content["application/json"];
  if (!jsonContent || !jsonContent.schema) return null;
  return jsonContent.schema;
}

module.exports = { generateTestCases, STATUS_CLASS, BODY_STRATEGY };
