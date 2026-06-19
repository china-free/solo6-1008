#!/usr/bin/env node

const { Command } = require("commander");
const { loadSpec } = require("./loader");
const { generateTestCases, BODY_STRATEGY } = require("./generator");
const { buildUrl, buildQueryParams, buildHeaders, replaceTemplates } = require("./renderer");
const { validateResponse } = require("./validator");
const { generateReport } = require("./reporter");
const http = require("http");
const https = require("https");
const { URL } = require("url");

const program = new Command();

program
  .name("oapi-test")
  .description("OpenAPI 3.0 contract testing CLI tool")
  .version("1.0.0");

program
  .command("run")
  .description("Run contract tests against a target server")
  .requiredOption("-s, --spec <path>", "Path to OpenAPI spec file (YAML or JSON)")
  .requiredOption("-b, --base-url <url>", "Base URL of the target server (or use {{baseUrl}} with env vars)")
  .option("-p, --path <path>", "Filter by path pattern")
  .option("-m, --method <method>", "Filter by HTTP method")
  .option("-f, --format <format>", "Report format: text or json", "text")
  .option("-o, --output <file>", "Output file path (default: stdout)")
  .option("-e, --env <pairs...>", "Environment variable replacements (KEY=VALUE)")
  .option("--status-only", "Only validate status codes, skip body validation", false)
  .action(async (opts) => {
    try {
      await runTests(opts);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
  });

async function runTests(opts) {
  const vars = parseEnvVars(opts.env || []);

  console.error(`Loading spec: ${opts.spec}`);
  const spec = loadSpec(opts.spec);

  const baseUrl = replaceTemplates(opts.baseUrl, vars);
  console.error(`Base URL: ${baseUrl}`);

  const testCases = generateTestCases(spec, {
    path: opts.path,
    method: opts.method,
  });

  if (testCases.length === 0) {
    console.error("No test cases generated from the spec.");
    process.exit(0);
  }

  console.error(`Generated ${testCases.length} test case(s). Running...\n`);

  const results = [];
  for (const tc of testCases) {
    const result = await executeTest(tc, baseUrl, vars, opts.statusOnly);
    results.push(result);
  }

  const report = generateReport(results, opts.format);

  if (opts.output) {
    const fs = require("fs");
    fs.writeFileSync(opts.output, report, "utf-8");
    console.error(`\nReport written to: ${opts.output}`);
  } else {
    console.log(report);
  }

  const hasFailures = results.some((r) => !r.statusPass || r.errors.length > 0);
  process.exit(hasFailures ? 1 : 0);
}

async function executeTest(tc, baseUrl, vars, statusOnly) {
  const url = buildUrl(baseUrl, tc.path, tc.parameters.path, tc.strategy, vars);
  const queryParams = buildQueryParams(tc.parameters.query, tc.strategy, vars);
  const headerParams = buildHeaders(tc.parameters.header, tc.strategy, vars);

  const fullUrl = appendQueryParams(url, queryParams);
  const start = Date.now();

  let response;
  try {
    response = await httpRequest(tc.method, fullUrl, headerParams, tc.requestBody, tc.strategy);
  } catch (err) {
    const duration = Date.now() - start;
    return {
      name: tc.name,
      method: tc.method,
      url: fullUrl,
      expectedStatus: tc.expectedStatus,
      actualStatus: 0,
      statusPass: false,
      errors: [{ path: "/", rule: "REQUEST_FAILED", message: err.message }],
      duration,
    };
  }

  const duration = Date.now() - start;
  const statusPass = response.status === tc.expectedStatus;

  let errors = [];
  if (!statusOnly && tc.responseSchema && response.body) {
    errors = validateResponse(response.status, response.body, tc.responseSchema);
  }

  return {
    name: tc.name,
    method: tc.method,
    url: fullUrl,
    expectedStatus: tc.expectedStatus,
    actualStatus: response.status,
    statusPass,
    errors,
    duration,
  };
}

function appendQueryParams(url, params) {
  const entries = Object.entries(params);
  if (entries.length === 0) return url;
  const qs = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  return `${url}${url.includes("?") ? "&" : "?"}${qs}`;
}

function httpRequest(method, url, headers, requestBody, strategy) {
  return new Promise((resolve, reject) => {
    let body = null;
    if (requestBody && requestBody.content) {
      const jsonContent = requestBody.content["application/json"];
      if (jsonContent && jsonContent.schema) {
        const bodyStrategy = (strategy && strategy.body) || { kind: BODY_STRATEGY.NORMAL, detail: null };
        const example = generateBodyFromSchema(jsonContent.schema, bodyStrategy);
        if (example !== null && example !== undefined) {
          body = JSON.stringify(example);
        }
      }
    }

    const parsed = new URL(url);
    const options = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: method,
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        ...headers,
      },
    };

    if (body) {
      options.headers["Content-Length"] = Buffer.byteLength(body);
    }

    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        let parsedBody = null;
        try {
          parsedBody = JSON.parse(data);
        } catch {
          parsedBody = data;
        }
        resolve({ status: res.statusCode, body: parsedBody, headers: res.headers });
      });
    });

    req.on("error", reject);
    req.setTimeout(30000, () => {
      req.destroy(new Error("Request timed out after 30s"));
    });

    if (body) req.write(body);
    req.end();
  });
}

