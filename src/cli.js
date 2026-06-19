#!/usr/bin/env node

const { Command } = require("commander");
const { loadSpec } = require("./loader");
const { generateTestCases } = require("./generator");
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
  const url = buildUrl(baseUrl, tc.path, tc.parameters.path, tc.intent, vars);
  const queryParams = buildQueryParams(tc.parameters.query, tc.intent, vars);
  const headerParams = buildHeaders(tc.parameters.header, tc.intent, vars);

  const fullUrl = appendQueryParams(url, queryParams);
  const start = Date.now();

  let response;
  try {
    response = await httpRequest(tc.method, fullUrl, headerParams, tc.requestBody, vars, tc.intent);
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

function httpRequest(method, url, headers, requestBody, vars, intent) {
  return new Promise((resolve, reject) => {
    let body = null;
    if (requestBody && requestBody.content) {
      const jsonContent = requestBody.content["application/json"];
      if (jsonContent && jsonContent.schema) {
        const example = generateExampleFromSchema(jsonContent.schema, intent);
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

function generateExampleFromSchema(schema, intent, contextStack) {
  if (!schema) return null;
  const ctx = contextStack || { missingRequiredRemoved: false };

  const { STATUS_INTENTS } = require("./generator");

  if (schema.example !== undefined) {
    if (intent === STATUS_INTENTS.BAD_REQUEST || intent === STATUS_INTENTS.UNPROCESSABLE || intent === STATUS_INTENTS.CONFLICT) {
      return mutateValue(schema.example, schema, intent, ctx);
    }
    return schema.example;
  }

  if (schema.type === "object") {
    return generateObjectExample(schema, intent, ctx);
  }

  if (schema.type === "array") {
    if (schema.items) {
      const item = generateExampleFromSchema(schema.items, intent, ctx);
      return [item];
    }
    return [];
  }

  let baseValue;
  const defaults = {
    string: "string",
    integer: 0,
    number: 0.0,
    boolean: true,
  };
  baseValue = defaults[schema.type] || null;

  if (intent === STATUS_INTENTS.BAD_REQUEST || intent === STATUS_INTENTS.UNPROCESSABLE || intent === STATUS_INTENTS.CONFLICT) {
    baseValue = mutateValue(baseValue, schema, intent, ctx);
  }
  return baseValue;
}

function generateObjectExample(schema, intent, ctx) {
  const { STATUS_INTENTS } = require("./generator");
  const props = schema.properties || {};
  const requiredFields = new Set(schema.required || []);
  const keys = Object.keys(props);

  if (intent === STATUS_INTENTS.BAD_REQUEST && requiredFields.size > 0 && !ctx.missingRequiredRemoved) {
    ctx.missingRequiredRemoved = true;
    const firstRequired = [...requiredFields][0];
    const obj = {};
    for (const key of keys) {
      if (key === firstRequired) continue;
      obj[key] = generateExampleFromSchema(props[key], intent, ctx);
    }
    return obj;
  }

  if (intent === STATUS_INTENTS.UNPROCESSABLE && !ctx.fieldMutated) {
    ctx.fieldMutated = true;
    const formats = ["email", "uuid", "date", "date-time"];
    let formatKey = null;
    for (const key of keys) {
      const ps = props[key];
      if (ps && ps.format && formats.includes(ps.format)) {
        formatKey = key;
        break;
      }
    }
    if (!formatKey) {
      for (const key of keys) {
        const ps = props[key];
        if (ps && (ps.maxLength || ps.minLength || ps.pattern || ps.enum)) {
          formatKey = key;
          break;
        }
      }
    }
    const obj = {};
    for (const key of keys) {
      if (key === formatKey) {
        obj[key] = mutateValue(
          props[key].example !== undefined ? props[key].example : null,
          props[key],
          intent,
          ctx
        );
      } else {
        obj[key] = generateExampleFromSchema(props[key], STATUS_INTENTS.SUCCESS, ctx);
      }
    }
    return obj;
  }

  if (intent === STATUS_INTENTS.CONFLICT) {
    const obj = {};
    for (const key of keys) {
      const propSchema = props[key];
      if (key === "id" && !requiredFields.has(key)) continue;
      obj[key] = generateExampleFromSchema(propSchema, intent, ctx);
    }
    return obj;
  }

  const obj = {};
  for (const key of keys) {
    const propSchema = props[key];
    obj[key] = generateExampleFromSchema(propSchema, intent, ctx);
  }

  if (intent === STATUS_INTENTS.BAD_REQUEST || intent === STATUS_INTENTS.UNPROCESSABLE) {
    if (keys.length > 0) {
      const lastKey = keys[keys.length - 1];
      obj[lastKey] = mutateValue(obj[lastKey], props[lastKey], intent, ctx);
    }
  }

  return obj;
}

function mutateValue(value, schema, intent, ctx) {
  const { STATUS_INTENTS } = require("./generator");
  const type = schema.type || (typeof value === "number" ? (Number.isInteger(value) ? "integer" : "number") : typeof value);

  if (intent === STATUS_INTENTS.CONFLICT) {
    if (type === "string") return "duplicate-" + (value || "value");
    if (type === "integer" || type === "number") return -1;
    return value;
  }

  if (schema.enum && schema.enum.length > 0) {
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
      if (schema.format === "email") return "not-an-email";
      if (schema.format === "uuid") return "not-a-uuid";
      if (schema.format === "date") return "2020-13-99";
      if (schema.format === "date-time") return "invalid-datetime";
      if (schema.pattern) return "__does_not_match_pattern__";
      if (schema.maxLength && typeof value === "string") {
        return "a".repeat(schema.maxLength + 5);
      }
      if (schema.minLength && typeof value === "string" && value.length < schema.minLength) {
        return value ? value.slice(0, Math.max(0, schema.minLength - 2)) : "x";
      }
      return value;
    case "array":
      if (schema.maxItems !== undefined) {
        const items = [];
        for (let i = 0; i < (schema.maxItems || 0) + 5; i++) {
          items.push(schema.items ? generateExampleFromSchema(schema.items, STATUS_INTENTS.SUCCESS) : i);
        }
        return items;
      }
      if (schema.minItems !== undefined && schema.minItems > 0) {
        return [];
      }
      return value;
    case "object":
      return "__not_an_object_marker__" + JSON.stringify(value || {});
    default:
      return value;
  }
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
