const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

const STATUS_INTENTS = {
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

function classifyStatus(statusCode) {
  if (statusCode === 200) return STATUS_INTENTS.SUCCESS;
  if (statusCode === 201) return STATUS_INTENTS.CREATED;
  if (statusCode === 204) return STATUS_INTENTS.NO_CONTENT;
  if (statusCode === 400) return STATUS_INTENTS.BAD_REQUEST;
  if (statusCode === 401) return STATUS_INTENTS.UNAUTHORIZED;
  if (statusCode === 403) return STATUS_INTENTS.FORBIDDEN;
  if (statusCode === 404) return STATUS_INTENTS.NOT_FOUND;
  if (statusCode === 409) return STATUS_INTENTS.CONFLICT;
  if (statusCode === 422) return STATUS_INTENTS.UNPROCESSABLE;
  if (statusCode === 429) return STATUS_INTENTS.RATE_LIMITED;
  if (statusCode >= 500) return STATUS_INTENTS.SERVER_ERROR;
  if (statusCode >= 200 && statusCode < 300) return STATUS_INTENTS.SUCCESS;
  if (statusCode >= 400 && statusCode < 500) return STATUS_INTENTS.BAD_REQUEST;
  return STATUS_INTENTS.OTHER;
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
      const authHeaders = extractAuthHeaders(securityRequirements, spec.components && spec.components.securitySchemes);

      const statuses = Object.entries(operation.responses || {});
      const hasSuccess = statuses.some(([code]) => {
        const s = parseInt(code, 10);
        return s >= 200 && s < 300 && s !== 204;
      });

      for (const [statusCode, response] of statuses) {
        if (statusCode.startsWith("1") || statusCode === "default") continue;
        const parsedStatus = parseInt(statusCode, 10);
        const intent = classifyStatus(parsedStatus);

        const params = buildParameters(pathItem.parameters, operation.parameters);
        Object.assign(params.header, authHeaders);

        const testCase = {
          name: `${method.toUpperCase()} ${routePath} -> ${statusCode} [${intent}]`,
          method: method.toUpperCase(),
          path: routePath,
          operationId: operation.operationId || null,
          parameters: params,
          requestBody: operation.requestBody || null,
          expectedStatus: parsedStatus,
          responseSchema: resolveSchema(response),
          intent,
          hasSuccessResponse: hasSuccess,
          operation,
        };

        cases.push(testCase);
      }
    }
  }

  return cases;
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

module.exports = { generateTestCases, STATUS_INTENTS };
