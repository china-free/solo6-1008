const { STATUS_INTENTS } = require("./generator");

const TEMPLATE_REGEX = /\{\{(\w+)\}\}/g;

function replaceTemplates(input, vars) {
  if (typeof input !== "string") return input;
  return input.replace(TEMPLATE_REGEX, (match, key) => {
    if (vars && vars[key] !== undefined) return vars[key];
    const envVal = process.env[key];
    if (envVal !== undefined) return envVal;
    return match;
  });
}

function buildUrl(baseUrl, routePath, pathParams, intent, vars) {
  let url = routePath;
  for (const [name, param] of Object.entries(pathParams)) {
    const value = getPathParamValue(name, param, intent);
    url = url.replace(`{${name}}`, value);
  }
  url = `${baseUrl}${url}`;
  url = replaceTemplates(url, vars);
  return url;
}

function getPathParamValue(name, param, intent) {
  switch (intent) {
    case STATUS_INTENTS.NOT_FOUND: {
      const schema = param.schema || {};
      if (schema.type === "integer" || schema.type === "number") {
        return "99999";
      }
      if (schema.type === "string") {
        return "non-existent-" + (param.example || name);
      }
      return "__not_found__";
    }
    case STATUS_INTENTS.BAD_REQUEST:
    case STATUS_INTENTS.UNPROCESSABLE: {
      const schema = param.schema || {};
      if (schema.type === "integer" || schema.type === "number") {
        return "NaN-invalid";
      }
      if (schema.format === "uuid") {
        return "not-a-uuid";
      }
      if (schema.enum && schema.enum.length > 0) {
        return "__not_in_enum__";
      }
      return param.example || `<${name}>`;
    }
    default:
      return param.example || `<${name}>`;
  }
}

function buildQueryParams(queryParams, intent, vars) {
  const result = {};
  for (const [name, param] of Object.entries(queryParams)) {
    let value;
    switch (intent) {
      case STATUS_INTENTS.BAD_REQUEST:
      case STATUS_INTENTS.UNPROCESSABLE: {
        const schema = param.schema || {};
        if (schema.type === "integer" || schema.type === "number") {
          value = "not-a-number";
        } else if (schema.enum && schema.enum.length > 0) {
          value = "__invalid_enum__";
        } else if (param.required) {
          continue;
        } else {
          value = param.example || "";
        }
        break;
      }
      default:
        value = param.example || "";
    }
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

function buildHeaders(headerParams, intent, vars) {
  const result = {};
  for (const [name, param] of Object.entries(headerParams)) {
    let value;
    switch (intent) {
      case STATUS_INTENTS.UNAUTHORIZED:
        continue;
      case STATUS_INTENTS.FORBIDDEN: {
        if (/auth/i.test(name) || /token/i.test(name) || /bearer/i.test(name)) {
          value = "invalid-forbidden-token-xyz";
        } else {
          value = param.example || "";
        }
        break;
      }
      default:
        value = param.example || "";
    }
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

module.exports = { replaceTemplates, buildUrl, buildQueryParams, buildHeaders };