function generateBodyFromSchema(schema, bodyStrategy) {
  if (!schema) return null;
  const kind = bodyStrategy.kind;
  const detail = bodyStrategy.detail || null;

  if (kind === BODY_STRATEGY.NORMAL) {
    return generateNormal(schema);
  }
  if (kind === BODY_STRATEGY.MISSING_REQUIRED && detail && detail.field) {
    return generateNormal(schema, { dropField: detail.field });
  }
  if (kind === BODY_STRATEGY.INVALID_FIELD && detail && detail.field) {
    return generateNormal(schema, { mutateField: detail.field });
  }
  if (kind === BODY_STRATEGY.CONFLICT && detail && detail.field) {
    return generateNormal(schema, { conflictField: detail.field });
  }
  return generateNormal(schema);
}

function generateNormal(schema, ops) {
  if (!schema) return null;
  const o = ops || {};

  if (schema.example !== undefined) {
    if (o.conflictField === "__root__" && typeof schema.example === "string") {
      return "duplicate-" + schema.example;
    }
    return schema.example;
  }

  if (schema.type === "object") {
    const obj = {};
    const props = schema.properties || {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (o.dropField === key) continue;
      if (o.mutateField === key) {
        obj[key] = mutateFieldValue(propSchema);
      } else if (o.conflictField === key) {
        obj[key] = conflictFieldValue(propSchema);
      } else {
        obj[key] = generateNormal(propSchema);
      }
    }
    return obj;
  }

  if (schema.type === "array") {
    if (schema.items) {
      return [generateNormal(schema.items)];
    }
    return [];
  }

  if (o.conflictField === "__root__" && (schema.type === "integer" || schema.type === "number")) {
    return -1;
  }

  const defaults = {
    string: "string",
    integer: 0,
    number: 0.0,
    boolean: true,
  };
  return defaults[schema.type] || null;
}

function mutateFieldValue(propSchema) {
  const type = propSchema.type;
  if (propSchema.enum && propSchema.enum.length > 0) {
    return "__invalid_enum_value__";
  }
  switch (type) {
    case "integer":
      return "not-an-integer";
    case "number":
      return "not-a-number";
    case "boolean":
      return "not-a-boolean";
    case "string":
      if (propSchema.format === "email") return "not-an-email";
      if (propSchema.format === "uuid") return "not-a-uuid";
      if (propSchema.format === "date") return "2020-13-99";
      if (propSchema.format === "date-time") return "invalid-datetime";
      if (propSchema.pattern) return "__does_not_match_pattern__";
      if (propSchema.maxLength) {
        return "a".repeat(propSchema.maxLength + 5);
      }
      if (propSchema.minLength) {
        return "x";
      }
      return "string";
    case "array":
      if (propSchema.maxItems !== undefined) {
        const arr = [];
        for (let i = 0; i < (propSchema.maxItems || 0) + 5; i++) {
          arr.push(generateNormal(propSchema.items || { type: "integer" }, { conflictField: "__no__" }));
          if (arr.length > 100) break;
        }
        return arr;
      }
      if (propSchema.minItems !== undefined && propSchema.minItems > 0) {
        return [];
      }
      return [];
    default:
      return null;
  }
}

function conflictFieldValue(propSchema) {
  const type = propSchema.type;
  if (type === "string") {
    const example = propSchema.example !== undefined ? propSchema.example : "value";
    return "duplicate-" + example;
  }
  if (type === "integer" || type === "number") {
    return -1;
  }
  return generateNormal(propSchema);
}

function parseEnvVars(pairs) {
  const vars = {};
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) continue;
    const key = pair.slice(0, eqIndex);
    const value = pair.slice(eqIndex + 1);
    vars[key] = value;
  }
  return vars;
}

program.parse(process.argv);
