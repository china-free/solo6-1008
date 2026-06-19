const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

function generateTestCases(spec, options) {
  const cases = [];
  const paths = spec.paths || {};

  for (const [routePath, pathItem] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      if (options.path && !routePath.includes(options.path)) continue;
      if (options.method && method.toLowerCase() !== options.method.toLowerCase()) continue;

      for (const [statusCode, response] of Object.entries(operation.responses || {})) {
        if (statusCode.startsWith("1") || statusCode === "default") continue;

        const testCase = {
          name: `${method.toUpperCase()} ${routePath} -> ${statusCode}`,
          method: method.toUpperCase(),
          path: routePath,
          operationId: operation.operationId || null,
          parameters: buildParameters(pathItem.parameters, operation.parameters),
          requestBody: operation.requestBody || null,
          expectedStatus: parseInt(statusCode, 10),
          responseSchema: resolveSchema(response),
          operation,
        };

        cases.push(testCase);
      }
    }
  }

  return cases;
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

module.exports = { generateTestCases };
